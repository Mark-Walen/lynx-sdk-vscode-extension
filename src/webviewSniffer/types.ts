/**
 * Webview-side type definitions.
 *
 * These mirror the host shapes (src/sniffer/capture.ts, protocol.ts,
 * messages.ts) but are defined separately because the webview bundle cannot
 * import host modules (they pull in 'vscode' / 'serialport').
 */

export type CaptureState = 'idle' | 'capturing' | 'stopping' | 'error';

export interface SnifferPacket {
  timestampUs: number;
  reportSeq?: number;
  rssi: number;
  channel: number;
  phy: number;
  addrType?: number;
  addr: string; // hex-formatted address (":" separated)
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

export interface FilterConfig {
  allowMac?: string[];
  blockMac?: string[];
  allowChannel?: string; // comma-separated channels
  blockChannel?: string; // comma-separated channels
  minRssi?: number; // -127..127
  maxRssi?: number; // -127..127
}

export interface PortListEntry {
  path: string;
  manufacturer?: string;
  pnpId?: string;
}

export interface ConnectOptions {
  port: string;
  baudRate?: number;
  dataBits?: 7 | 8;
  stopBits?: 1 | 2;
  parity?: 'none' | 'even' | 'odd';
  flowControl?: 'none' | 'hardware';
}

export interface StartOptions {
  channel?: number;
  channels?: number[];
  intervalMs?: number;
  filter?: FilterConfig;
  duration?: number;
  count?: number;
  decoderSpec?: string;
  exportFile?: string;
  baudRate?: number;
}

export interface FwInfo {
  protocol: number;
  fwMajor: number;
  fwMinor: number;
  caps: number;
}

export type ConsoleLogType = 'cmd' | 'event' | 'error' | 'info' | 'rx' | 'tx';

export interface ConsoleLogEntry {
  id: number;
  timestamp: number;
  type: ConsoleLogType;
  message: string;
}

export type ScanMode = 'single' | 'channel_map';

export interface ScanConfig {
  scanMode: ScanMode;
  singleChannel: number;
  channelMap: number[];
  intervalMs: number;
}

export interface SerialConfig {
  baudRate: number;
  dataBits: 7 | 8;
  stopBits: 1 | 2;
  parity: 'none' | 'even' | 'odd';
  flowControl: 'none' | 'hardware';
}

export type ViewTab = 'packets' | 'spectrum' | 'console' | 'presets';

/** Lynx Wireless advertising type names (mirror decoder.ts advTypeName). */
export const ADV_TYPE_NAMES: Record<number, string> = {
  0x00: 'PHB',
  0x01: 'SEQ_SYNC',
  0x02: 'PROVISION_CMD',
  0x03: 'PROVISION_QUERY',
  0x04: 'PROVISION_RESULT',
  0x05: 'FORCE_PROVISION',
  0x06: 'CONTROL',
  0x07: 'CONTROL_ACK',
  0x08: 'LYNX_CI',
  0x09: 'LYNX_CI_ACK',
  0x0e: 'DATA_TEST',
  0x0f: 'SYNC_SLOT',
};

export function advTypeName(n: number | undefined): string {
  if (n === undefined) { return 'UNKNOWN'; }
  return ADV_TYPE_NAMES[n] ?? `0x${n.toString(16).toUpperCase()}`;
}

// ─── Webview -> Host ──────────────────────────────────────────────────
export type WebviewToHost =
  | { command: 'ready' }
  | { command: 'refreshPorts' }
  | { command: 'detectPort' }
  | { command: 'connect'; options: ConnectOptions }
  | { command: 'disconnect' }
  | { command: 'hello' }
  | { command: 'caps' }
  | { command: 'stats' }
  | { command: 'setChannel'; channel: number }
  | { command: 'setChannelMap'; channels: number[]; intervalMs: number }
  | { command: 'setFilter'; filter: FilterConfig }
  | { command: 'start'; options: StartOptions }
  | { command: 'stop' }
  | { command: 'exportBuffer'; format: 'pcapng' | 'csv' | 'log' | 'json' }
  | { command: 'sendCommand'; cmd: string }
  | { command: 'clearHostBuffer' };

// ─── Host -> Webview ──────────────────────────────────────────────────
export type HostToWebview =
  | { type: 'status'; state: CaptureState; packetCount: number; port?: string; connected?: boolean; fw?: FwInfo }
  | { type: 'packetBatch'; packets: SnifferPacket[] }
  | { type: 'stats'; stats: SnifferStats }
  | { type: 'ports'; ports: PortListEntry[]; selectedPort?: string }
  | { type: 'log'; entry: ConsoleLogEntry }
  | { type: 'error'; message: string };
