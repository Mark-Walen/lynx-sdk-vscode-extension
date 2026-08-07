import * as path from 'path';
import * as fs from 'fs';
import * as vscode from 'vscode';
import { WorkspaceConfig, FlashActionConfig } from '../workspace/types';
import { resolveConfig } from '../workspace/resolver';
import { createBackend, FlashBackend, OutputCallback } from './backend';
import { McuMgrBackend } from './mcumgr';
import { getBuildChannel } from '../outputChannels';

/**
 * Execute a single pre/post-flash action. Mirrors TelinkBackend._execute_action.
 * Returns the exit code (0 = success).
 */
async function executeAction(
  backend: FlashBackend,
  action: FlashActionConfig,
  chip: string,
  deviceId?: number,
  onOutput?: OutputCallback,
): Promise<number> {
  switch (action.type) {
    case 'activate':
      return backend.activate(chip, deviceId, onOutput);
    case 'unlock':
      if (backend instanceof McuMgrBackend) {
        onOutput?.('  | MCUmgr has no flash lock; unlock skipped');
        return 0;
      }
      // Unlock = protect with size=0 (whole chip)
      return backend.protect(chip, 0, 0, deviceId, onOutput);
    case 'reset':
      return backend.reset(chip, deviceId, onOutput);
    case 'verify':
      // Not supported by either backend; harmless no-op.
      return 0;
    case 'confirm':
      // Telink: no-op. MCUmgr: confirm the uploaded image (permanent).
      if (backend instanceof McuMgrBackend) {
        return backend.activate(chip, deviceId, onOutput);
      }
      return 0;
    default:
      return 0; // unknown action type → skip
  }
}

/** Merge explicit pre_flash actions + auto-* boolean flags, dedup by type. */
function buildPreFlashActions(
  flashCfg: { preFlash: FlashActionConfig[]; autoActivate: boolean; autoUnlock: boolean },
  cliAutoActivate?: boolean,
  cliAutoUnlock?: boolean,
): FlashActionConfig[] {
  const actions = [...flashCfg.preFlash];
  const existing = new Set(actions.map(a => a.type));
  if ((flashCfg.autoActivate || cliAutoActivate) && !existing.has('activate')) {
    actions.push({ type: 'activate', options: {} });
  }
  if ((flashCfg.autoUnlock || cliAutoUnlock) && !existing.has('unlock')) {
    actions.push({ type: 'unlock', options: {} });
  }
  return actions;
}

/** Merge explicit post_flash actions + auto-reset boolean flag, dedup by type. */
function buildPostFlashActions(
  flashCfg: { postFlash: FlashActionConfig[]; autoReset: boolean },
  cliAutoReset?: boolean,
): FlashActionConfig[] {
  const actions = [...flashCfg.postFlash];
  const existing = new Set(actions.map(a => a.type));
  if ((flashCfg.autoReset || cliAutoReset) && !existing.has('reset')) {
    actions.push({ type: 'reset', options: {} });
  }
  return actions;
}

/**
 * Flash write command.
 *
 * `onLine` (optional) tees every logged line to an external consumer (the
 * Flash tool webview console) in addition to the Lynx Build channel.
 */
export async function flashWrite(
  workspace: WorkspaceConfig,
  projectName?: string,
  options?: {
    file?: string;
    address?: string;
    deviceId?: number;
    autoActivate?: boolean;
    autoUnlock?: boolean;
    autoReset?: boolean;
    onLine?: (line: string) => void;
  }
): Promise<boolean> {
  const cfg = resolveConfig(workspace, projectName);
  const backend = createBackend(cfg.backend, cfg.workspace.sourceDir);
  const isMcuMgr = backend instanceof McuMgrBackend;
  const channel = getBuildChannel();
  channel.show(true);

  try {
    // Log to the Build channel and tee to the webview consumer when present.
    const log = (line: string): void => {
      channel.appendLine(line);
      options?.onLine?.(line);
    };

    // Determine file and address
    const flashCfg = cfg.project.flash;
    let file = options?.file;
    let address = options?.address;

    if (!file && flashCfg.images.length > 0) {
      // Use the first image from project config. Resolve relative file names
      // against the build dir (mirrors flash_plan._resolve_file_path), so BDT
      // receives an absolute path regardless of the spawn cwd.
      const img = flashCfg.images[0];
      file = img.file && path.isAbsolute(img.file)
        ? img.file
        : path.join(cfg.fullBuildDir, img.file);
      address = img.address;
    }

    if (!file) {
      // Try to find the built artifact
      const artifactName = `${cfg.resolvedTarget}.bin`;
      file = path.join(cfg.fullBuildDir, artifactName);
    }

    if (!address) {
      address = '0x00000000';
    }

    const addrNum = address.startsWith('0x')
      ? parseInt(address, 16)
      : parseInt(address, 10);

    log(`[lynx] === Flash Write: ${cfg.projectKey} ===`);
    log(`[lynx]   Backend: ${isMcuMgr ? 'mcumgr (SMP)' : cfg.backendKey}`);
    log(`[lynx]   Chip: ${cfg.board.chip}`);
    log(`[lynx]   File: ${file}`);

    if (!fs.existsSync(file)) {
      log(`[lynx]   File not found: ${file}`);
      vscode.window.showErrorMessage(`Lynx: firmware file not found - ${file}. Build the project first.`);
      return false;
    }
    log(`[lynx]   Address: 0x${addrNum.toString(16).toUpperCase()}${isMcuMgr ? ' (N/A for SMP upload)' : ''}`);

    // Streaming callback - mirrors python telink._run: log each line as it arrives
    const onOutput = (line: string) => log(line);

    // Pre-flash actions (explicit list + auto-* flags, deduped)
    const preFlash = buildPreFlashActions(flashCfg, options?.autoActivate, options?.autoUnlock);
    // SMP has no pre-upload activate/unlock; run 'activate' (image confirm)
    // after the upload instead.
    const mcumgrPostUploadActivate = isMcuMgr && preFlash.some((a) => a.type === 'activate');
    for (const action of preFlash) {
      if (isMcuMgr) {
        log(`[lynx]   Skip pre-flash ${action.type} (not applicable to MCUmgr/SMP)`);
        continue;
      }
      log(`[lynx]   Pre-flash: ${action.type}`);
      const rc = await executeAction(backend, action, cfg.board.chip, options?.deviceId, onOutput);
      if (rc !== 0) {
        log(`[lynx]   Pre-flash ${action.type} failed (exit ${rc})`);
        vscode.window.showErrorMessage(`Lynx: Pre-flash ${action.type} failed`);
        return false;
      }
    }

    // Write
    log('[lynx]   Writing...');
    const rc = await backend.write(cfg.board.chip, file, addrNum, options?.deviceId, onOutput);
    if (rc !== 0) {
      log(`[lynx]   Flash write failed (exit code ${rc})`);
      vscode.window.showErrorMessage('Lynx: Flash write failed');
      return false;
    }

    // MCUmgr: post-upload permanent activation (image confirm).
    if (mcumgrPostUploadActivate) {
      log('[lynx]   Post-upload: image confirm (activate)');
      const arc = await backend.activate(cfg.board.chip, options?.deviceId, onOutput);
      if (arc !== 0) {
        log(`[lynx]   Post-upload activate failed (exit ${arc})`);
        vscode.window.showErrorMessage('Lynx: Post-upload activate failed');
        return false;
      }
    }

    // Post-flash actions (explicit list + auto-reset flag, deduped)
    const postFlash = buildPostFlashActions(flashCfg, options?.autoReset);
    for (const action of postFlash) {
      if (isMcuMgr && (action.type === 'verify' || action.type === 'unlock')) {
        log(`[lynx]   Skip post-flash ${action.type} (not applicable to MCUmgr/SMP)`);
        continue;
      }
      log(`[lynx]   Post-flash: ${action.type}`);
      const prc = await executeAction(backend, action, cfg.board.chip, options?.deviceId, onOutput);
      if (prc !== 0) {
        log(`[lynx]   Post-flash ${action.type} failed (exit ${prc})`);
      }
    }

    log('[lynx] Flash write succeeded');
    vscode.window.showInformationMessage(`Lynx: Flash write succeeded — ${cfg.projectKey}`);
    return true;
  } catch (err) {
    channel.appendLine(`[lynx] Flash error: ${err}`);
    options?.onLine?.(`[lynx] Flash error: ${err}`);
    vscode.window.showErrorMessage(`Lynx: Flash error — ${err}`);
    return false;
  }
}

/**
 * Flash erase command.
 */
export async function flashErase(
  workspace: WorkspaceConfig,
  projectName?: string,
  address: string = '0x00000000',
  size: string = '64k'
): Promise<void> {
  const cfg = resolveConfig(workspace, projectName);
  const backend = createBackend(cfg.backend, cfg.workspace.sourceDir);
  const channel = getBuildChannel();
  channel.show(true);

  const addrNum = address.startsWith('0x') ? parseInt(address, 16) : parseInt(address, 10);
  const sizeNum = parseSize(size);

  try {
    const onOutput = (line: string) => channel.appendLine(line);
    channel.appendLine(`[lynx] === Flash Erase: ${cfg.projectKey} ===`);
    channel.appendLine(`[lynx]   Address: 0x${addrNum.toString(16).toUpperCase()} Size: ${size}`);
    const rc = await backend.erase(cfg.board.chip, addrNum, sizeNum, undefined, onOutput);
    if (rc !== 0) {
      channel.appendLine(`[lynx] Erase failed (exit code ${rc})`);
      vscode.window.showErrorMessage('Lynx: Flash erase failed');
    } else {
      channel.appendLine('[lynx] Flash erase succeeded');
      vscode.window.showInformationMessage('Lynx: Flash erase succeeded');
    }
  } catch (err) {
    channel.appendLine(`[lynx] Flash erase error: ${err}`);
    vscode.window.showErrorMessage(`Lynx: Flash erase error — ${err}`);
  }
}

function parseSize(s: string): number {
  s = s.trim().toLowerCase();
  if (s.endsWith('k')) { return parseInt(s.slice(0, -1), 10) * 1024; }
  if (s.endsWith('m')) { return parseInt(s.slice(0, -1), 10) * 1024 * 1024; }
  if (s.startsWith('0x')) { return parseInt(s, 16); }
  return parseInt(s, 10);
}
