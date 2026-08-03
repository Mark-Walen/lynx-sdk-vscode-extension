/**
 * Sniffer capture engine.
 * Manages serial connection, command dispatch, and frame read loop.
 * Ported from the SnifferCommand class in commands/sniffer.py.
 */

import { SerialPort } from 'serialport';
import {
  CMD_HELLO, CMD_START_CAPTURE, CMD_STOP_CAPTURE,
  CMD_SET_CHANNEL, CMD_SET_CHANNEL_MAP, CMD_SET_FILTER,
  CMD_GET_STATS, CMD_GET_CAPABILITIES,
  EVT_HELLO_ACK, EVT_PCAP_PACKET, EVT_STATS, EVT_ERROR,
  EVT_OVERFLOW, EVT_CMD_STATUS,
  eventName, cmdName, statusName,
  FilterConfig, makeFilterPayload, makeChannelMapPayload,
  parseChannels, ProtocolError, SnifferTimeoutError, DEFAULT_BAUD,
} from './protocol';
import { Decoder, RawPacket, parsePacketPayload, loadDecoder } from './decoder';
import { CaptureWriter, makeWriter } from './export';
import { sendCommand, readFrame, waitForEvent, listSerialPorts, resetReadBuffer } from './serial';

export interface SnifferPacket {
  timestampUs: number;
  reportSeq?: number;
  rssi: number;
  channel: number;
  phy: number;
  addrType?: number;
  addr: string;       // Hex-formatted MAC/address
  payloadLen: number;
  payloadHex: string;
  crcMatch?: number;
  decoded?: Record<string, string | number>;
  decodedSummary?: string;
}

export interface SnifferStats {
  rxPackets: number;
  dropped: number;
  crcErrors: number;
  overruns: number;
  channel: number;
  uptimeMs: number;
}

export type CaptureState = 'idle' | 'capturing' | 'stopping' | 'error';

export interface CaptureCallbacks {
  onPacket: (packet: SnifferPacket) => void;
  /** Raw EVT_PCAP_PACKET payload, for post-capture export (pcapng/csv/log). */
  onRawPacket?: (payload: Buffer) => void;
  onStats: (stats: SnifferStats) => void;
  onStateChange: (state: CaptureState) => void;
  onError: (message: string) => void;
  onLog: (message: string) => void;
}

export class SnifferCapture {
  private port: SerialPort | null = null;
  private state: CaptureState = 'idle';
  private stopRequested = false;
  private callbacks: CaptureCallbacks;
  private decoder: Decoder | undefined;
  private writer: CaptureWriter | null = null;
  private packetCount = 0;
  private baudRate: number;

  constructor(callbacks: CaptureCallbacks, baudRate: number = DEFAULT_BAUD) {
    this.callbacks = callbacks;
    this.baudRate = baudRate;
  }

  getState(): CaptureState {
    return this.state;
  }

  getPacketCount(): number {
    return this.packetCount;
  }

  isRunning(): boolean {
    return this.state === 'capturing';
  }

  /**
   * Auto-detect sniffer by probing all serial ports with a HELLO command.
   * Returns the port path, or null if not found.
   */
  static async detectPort(baudRate: number = DEFAULT_BAUD, timeoutSec: number = 1.0): Promise<string | null> {
    const ports = await listSerialPorts();
    for (const info of ports) {
      const portPath = info.path;
      let port: SerialPort | null = null;
      try {
        resetReadBuffer();
        port = new SerialPort({ path: portPath, baudRate, autoOpen: false });
        await new Promise<void>((resolve, reject) => {
          port!.open((err) => {
            if (err) { reject(err); } else { resolve(); }
          });
        });
        try {
          await sendCommand(port, CMD_HELLO);
          await waitForEvent(port, new Set([EVT_HELLO_ACK]), timeoutSec);
          port.close();
          return portPath;
        } catch {
          try { port.close(); } catch {}
          continue;
        }
      } catch {
        try { port?.close(); } catch {}
        continue;
      }
    }
    return null;
  }

  /**
   * Open a serial port for one-shot commands (hello, stats, set-channel, etc.).
   * Optional serial parameters override the constructor baud rate and the
   * default 8N1 framing.
   */
  async openPort(
    portPath: string,
    opts?: { baudRate?: number; dataBits?: 7 | 8; stopBits?: 1 | 2; parity?: 'none' | 'even' | 'odd'; flowControl?: 'none' | 'hardware' },
  ): Promise<void> {
    if (this.port?.isOpen) {
      this.port.close();
    }
    resetReadBuffer();
    if (opts?.baudRate) {
      this.baudRate = opts.baudRate;
    }
    this.port = new SerialPort({
      path: portPath,
      baudRate: this.baudRate,
      autoOpen: false,
      dataBits: opts?.dataBits,
      stopBits: opts?.stopBits,
      parity: opts?.parity,
      rtscts: opts?.flowControl === 'hardware',
    });
    await new Promise<void>((resolve, reject) => {
      this.port!.open((err) => {
        if (err) { reject(err); } else { resolve(); }
      });
    });
  }

  closePort(): void {
    if (this.port?.isOpen) {
      this.port.close();
      this.port = null;
      resetReadBuffer();
    }
  }

  // ─── One-shot commands ───

  async hello(): Promise<{ protocol: number; fwMajor: number; fwMinor: number; caps: number }> {
    if (!this.port) { throw new Error('Port not open'); }
    await sendCommand(this.port, CMD_HELLO);
    const { payload } = await waitForEvent(this.port, new Set([EVT_HELLO_ACK]), 1.0);
    if (payload.length >= 10) {
      return {
        protocol: payload.readUInt16LE(0),
        fwMajor: payload.readUInt16LE(2),
        fwMinor: payload.readUInt16LE(4),
        caps: payload.readUInt32LE(6),
      };
    }
    throw new ProtocolError('short HELLO_ACK payload');
  }

  async getCapabilities(): Promise<number> {
    if (!this.port) { throw new Error('Port not open'); }
    await sendCommand(this.port, CMD_GET_CAPABILITIES);
    const { payload } = await waitForEvent(this.port, new Set([EVT_HELLO_ACK]), 1.0);
    if (payload.length >= 10) {
      return payload.readUInt32LE(6);
    }
    throw new ProtocolError('short capabilities payload');
  }

  async getStats(): Promise<SnifferStats> {
    if (!this.port) { throw new Error('Port not open'); }
    await sendCommand(this.port, CMD_GET_STATS);
    const { payload } = await waitForEvent(this.port, new Set([EVT_STATS]), 1.0);
    if (payload.length >= 24) {
      return {
        rxPackets: payload.readUInt32LE(0),
        dropped: payload.readUInt32LE(4),
        crcErrors: payload.readUInt32LE(8),
        overruns: payload.readUInt32LE(12),
        channel: payload.readUInt32LE(16),
        uptimeMs: payload.readUInt32LE(20),
      };
    }
    throw new ProtocolError('short STATS payload');
  }

  async setChannel(channel: number): Promise<void> {
    if (!this.port) { throw new Error('Port not open'); }
    if (channel < 0 || channel > 39) {
      throw new Error(`invalid channel ${channel}; expected 0..39`);
    }
    await sendCommand(this.port, CMD_SET_CHANNEL, Buffer.from([channel]));
    await waitForEvent(this.port, new Set([EVT_CMD_STATUS]), 1.0);
  }

  async setChannelMap(channels: number[], intervalMs: number): Promise<void> {
    if (!this.port) { throw new Error('Port not open'); }
    const payload = makeChannelMapPayload(intervalMs, channels);
    await sendCommand(this.port, CMD_SET_CHANNEL_MAP, payload);
    await waitForEvent(this.port, new Set([EVT_CMD_STATUS]), 1.0);
  }

  async setFilter(filter: FilterConfig): Promise<void> {
    if (!this.port) { throw new Error('Port not open'); }
    const payload = makeFilterPayload(filter);
    await sendCommand(this.port, CMD_SET_FILTER, payload);
    await waitForEvent(this.port, new Set([EVT_CMD_STATUS]), 1.0);
  }

  async stop(): Promise<void> {
    if (!this.port) { return; }
    await sendCommand(this.port, CMD_STOP_CAPTURE);
    await waitForEvent(this.port, new Set([EVT_CMD_STATUS]), 1.0);
  }

  // ─── Capture loop ───

  /**
   * Start streaming capture.
   * Opens the port, configures channel/filter, sends CMD_START_CAPTURE,
   * and enters the read loop.
   *
   * Runs synchronously (blocking the calling thread via async/await).
   * Call from a worker or async context.
   */
  async startCapture(
    portPath: string,
    options: {
      channel?: number;
      channels?: number[];
      intervalMs?: number;
      filter?: FilterConfig;
      duration?: number;    // seconds
      count?: number;       // max packets
      decoderSpec?: string;
      exportFile?: string;
      baudRate?: number;
    } = {}
  ): Promise<void> {
    if (this.state === 'capturing') {
      this.callbacks.onError('Capture is already running');
      return;
    }

    this.stopRequested = false;
    this.packetCount = 0;
    this.decoder = loadDecoder(options.decoderSpec);

    try {
      // Open port, or reuse the one already opened via 'connect'. The webview
      // 'start' handler passes portPath='' when the port is expected to be
      // already open; re-opening with '' would close the good port and throw
      // `"path" is not defined` from SerialPort.
      if (portPath) {
        await this.openPort(portPath);
      } else if (!this.port?.isOpen) {
        throw new Error('No port open - connect first, or pass a port path');
      } else {
        resetReadBuffer(); // drop stale bytes from prior one-shot commands
      }

      // Configure
      if (options.channel !== undefined) {
        await this.setChannel(options.channel);
      } else if (options.channels && options.channels.length > 0) {
        await this.setChannelMap(options.channels, options.intervalMs || 4000);
      }
      if (options.filter) {
        await this.setFilter(options.filter);
      }

      // Export writer
      if (options.exportFile) {
        this.writer = makeWriter(options.exportFile, this.decoder);
      }

      // Start
      await sendCommand(this.port!, CMD_START_CAPTURE);
      await waitForEvent(this.port!, new Set([EVT_CMD_STATUS]), 1.0);

      this.state = 'capturing';
      this.callbacks.onStateChange('capturing');

      const deadline = options.duration
        ? Date.now() + options.duration * 1000
        : null;

      // Read loop
      while (!this.stopRequested) {
        if (deadline && Date.now() >= deadline) { break; }
        if (options.count && this.packetCount >= options.count) { break; }

        try {
          const { event, payload } = await readFrame(this.port!, 200);

          if (event === EVT_PCAP_PACKET) {
            const parsed = parsePacketPayload(payload);
            if (parsed) {
              const snifferPacket = this.toSnifferPacket(parsed);
              if (this.writer?.writePacketEvent(payload)) {
                // written to export file
              }
              this.packetCount++;
              this.callbacks.onRawPacket?.(payload);
              this.callbacks.onPacket(snifferPacket);
            }
          } else if (event === EVT_STATS) {
            if (payload.length >= 24) {
              this.callbacks.onStats({
                rxPackets: payload.readUInt32LE(0),
                dropped: payload.readUInt32LE(4),
                crcErrors: payload.readUInt32LE(8),
                overruns: payload.readUInt32LE(12),
                channel: payload.readUInt32LE(16),
                uptimeMs: payload.readUInt32LE(20),
              });
            }
          } else if (event === EVT_ERROR) {
            const code = payload.length >= 2 ? payload.readUInt16LE(0) : 0;
            const detail = payload.length >= 4 ? payload.readUInt16LE(2) : 0;
            this.callbacks.onError(`Sniffer error: code=${statusName(code)} detail=${detail}`);
          } else if (event === EVT_OVERFLOW) {
            const overruns = payload.length >= 4 ? payload.readUInt32LE(0) : 0;
            this.callbacks.onLog(`Sniffer overflow: overruns=${overruns}`);
          }
        } catch (err) {
          if (err instanceof SnifferTimeoutError) {
            continue; // Timeout between frames is normal
          }
          if (err instanceof ProtocolError) {
            this.callbacks.onLog(`Ignoring malformed frame: ${err.message}`);
            continue;
          }
          throw err;
        }
      }
    } catch (err) {
      this.state = 'error';
      this.callbacks.onStateChange('error');
      this.callbacks.onError(`Capture error: ${err}`);
    } finally {
      // Send stop
      if (this.port?.isOpen) {
        try {
          await sendCommand(this.port, CMD_STOP_CAPTURE);
          await waitForEvent(this.port, new Set([EVT_CMD_STATUS]), 1.0);
        } catch {
          // Best effort
        }
      }
      if (this.writer) {
        this.writer.close();
        this.writer = null;
        this.callbacks.onLog(`Wrote capture file: ${options.exportFile}`);
      }
      this.closePort();
      this.state = 'idle';
      this.callbacks.onStateChange('idle');
    }
  }

  requestStop(): void {
    this.stopRequested = true;
    // Cancel any pending read by draining
    if (this.port?.isOpen) {
      try { this.port.close(); } catch {}
    }
  }

  private toSnifferPacket(packet: RawPacket): SnifferPacket {
    const addr = Array.from(packet.addr)
      .map(b => b.toString(16).padStart(2, '0'))
      .join(':');
    const pkt = packet.payload;

    let decoded: Record<string, string | number> | undefined;
    let decodedSummary: string | undefined;
    if (this.decoder) {
      decoded = this.decoder.decode(packet) ?? undefined;
      if (decoded) {
        decodedSummary = this.decoder.summary(decoded);
      }
    }

    return {
      timestampUs: packet.timestampUs,
      reportSeq: packet.reportSeq,
      rssi: packet.rssi,
      channel: packet.channel,
      phy: packet.phy,
      addrType: packet.addrType,
      addr,
      payloadLen: pkt.length,
      payloadHex: Buffer.from(pkt).toString('hex'),
      crcMatch: packet.payloadCrc16Match ?? packet.crcOk,
      decoded,
      decodedSummary,
    };
  }
}
