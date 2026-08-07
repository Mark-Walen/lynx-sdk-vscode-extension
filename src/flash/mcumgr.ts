import * as vscode from 'vscode';
import { BackendEntry } from '../workspace/types';
import { expandPath } from '../workspace/parser';
import { runCapture, streamSpawn } from '../build/executor';
import { isBareCommand } from '../build/python';
import type { FlashBackend, DeviceInfo, OutputCallback } from './backend';

/**
 * MCUboot SMP flash backend - drives the `mcumgr` CLI.
 *
 * Unlike the Telink BDT backend (address-oriented raw flash), mcumgr manages
 * the device through the MCUboot Simple Management Protocol: it works on
 * *images* and *slots*. `image upload` writes a signed image into the next
 * free slot (address is not applicable), `image test/confirm` control the
 * boot swap, and `image erase` clears the whole image. `mcumgr reset` reboots
 * the device into the new image.
 */

export type McuMgrConnType = 'serial' | 'ble';

export interface McuMgrConfig {
  /** Executable: absolute path, or a bare name resolved on PATH. */
  executable: string;
  connType: McuMgrConnType;
  /** Serial port, e.g. "COM7". */
  port?: string;
  baudRate?: number;
  /** BLE peer name used in the `peer_name=` connstring. */
  peerName?: string;
  /** `mcumgr -t` timeout (seconds). 0 = omit. */
  timeoutSec?: number;
  /** BLE MTU override. 0 = auto (omit the flag). */
  mtu?: number;
}

/** One entry of `mcumgr image list` (`image=<n> slot=<n> ...`). */
export interface McuMgrSlotInfo {
  image: number;
  slot: number;
  version: string;
  hash: string;
  bootable: boolean;
  sizeBytes: number; // not present in `image list` output; left 0
  flags: {
    active: boolean;
    confirmed: boolean;
    pending: boolean;
    permanent: boolean;
  };
}

/** True when a lynx.yml backend entry is genuinely an mcumgr/SMP backend. */
export function isMcuMgrEntry(entry?: BackendEntry): boolean {
  return entry?.type === 'mcumgr' || entry?.transport === 'mcumgr';
}

/** Build an McuMgrBackend config from settings (+ an optional lynx.yml backend entry). */
export function buildMcuMgrConfig(entry?: BackendEntry, baseDir?: string): McuMgrConfig {
  const settings = vscode.workspace.getConfiguration('lynx.mcumgr');
  const pathSetting = settings.get<string>('path', '').trim();
  // Only inherit a lynx.yml executable/tool when the entry is genuinely an
  // mcumgr backend. A `strategy: raw` BDT entry (e.g. telink_evk) must never
  // supply its Cmd_download_tool.exe as the mcumgr binary.
  const entryExe = isMcuMgrEntry(entry) ? (entry?.executable || entry?.tool || '').trim() : '';
  const executable =
    pathSetting ||
    (entryExe ? expandPath(entryExe, baseDir || process.cwd()) : '') ||
    'mcumgr';
  return {
    executable,
    connType: settings.get<McuMgrConnType>('connType', 'serial'),
    port: settings.get<string>('port', ''),
    baudRate: settings.get<number>('baudRate', 115200),
    peerName: settings.get<string>('peerName', ''),
    timeoutSec: settings.get<number>('timeout', 30),
    mtu: settings.get<number>('mtu', 0),
  };
}

export class McuMgrBackend implements FlashBackend {
  private lastHash = '';

  constructor(private config: McuMgrConfig) {}

  /** Hash of the most recently uploaded image (via `write`), if any. */
  get lastUploadedHash(): string {
    return this.lastHash;
  }

  hasCapability(cap: string): boolean {
    return ['write', 'erase', 'reset', 'activate'].includes(cap);
  }

  requireCapability(cap: string): void {
    if (!this.hasCapability(cap)) {
      throw new Error(`MCUmgr backend does not support '${cap}'`);
    }
  }

  private connstring(): string {
    if (this.config.connType === 'ble') {
      return `peer_name=${this.config.peerName || ''}`;
    }
    return `dev=${this.config.port || ''},baud=${this.config.baudRate ?? 115200}`;
  }

  /** Shared mcumgr prefix: `-t <t> --conntype <c> --connstring <conn> [--mtu n]`. */
  private baseArgs(): string[] {
    const args: string[] = [];
    const timeout = this.config.timeoutSec ?? 30;
    if (timeout > 0) { args.push('-t', String(timeout)); }
    args.push('--conntype', this.config.connType);
    args.push('--connstring', this.connstring());
    if (this.config.connType === 'ble' && this.config.mtu && this.config.mtu > 0) {
      args.push('--mtu', String(this.config.mtu));
    }
    return args;
  }

  private async _run(args: string[], onOutput?: OutputCallback): Promise<number> {
    const full = [...this.baseArgs(), ...args];
    if (onOutput) {
      onOutput(`  > ${this.config.executable} ${full.join(' ')}`);
      const result = await streamSpawn(
        this.config.executable,
        full,
        { shell: isBareCommand(this.config.executable) && process.platform === 'win32' },
        (line) => onOutput(`  | ${line}`),
        (line) => onOutput(`  | ${line}`),
      );
      return result.exitCode;
    }
    const result = await runCapture(this.config.executable, full, {
      shell: isBareCommand(this.config.executable) && process.platform === 'win32',
    });
    return result.exitCode;
  }

  async listDevices(): Promise<DeviceInfo[]> {
    // mcumgr cannot enumerate devices; surface the configured connection as a
    // single pseudo-device. Connectivity is verified by the first real command.
    const label = this.config.connType === 'ble'
      ? `BLE:${this.config.peerName || '?'}`
      : `${this.config.port || '?'} @ ${this.config.baudRate ?? 115200}`;
    return [{ id: 0, raw: label }];
  }

  async write(board: string, file: string, address: number, deviceId?: number, onOutput?: OutputCallback): Promise<number> {
    this.requireCapability('write');
    // SMP upload targets the next free slot; the address is not applicable.
    const rc = await this._run(['image', 'upload', file], onOutput);
    if (rc === 0) {
      // Resolve the uploaded image's hash for a subsequent test/confirm. The
      // upload lands in the inactive slot (normally slot 1).
      try {
        const slots = await this.imageList();
        const uploaded = slots.find((s) => !s.flags.active) || slots[slots.length - 1];
        if (uploaded && uploaded.hash) { this.lastHash = uploaded.hash; }
      } catch {
        // non-fatal: upload succeeded even if the follow-up list failed
      }
    }
    return rc;
  }

  async erase(board: string, address: number, size: number, deviceId?: number, onOutput?: OutputCallback): Promise<number> {
    this.requireCapability('erase');
    // Whole-image erase; address/size are not applicable.
    return this._run(['image', 'erase'], onOutput);
  }

  async reset(board: string, deviceId?: number, onOutput?: OutputCallback): Promise<number> {
    this.requireCapability('reset');
    return this._run(['reset'], onOutput);
  }

  async protect(board: string, address: number, size: number, deviceId?: number, onOutput?: OutputCallback): Promise<number> {
    this.requireCapability('protect');
    throw new Error('MCUmgr/SMP has no flash-lock concept'); // unreachable: requireCapability throws
  }

  async activate(board: string, deviceId?: number, onOutput?: OutputCallback): Promise<number> {
    this.requireCapability('activate');
    if (!this.lastHash) {
      if (onOutput) { onOutput('  | no uploaded image hash - run Upload first'); }
      return 1;
    }
    // Permanent activation = confirm the uploaded image.
    return this._run(['image', 'confirm', this.lastHash], onOutput);
  }

  /** `mcumgr image list` parsed into slot entries. */
  async imageList(onOutput?: OutputCallback): Promise<McuMgrSlotInfo[]> {
    const result = await runCapture(this.config.executable, [...this.baseArgs(), 'image', 'list'], {
      shell: isBareCommand(this.config.executable) && process.platform === 'win32',
    });
    if (result.exitCode !== 0) {
      const msg = result.stderr.trim() || result.stdout.trim();
      throw new Error(msg || `mcumgr image list failed (exit ${result.exitCode})`);
    }
    const slots: McuMgrSlotInfo[] = [];
    for (const line of result.stdout.split(/\r?\n/)) {
      if (!/image=\d+/.test(line)) { continue; }
      const kv: Record<string, string> = {};
      for (const tok of line.trim().split(/\s+/)) {
        const eq = tok.indexOf('=');
        if (eq > 0) { kv[tok.slice(0, eq)] = tok.slice(eq + 1); }
      }
      const flags = (kv.flags || '').split(',');
      slots.push({
        image: kv.image !== undefined ? parseInt(kv.image, 10) : 0,
        slot: kv.slot !== undefined ? parseInt(kv.slot, 10) : 0,
        version: kv.version || '',
        hash: kv.hash || '',
        bootable: kv.bootable === 'true',
        sizeBytes: 0,
        flags: {
          active: flags.includes('active'),
          confirmed: flags.includes('confirmed'),
          pending: flags.includes('pending'),
          permanent: flags.includes('permanent'),
        },
      });
    }
    onOutput?.(`  | parsed ${slots.length} image slot(s)`);
    return slots;
  }

  async imageTest(hash: string, onOutput?: OutputCallback): Promise<number> {
    return this._run(['image', 'test', hash], onOutput);
  }

  async imageConfirm(hash: string, onOutput?: OutputCallback): Promise<number> {
    return this._run(['image', 'confirm', hash], onOutput);
  }
}
