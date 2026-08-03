/**
 * Message types exchanged between the Sniffer editor-panel webview (React)
 * and the extension host (SnifferPanel).
 *
 * The webview is a React app; the host owns the real S2 binary-protocol
 * capture engine (SnifferPanel). All serial/protocol work happens host-side.
 */

import type { FilterConfig } from './protocol';
import type { SnifferPacket, SnifferStats, CaptureState } from './capture';

/** Console log severity (protocol/command console, not AT commands). */
export type ConsoleLogType = 'cmd' | 'event' | 'error' | 'info' | 'rx' | 'tx';

export interface ConsoleLogEntry {
  id: number;
  timestamp: number; // epoch ms (host wall-clock)
  type: ConsoleLogType;
  message: string;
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
  duration?: number; // seconds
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
