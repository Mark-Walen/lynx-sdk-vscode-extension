/**
 * Packet capture export writers.
 * Ported from sniffer.py — PcapngWriter, CsvWriter, LogWriter.
 */

import * as fs from 'fs';
import * as path from 'path';
import type { SnifferPacket } from './capture';
import { Decoder, DecodedRecord, RawPacket, parsePacketPayload } from './decoder';

/** Pad data to 4-byte boundary for pcapng blocks. */
function pad32(data: Buffer): Buffer {
  const remainder = data.length % 4;
  if (remainder === 0) { return data; }
  const padding = Buffer.alloc(4 - remainder);
  return Buffer.concat([data, padding]);
}

/** PCAPNG block type constants */
const BLOCK_SECTION_HEADER = 0x0A0D0D0A;
const BLOCK_INTERFACE_DESC = 0x00000001;
const BLOCK_ENHANCED_PACKET = 0x00000006;
const LINKTYPE_USER0 = 147;

/**
 * PCAPNG file writer.
 * Mirrors Python PcapngWriter class.
 */
export class PcapngWriter {
  private fd: number;
  private decoder: Decoder | undefined;

  constructor(filePath: string, decoder?: Decoder) {
    this.fd = fs.openSync(filePath, 'w');
    this.decoder = decoder;
    this.writeSectionHeader();
    this.writeInterfaceDescription();
  }

  private writeBlock(blockType: number, body: Buffer): void {
    const totalLen = 12 + body.length;
    const header = Buffer.alloc(8);
    header.writeUInt32LE(blockType, 0);
    header.writeUInt32LE(totalLen, 4);
    const footer = Buffer.alloc(4);
    footer.writeUInt32LE(totalLen, 0);
    fs.writeSync(this.fd, Buffer.concat([header, body, footer]));
  }

  private writeSectionHeader(): void {
    const body = Buffer.alloc(16);
    body.writeUInt32LE(0x1A2B3C4D, 0); // magic
    body.writeUInt16LE(1, 4);          // major version
    body.writeUInt16LE(0, 6);          // minor version
    body.writeBigInt64LE(-1n, 8);      // section length (-1 = unspecified)
    this.writeBlock(BLOCK_SECTION_HEADER, body);
  }

  private writeInterfaceDescription(): void {
    const body = Buffer.alloc(8);
    body.writeUInt16LE(LINKTYPE_USER0, 0);
    body.writeUInt16LE(0, 2);           // reserved
    body.writeUInt32LE(0xFFFF, 4);     // snaplen
    this.writeBlock(BLOCK_INTERFACE_DESC, body);
  }

  private writeOption(code: number, value: Buffer): Buffer {
    const padded = pad32(value);
    const header = Buffer.alloc(4);
    header.writeUInt16LE(code, 0);
    header.writeUInt16LE(value.length, 2);
    return Buffer.concat([header, padded]);
  }

  writePacketEvent(payload: Buffer): boolean {
    const packet = parsePacketPayload(payload);
    if (!packet) { return false; }

    const data = packet.payload;
    const tsUs = Math.floor(packet.timestampUs);
    const tsHigh = Math.floor(tsUs / 0x100000000) >>> 0;
    const tsLow = (tsUs & 0xFFFFFFFF) >>> 0;

    let body = Buffer.alloc(20 + pad32(data).length);
    let offset = 0;
    body.writeUInt32LE(0, offset); offset += 4;        // interface id
    body.writeUInt32LE(tsHigh, offset); offset += 4;   // timestamp high
    body.writeUInt32LE(tsLow, offset); offset += 4;    // timestamp low
    body.writeUInt32LE(data.length, offset); offset += 4; // captured len
    body.writeUInt32LE(data.length, offset); offset += 4; // original len
    pad32(data).copy(body, offset);
    body = body.subarray(0, offset + pad32(data).length);

    // Add decoder comment as option
    if (this.decoder) {
      const record = this.decoder.decode(packet);
      if (record) {
        const comment = this.decoder.summary(record);
        body = Buffer.concat([body, this.writeOption(1, Buffer.from(comment, 'utf8'))]);
        body = Buffer.concat([body, this.writeOption(0, Buffer.alloc(0))]); // end-of-options
      }
    }

    this.writeBlock(BLOCK_ENHANCED_PACKET, body);
    fs.fsyncSync(this.fd);
    return true;
  }

  close(): void {
    fs.closeSync(this.fd);
  }
}

/**
 * CSV capture writer.
 */
export class CsvWriter {
  private stream: fs.WriteStream;
  private decoder: Decoder | undefined;
  private columns: string[];

  constructor(filePath: string, decoder?: Decoder) {
    this.stream = fs.createWriteStream(filePath, { encoding: 'utf8' });
    this.decoder = decoder;
    if (decoder) {
      this.columns = ['captured_at', 'timestamp_us', ...decoder.fields];
    } else {
      this.columns = [
        'captured_at', 'timestamp_us', 'report_seq', 'rssi', 'channel',
        'phy', 'addr_type', 'addr', 'payload_len', 'payload_hex', 'decoded',
      ];
    }
    this.writeRow(this.columns);
  }

  private writeRow(values: (string | number)[]): void {
    const escaped = values.map(v => {
      const s = String(v);
      // CSV-escape: wrap in quotes if contains comma, newline, or quote
      if (s.includes(',') || s.includes('\n') || s.includes('"')) {
        return `"${s.replace(/"/g, '""')}"`;
      }
      return s;
    });
    this.stream.write(escaped.join(',') + '\n');
  }

  writePacketEvent(payload: Buffer): boolean {
    const packet = parsePacketPayload(payload);
    if (!packet) { return false; }

    const capturedAt = Date.now();
    const tsUs = Math.floor(packet.timestampUs);

    if (this.decoder) {
      const record = this.decoder.decode(packet) || {};
      const row: (string | number)[] = [capturedAt, tsUs];
      for (const f of this.decoder.fields) {
        row.push(record[f] ?? '');
      }
      this.writeRow(row);
    } else {
      const rssi = packet.rssi;
      const channel = packet.channel;
      const phy = packet.phy;
      const addrType = packet.addrType;
      const addr = Array.from(packet.addr).map(b => b.toString(16).padStart(2, '0')).join(':');
      const pkt = packet.payload;
      this.writeRow([
        capturedAt, tsUs,
        packet.reportSeq ?? '', rssi, channel, phy,
        addrType !== undefined ? (addrType === 0 ? 'public' : addrType === 1 ? 'random' : `0x${addrType.toString(16)}`) : '',
        addr, pkt.length, Buffer.from(pkt).toString('hex'),
        '',
      ]);
    }
    return true;
  }

  close(): void {
    this.stream.end();
  }
}

/**
 * Plain-text log writer (one line per packet).
 */
export class LogWriter {
  private stream: fs.WriteStream;
  private decoder: Decoder | undefined;

  constructor(filePath: string, decoder?: Decoder) {
    this.stream = fs.createWriteStream(filePath, { encoding: 'utf8' });
    this.decoder = decoder;
  }

  writePacketEvent(payload: Buffer): boolean {
    const packet = parsePacketPayload(payload);
    if (!packet) { return false; }

    if (this.decoder) {
      const record = this.decoder.decode(packet);
      if (record) {
        this.stream.write(this.decoder.summary(record) + '\n');
      }
      return true;
    }

    const tsUs = Math.floor(packet.timestampUs);
    const rssi = packet.rssi;
    const channel = packet.channel;
    const phy = packet.phy;
    const pkt = packet.payload;
    const pktHex = Buffer.from(pkt).toString('hex');
    this.stream.write(
      `ts_us=${tsUs} rssi=${rssi} channel=${channel} phy=${phy} len=${pkt.length} data=${pktHex}\n`
    );
    return true;
  }

  close(): void {
    this.stream.end();
  }
}

export type CaptureWriter = PcapngWriter | CsvWriter | LogWriter;

/**
 * Write the in-memory captured packet list as JSON (post-capture export).
 * Uses the decoded SnifferPacket shape already delivered to the webview.
 */
export function writeJsonCapture(filePath: string, packets: SnifferPacket[]): void {
  fs.writeFileSync(filePath, JSON.stringify(packets, null, 2), { encoding: 'utf8' });
}

/**
 * Create the appropriate writer based on file extension.
 */
export function makeWriter(filePath: string, decoder?: Decoder): CaptureWriter {
  const ext = path.extname(filePath).toLowerCase();
  switch (ext) {
    case '.pcapng': return new PcapngWriter(filePath, decoder);
    case '.csv': return new CsvWriter(filePath, decoder);
    case '.log': return new LogWriter(filePath, decoder);
    default:
      throw new Error(`unsupported capture file extension: ${ext}; expected .pcapng, .csv, or .log`);
  }
}
