import * as fs from 'fs';
import { getPythonExe, isBareCommand } from '../build/python';
import { streamSpawn, SpawnResult } from '../build/executor';
import type { WorkspaceConfig } from '../workspace/types';
import type { BleScanDevice, LynxOtaConfig, UpgradeProgress } from './types';

/**
 * Lynx OTA - drives the tested Python CLI (`<python> -m lynx_sdk.cli ota`).
 *
 * Deliberately NOT a TS reimplementation: the Python OTA client owns the
 * protocol + auth logic and bleak uses the WinRT Bluetooth stack on Windows
 * (reliable), whereas BLE in Node via noble needs driver/admin hacks. We just
 * spawn the CLI and stream its output to an OutputChannel + webview console.
 * No `vscode.window.createTerminal` is created anywhere.
 */

const MODULE = 'lynx_sdk.cli';

/**
 * Strip ANSI CSI color sequences (`\x1b[<params>m`). The Python logger wraps
 * every line in color codes when the child env looks terminal-ish (e.g.
 * `TERM_PROGRAM` set by VS Code / Windows Terminal). A trailing `\x1b[0m`
 * inside a `SCAN_FRAME`/`BLE_DEVICE` JSON line would otherwise break
 * `JSON.parse`, so machine lines are stripped before parsing and human lines
 * before they reach the console/output channel.
 */
function stripAnsi(s: string): string {
  // eslint-disable-next-line no-control-regex
  return s.replace(/\[[0-9;]*m/g, '');
}

/**
 * Build the `ota upgrade` argument vector. Includes `--no-progress` so the
 * tqdm bar is suppressed and the pipe consumer gets clean line-based logs.
 */
export function buildOtaUpgradeArgs(config: LynxOtaConfig): string[] {
  const args = ['-m', MODULE, 'ota', 'upgrade', '--no-progress'];
  if (config.connectionMode === 'uart') {
    args.push('--uart', config.uartPort);
    if (config.baudrate > 0) { args.push('--baudrate', String(config.baudrate)); }
  } else if (config.bleAddress && config.bleAddress.trim()) {
    // Prefer the exact address; fall back to a name scan. The CLI's transport
    // args are mutually exclusive, so we can never emit both.
    args.push('--ble', config.bleAddress.trim());
  } else {
    const name = config.bleName.trim();
    if (!name) {
      throw new Error('no BLE target set — select a device from the scan list or enter a name');
    }
    args.push('--ble-name', name);
  }
  args.push('--fw', config.fwPath);
  args.push('--type', config.type);
  args.push('--node-ids', config.nodeIds);
  if (config.version && config.version.trim()) { args.push('--version', config.version.trim()); }
  if (config.timeout > 0) { args.push('--timeout', String(config.timeout)); }
  // Machine-readable progress JSON Lines on stdout. Kept with --no-progress:
  // --progress forces the CLI's tqdm bar off, so stdout carries only JSON.
  args.push('--progress');
  return args;
}

/** Options for `lynx ota scan`. In continuous mode the CLI emits a fresh
 * device list every `interval` seconds and drops devices unseen for more than
 * `stale` seconds; `timeout` is only used for a one-shot scan. With `json`
 * the CLI emits one complete JSON value per line on stdout (machine lines);
 * human logs stay on stderr. */
export interface OtaScanOptions {
  timeout: number;
  continuous?: boolean;
  interval?: number;
  stale?: number;
  json?: boolean;
}

export function buildOtaScanArgs(opts: OtaScanOptions): string[] {
  const args = ['-m', MODULE, 'ota', 'scan'];
  if (opts.continuous) {
    args.push('--continuous');
    if (opts.interval && opts.interval > 0) { args.push('--interval', String(opts.interval)); }
    if (opts.stale && opts.stale > 0) { args.push('--stale', String(opts.stale)); }
  } else if (opts.timeout > 0) {
    args.push('--timeout', String(opts.timeout));
  }
  if (opts.json) { args.push('--json'); }
  return args;
}

/** Render the generated command for the webview's command box (display only). */
export function otaUpgradePreview(config: LynxOtaConfig): string {
  try {
    const args = buildOtaUpgradeArgs(config);
    return `lynx ota upgrade ${args.slice(4).join(' ')}`;
  } catch (err) {
    // BLE target missing -> show the reason instead of failing silently.
    return `lynx ota upgrade --no-progress   # ${err instanceof Error ? err.message : String(err)}`;
  }
}

function spawnOptions(workspace: WorkspaceConfig): { shell?: boolean } {
  const python = getPythonExe(workspace);
  return { shell: isBareCommand(python) && process.platform === 'win32' };
}

export interface OtaRunResult extends SpawnResult {
  /** True when a BLE scan found no devices / or the command exited early. */
  empty?: boolean;
}

/**
 * Run `lynx ota upgrade`. Validates the firmware path before spawning so a
 * missing file surfaces as a clear message rather than a CLI error line.
 */
export async function runOtaUpgrade(
  workspace: WorkspaceConfig,
  config: LynxOtaConfig,
  onLine: (line: string) => void,
  onProgress?: (progress: UpgradeProgress) => void,
  signal?: AbortSignal,
): Promise<OtaRunResult> {
  if (!config.fwPath || !fs.existsSync(config.fwPath)) {
    throw new Error(`firmware file not found: ${config.fwPath}`);
  }
  const python = getPythonExe(workspace);
  onLine(`  > ${python} ${buildOtaUpgradeArgs(config).join(' ')}`);
  // Strip ANSI from every line so the console/output channel shows clean text.
  const lineErr = (line: string) => onLine(stripAnsi(line));
  // stdout carries only machine progress JSON Lines (tqdm is disabled by
  // --progress). Each `{...}` line is one progress frame — parsed, never
  // echoed; non-JSON stdout is passed through defensively.
  const handleOut = (line: string) => {
    const clean = stripAnsi(line);
    if (clean.trim().startsWith('{')) {
      try {
        onProgress?.(JSON.parse(clean.trim()) as UpgradeProgress);
        return;
      } catch {
        // Ignore malformed JSON lines; keep streaming.
      }
    }
    onLine(clean);
  };
  return streamSpawn(
    python,
    buildOtaUpgradeArgs(config),
    spawnOptions(workspace),
    handleOut,
    lineErr,
    signal,
  );
}

/**
 * Run `lynx ota scan` and parse device records.
 *
 * One-shot: parses `BLE_DEVICE <json>` lines and returns the accumulated list.
 * Continuous (`opts.continuous`): each `SCAN_FRAME <json-array>` line replaces
 * the whole device list, delivered via `onFrame` as it arrives — devices that
 * stopped advertising are simply absent from the next frame.
 */
export async function runOtaScan(
  workspace: WorkspaceConfig,
  opts: OtaScanOptions,
  onLine: (line: string) => void,
  onFrame?: (devices: BleScanDevice[]) => void,
  signal?: AbortSignal,
): Promise<{ result: OtaRunResult; devices: BleScanDevice[] }> {
  const python = getPythonExe(workspace);
  const args = buildOtaScanArgs(opts);
  onLine(`  > ${python} ${args.join(' ')}`);
  const devices: BleScanDevice[] = [];
  // One handler for both streams. In `--json` mode stdout carries only
  // complete JSON values (one per frame/scan) and stderr carries the human
  // log lines; in legacy mode the `SCAN_FRAME`/`BLE_DEVICE` token lines may
  // arrive on either stream, so both are parsed. Machine lines are never
  // echoed to the console — the device table is the display.
  const handleLine = (line: string) => {
    // Strip ANSI (the Python logger may wrap lines in color codes when the
    // child env looks terminal-ish) so JSON.parse always sees raw JSON.
    const clean = stripAnsi(line);
    const trimmed = clean.trim();
    if (trimmed.startsWith('{')) {
      // --json mode: each stdout line is one complete JSON value.
      try {
        const parsed = JSON.parse(trimmed) as { devices?: BleScanDevice[] };
        if (Array.isArray(parsed.devices)) {
          devices.length = 0;
          devices.push(...parsed.devices);
          onFrame?.(devices);
          return;
        }
      } catch {
        // Ignore malformed JSON lines; keep streaming.
      }
      onLine(clean);
      return;
    }
    // Legacy token contract (no --json): parse SCAN_FRAME / BLE_DEVICE.
    const fidx = clean.indexOf('SCAN_FRAME ');
    if (fidx >= 0) {
      try {
        const parsed = JSON.parse(clean.slice(fidx + 'SCAN_FRAME '.length)) as BleScanDevice[];
        devices.length = 0;
        devices.push(...parsed);
        onFrame?.(devices);
        return;
      } catch {
        // Ignore malformed frame lines; the human summary still streams through.
      }
    }
    const idx = clean.indexOf('BLE_DEVICE ');
    if (idx >= 0) {
      try {
        devices.push(JSON.parse(clean.slice(idx + 'BLE_DEVICE '.length)) as BleScanDevice);
        return;
      } catch {
        // Ignore malformed scan lines.
      }
    }
    onLine(clean);
  };
  const result = await streamSpawn(
    python,
    args,
    spawnOptions(workspace),
    handleLine,
    handleLine,
    signal,
  );
  return { result, devices };
}
