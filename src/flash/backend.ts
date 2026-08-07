import * as path from 'path';
import * as vscode from 'vscode';
import { BackendEntry } from '../workspace/types';
import { expandPath } from '../workspace/parser';
import { runCapture, streamSpawn } from '../build/executor';
import { McuMgrBackend, buildMcuMgrConfig, isMcuMgrEntry } from './mcumgr';

/** Callback for streaming backend output line by line. */
export type OutputCallback = (line: string) => void;

/**
 * Flash backend abstraction - mirrors backends/base.py:FlashBackend.
 */
export interface FlashBackend {
  hasCapability(cap: string): boolean;
  requireCapability(cap: string): void;
  listDevices(): Promise<DeviceInfo[]>;
  write(board: string, file: string, address: number, deviceId?: number, onOutput?: OutputCallback): Promise<number>;
  erase(board: string, address: number, size: number, deviceId?: number, onOutput?: OutputCallback): Promise<number>;
  reset(board: string, deviceId?: number, onOutput?: OutputCallback): Promise<number>;
  protect(board: string, address: number, size: number, deviceId?: number, onOutput?: OutputCallback): Promise<number>;
  activate(board: string, deviceId?: number, onOutput?: OutputCallback): Promise<number>;
}

export interface DeviceInfo {
  id: number;
  deviceId?: number;
  chip?: string;
  raw: string;
}

/**
 * Telink BDT backend - mirrors backends/telink.py.
 *
 * The vendor tool (Cmd_download_tool.exe) uses a POSITIONAL interface:
 *   <device_id> <chip> <verb> [verb-args...]
 * NOT long flags. Device ID defaults to config.default_device_id (1).
 * Verbs: all (list), ac (activate), rst -f (reset), wf <addr> -i <file> (write),
 *        wf <addr> -s <size> -e (erase), lf <addr> <kb> (protect/unlock).
 */
export class TelinkBackend implements FlashBackend {
  constructor(private config: BackendEntry, private baseDir: string) {}

  hasCapability(cap: string): boolean {
    return this.config.capabilities.includes(cap);
  }

  requireCapability(cap: string): void {
    if (!this.hasCapability(cap)) {
      throw new Error(`Backend '${this.config.executable || this.config.tool}' does not support '${cap}'`);
    }
  }

  private getExecutable(): string {
    const raw = this.config.executable || this.config.tool || '';
    if (!raw) { return ''; }
    // Expand ~ and resolve relative paths against the workspace source dir.
    return expandPath(raw, this.baseDir);
  }

  /** Resolve the device id: explicit numeric override, else config default (1). */
  private device_id(deviceId?: number): number {
    if (typeof deviceId === 'number' && !Number.isNaN(deviceId)) {
      return deviceId;
    }
    return this.config.defaultDeviceId;
  }

  /** Format a byte size as the vendor expects: "Nm" / "Nk" / raw bytes. Mirrors telink._format_size. */
  private static formatSize(size: number): string {
    if (size >= 1024 * 1024 && size % (1024 * 1024) === 0) {
      return `${size / (1024 * 1024)}m`;
    }
    if (size >= 1024 && size % 1024 === 0) {
      return `${size / 1024}k`;
    }
    return String(size);
  }

  /**
   * Run a BDT command. When `onOutput` is provided, stdout is streamed line
   * by line (mirrors `telink._run` Popen loop); otherwise all output is
   * captured and returned after the process exits.
   */
  private async _run(args: string[], onOutput?: OutputCallback): Promise<number> {
    const exe = this.getExecutable();
    if (onOutput) {
      onOutput(`  > ${exe} ${args.join(' ')}`);
      const result = await streamSpawn(
        exe, args, {},
        (line) => onOutput(`  | ${line}`),
        (line) => onOutput(`  | ${line}`), // BDT writes everything to stdout; be safe
      );
      return result.exitCode;
    }
    const result = await runCapture(exe, args, {});
    return result.exitCode;
  }

  async listDevices(): Promise<DeviceInfo[]> {
    const exe = this.getExecutable();
    // Vendor "all" verb lists connected devices (NOT --list).
    const result = await runCapture(exe, ['all'], {});
    const devices: DeviceInfo[] = [];
    // BDT "all" output is banner-heavy; only lines declaring a
    // "Device ID: <n>" are actual devices. Extract the numeric id.
    for (const line of result.stdout.split(/\r?\n/)) {
      const m = line.match(/Device ID:\s*(\d+)/i);
      if (m) {
        devices.push({
          id: devices.length,
          deviceId: parseInt(m[1], 10),
          raw: line.trim(),
        });
      }
    }
    return devices;
  }

  async write(board: string, file: string, address: number, deviceId?: number, onOutput?: OutputCallback): Promise<number> {
    this.requireCapability('write');
    const did = this.device_id(deviceId);
    // <did> <chip> wf <0xADDR> -i <file>
    const args = [String(did), board, 'wf', `0x${address.toString(16).toUpperCase()}`, '-i', file];
    return this._run(args, onOutput);
  }

  async erase(board: string, address: number, size: number, deviceId?: number, onOutput?: OutputCallback): Promise<number> {
    this.requireCapability('erase');
    const did = this.device_id(deviceId);
    // <did> <chip> wf <0xADDR> -s <size> -e
    const args = [String(did), board, 'wf', `0x${address.toString(16).toUpperCase()}`, '-s', TelinkBackend.formatSize(size), '-e'];
    return this._run(args, onOutput);
  }

  async reset(board: string, deviceId?: number, onOutput?: OutputCallback): Promise<number> {
    this.requireCapability('reset');
    const did = this.device_id(deviceId);
    // <did> <chip> rst -f
    const args = [String(did), board, 'rst', '-f'];
    return this._run(args, onOutput);
  }

  async protect(board: string, address: number, size: number, deviceId?: number, onOutput?: OutputCallback): Promise<number> {
    this.requireCapability('protect');
    const did = this.device_id(deviceId);
    // <did> <chip> lf <0xADDR> <size_kb>   (size_kb == 0 means unlock)
    const sizeKb = Math.max(0, Math.floor(size / 1024));
    const args = [String(did), board, 'lf', `0x${address.toString(16).toUpperCase()}`, String(sizeKb)];
    return this._run(args, onOutput);
  }

  async activate(board: string, deviceId?: number, onOutput?: OutputCallback): Promise<number> {
    this.requireCapability('activate');
    const did = this.device_id(deviceId);
    // <did> <chip> ac
    const args = [String(did), board, 'ac'];
    return this._run(args, onOutput);
  }
}

/** Backend selector. Defaults to the `lynx.flash.backend` setting. */
export type FlashBackendKind = 'bdt' | 'mcumgr';

/**
 * Create the appropriate backend for a config entry.
 * @param baseDir workspace source dir, used to expand ~ / relative executable paths.
 * @param kind   explicit backend selection; defaults to the `lynx.flash.backend`
 *               setting so the sidebar tree and the Flash tool stay in sync.
 */
export function createBackend(entry: BackendEntry, baseDir: string, kind?: FlashBackendKind): FlashBackend {
  const setting = vscode.workspace.getConfiguration('lynx').get<FlashBackendKind>('flash.backend', 'bdt');
  // A project that declares an mcumgr backend in lynx.yml always flashes via
  // mcumgr, independent of the setting. Projects on a BDT backend use the
  // setting (default bdt), so the setting is a global override for those.
  const effectiveKind = kind ?? (isMcuMgrEntry(entry) ? 'mcumgr' : setting);
  if (effectiveKind === 'mcumgr') {
    return new McuMgrBackend(buildMcuMgrConfig(entry, baseDir));
  }
  return new TelinkBackend(entry, baseDir);
}
