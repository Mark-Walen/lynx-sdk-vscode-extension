/**
 * Binary frame protocol for S2 sniffer UART communication.
 * Ported from commands/sniffer.py — frame format, constants, command/event codes.
 */

// Frame constants
export const START_MAGIC = 0xAA55;
export const END_MAGIC = 0x55AA;
export const HEADER_SIZE = 8;  // 4 × uint16 LE: magic, cmd, length, crc
export const END_SIZE = 2;     // uint16 LE: end_magic
export const MAX_PAYLOAD_LEN = 128;
export const MAX_CHANNELS = 5;
export const DEFAULT_BAUD = 115200;
export const DEFAULT_TIMEOUT = 1.0;
export const DEFAULT_CHANNELS = '10,22,34,38';
export const DEFAULT_INTERVAL_MS = 4000;

// Filter constants
export const FILTER_CFG_VERSION = 1;
export const FILTER_MAX_MACS = 4;
export const FILTER_CH_MASK_LEN = 5;
export const FILTER_F_RSSI = 1 << 0;
export const FILTER_F_MAC_WHITELIST = 1 << 1;
export const FILTER_F_MAC_BLACKLIST = 1 << 2;
export const FILTER_F_CHANNEL_WHITELIST = 1 << 3;
export const FILTER_F_CHANNEL_BLACKLIST = 1 << 4;

// Commands
export const CMD_HELLO = 0x0001;
export const CMD_START_CAPTURE = 0x0002;
export const CMD_STOP_CAPTURE = 0x0003;
export const CMD_SET_CHANNEL = 0x0004;
export const CMD_SET_CHANNEL_MAP = 0x0005;
export const CMD_SET_FILTER = 0x0006;
export const CMD_GET_STATS = 0x0007;
export const CMD_GET_CAPABILITIES = 0x0008;

// Events
export const EVT_HELLO_ACK = 0x1001;
export const EVT_PCAP_PACKET = 0x1002;
export const EVT_STATS = 0x1003;
export const EVT_ERROR = 0x1004;
export const EVT_OVERFLOW = 0x1005;
export const EVT_CMD_STATUS = 0x1007;

// Status codes
export const STATUS_NAMES: Record<number, string> = {
  0: 'OK',
  1: 'INVALID_CMD',
  2: 'INVALID_PARAM',
  3: 'UNSUPPORTED',
  4: 'BUSY',
  5: 'OVERFLOW',
  6: 'INTERNAL',
};

export function eventName(event: number): string {
  const names: Record<number, string> = {
    [EVT_HELLO_ACK]: 'HELLO_ACK',
    [EVT_PCAP_PACKET]: 'PCAP_PACKET',
    [EVT_STATS]: 'STATS',
    [EVT_ERROR]: 'ERROR',
    [EVT_OVERFLOW]: 'OVERFLOW',
    [EVT_CMD_STATUS]: 'CMD_STATUS',
  };
  return names[event] || `0x${event.toString(16).toUpperCase().padStart(4, '0')}`;
}

export function cmdName(cmd: number): string {
  const names: Record<number, string> = {
    [CMD_HELLO]: 'HELLO',
    [CMD_START_CAPTURE]: 'START_CAPTURE',
    [CMD_STOP_CAPTURE]: 'STOP_CAPTURE',
    [CMD_SET_CHANNEL]: 'SET_CHANNEL',
    [CMD_SET_CHANNEL_MAP]: 'SET_CHANNEL_MAP',
    [CMD_SET_FILTER]: 'SET_FILTER',
    [CMD_GET_STATS]: 'GET_STATS',
    [CMD_GET_CAPABILITIES]: 'GET_CAPABILITIES',
  };
  return names[cmd] || `0x${cmd.toString(16).toUpperCase().padStart(4, '0')}`;
}

export function statusName(status: number): string {
  return STATUS_NAMES[status] || `0x${status.toString(16).toUpperCase().padStart(4, '0')}`;
}

export class ProtocolError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ProtocolError';
  }
}

export class SnifferTimeoutError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnifferTimeoutError';
  }
}

/**
 * Build a sniffer protocol frame.
 * Format: START_MAGIC(2) + cmd(2) + len(2) + crc(2) + payload(N) + END_MAGIC(2)
 */
export function buildFrame(cmd: number, payload: Buffer = Buffer.alloc(0)): Buffer {
  if (payload.length > MAX_PAYLOAD_LEN) {
    throw new Error(`payload too large: ${payload.length} > ${MAX_PAYLOAD_LEN}`);
  }
  const header = Buffer.alloc(HEADER_SIZE);
  header.writeUInt16LE(START_MAGIC, 0);
  header.writeUInt16LE(cmd, 2);
  header.writeUInt16LE(payload.length, 4);
  header.writeUInt16LE(0, 6); // crc (unused)
  const end = Buffer.alloc(END_SIZE);
  end.writeUInt16LE(END_MAGIC, 0);
  return Buffer.concat([header, payload, end]);
}

/**
 * Parse channel list from comma-separated string.
 */
export function parseChannels(text: string): number[] {
  const channels: number[] = [];
  for (const part of text.split(',')) {
    const trimmed = part.trim();
    if (!trimmed) { continue; }
    const channel = parseInt(trimmed, 0);
    if (isNaN(channel) || channel < 0 || channel > 39) {
      throw new Error(`invalid channel ${trimmed}; expected 0..39`);
    }
    channels.push(channel);
  }
  if (channels.length === 0) {
    throw new Error('channel list is empty');
  }
  if (channels.length > MAX_CHANNELS) {
    throw new Error(`too many channels: ${channels.length} > ${MAX_CHANNELS}`);
  }
  return channels;
}

/**
 * Build channel map payload.
 * Format: interval_ms(2) + count(1) + channels(N)
 */
export function makeChannelMapPayload(intervalMs: number, channels: number[]): Buffer {
  if (intervalMs < 1 || intervalMs > 0xFFFF) {
    throw new Error('interval-ms must be 1..65535');
  }
  if (!channels.length || channels.length > MAX_CHANNELS) {
    throw new Error(`channel map size must be 1..${MAX_CHANNELS}`);
  }
  const payload = Buffer.alloc(3 + channels.length);
  payload.writeUInt16LE(intervalMs, 0);
  payload.writeUInt8(channels.length, 2);
  for (let i = 0; i < channels.length; i++) {
    payload.writeUInt8(channels[i], 3 + i);
  }
  return payload;
}

/**
 * Parse a MAC address string like "AA:BB:CC:DD:EE:FF" or "AA-BB-CC-DD-EE-FF".
 * Returns little-endian bytes (reversed from text order) matching Python behavior.
 */
export function parseMac(text: string): Buffer {
  const parts = text.replace(/-/g, ':').split(':');
  if (parts.length !== 6) {
    throw new Error(`invalid MAC address: ${text}`);
  }
  const bytes = Buffer.alloc(6);
  for (let i = 0; i < 6; i++) {
    const val = parseInt(parts[i], 16);
    if (isNaN(val)) { throw new Error(`invalid MAC address: ${text}`); }
    bytes[5 - i] = val; // Reverse: Python sends little-endian byte order
  }
  return bytes;
}

function makeChannelMask(channelsText: string | undefined): Buffer {
  const mask = Buffer.alloc(FILTER_CH_MASK_LEN);
  if (!channelsText) { return mask; }
  for (const part of channelsText.split(',')) {
    const trimmed = part.trim();
    if (!trimmed) { continue; }
    const channel = parseInt(trimmed, 0);
    if (isNaN(channel) || channel < 0 || channel > 39) {
      throw new Error(`invalid channel ${trimmed}; expected 0..39`);
    }
    mask[Math.floor(channel / 8)] |= 1 << (channel % 8);
  }
  return mask;
}

export interface FilterConfig {
  allowMac?: string[];     // MAC address strings
  blockMac?: string[];     // MAC address strings
  allowChannel?: string;   // Comma-separated channels
  blockChannel?: string;   // Comma-separated channels
  minRssi?: number;        // -127..127
  maxRssi?: number;        // -127..127
}

/**
 * Build filter configuration payload.
 */
export function makeFilterPayload(filter: FilterConfig): Buffer {
  let flags = 0;
  let minRssi = filter.minRssi ?? -127;
  let maxRssi = filter.maxRssi ?? 127;

  if (filter.minRssi !== undefined || filter.maxRssi !== undefined) {
    flags |= FILTER_F_RSSI;
  }
  if (minRssi < -127 || maxRssi > 127 || minRssi > maxRssi) {
    throw new Error('RSSI filter must be -127..127 and min-rssi <= max-rssi');
  }

  const allowMacs = filter.allowMac?.map(m => parseMac(m)) || [];
  const blockMacs = filter.blockMac?.map(m => parseMac(m)) || [];
  if (allowMacs.length > FILTER_MAX_MACS || blockMacs.length > FILTER_MAX_MACS) {
    throw new Error(`too many MAC filters; max ${FILTER_MAX_MACS}`);
  }

  const allowMask = makeChannelMask(filter.allowChannel);
  const blockMask = makeChannelMask(filter.blockChannel);

  if (filter.allowChannel) { flags |= FILTER_F_CHANNEL_WHITELIST; }
  if (filter.blockChannel) { flags |= FILTER_F_CHANNEL_BLACKLIST; }
  if (allowMacs.length) { flags |= FILTER_F_MAC_WHITELIST; }
  if (blockMacs.length) { flags |= FILTER_F_MAC_BLACKLIST; }

  const size = 8 + FILTER_CH_MASK_LEN * 2 + 2 + (allowMacs.length + blockMacs.length) * 6;
  const payload = Buffer.alloc(size);
  let offset = 0;
  payload.writeUInt8(FILTER_CFG_VERSION, offset++);
  payload.writeUInt8(flags, offset++);
  payload.writeInt8(minRssi, offset++);
  payload.writeInt8(maxRssi, offset++);
  allowMask.copy(payload, offset); offset += FILTER_CH_MASK_LEN;
  blockMask.copy(payload, offset); offset += FILTER_CH_MASK_LEN;
  payload.writeUInt8(allowMacs.length, offset++);
  payload.writeUInt8(blockMacs.length, offset++);
  for (const mac of allowMacs) { mac.copy(payload, offset); offset += 6; }
  for (const mac of blockMacs) { mac.copy(payload, offset); offset += 6; }
  return payload;
}
