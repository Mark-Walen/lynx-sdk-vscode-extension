import * as path from 'path';
import * as fs from 'fs';
import * as vscode from 'vscode';
import { WorkspaceConfig, FlashActionConfig } from '../workspace/types';
import { resolveConfig } from '../workspace/resolver';
import { createBackend, FlashBackend, OutputCallback } from './backend';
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
      // Unlock = protect with size=0 (whole chip)
      return backend.protect(chip, 0, 0, deviceId, onOutput);
    case 'reset':
      return backend.reset(chip, deviceId, onOutput);
    case 'verify':
    case 'confirm':
      // Not supported by Telink backend; harmless no-ops.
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
  }
): Promise<boolean> {
  const cfg = resolveConfig(workspace, projectName);
  const backend = createBackend(cfg.backend, cfg.workspace.sourceDir);
  const channel = getBuildChannel();
  channel.show(true);

  try {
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

    channel.appendLine(`[lynx] === Flash Write: ${cfg.projectKey} ===`);
    channel.appendLine(`[lynx]   Backend: ${cfg.backendKey}`);
    channel.appendLine(`[lynx]   Chip: ${cfg.board.chip}`);
    channel.appendLine(`[lynx]   File: ${file}`);

    if (!fs.existsSync(file)) {
      channel.appendLine(`[lynx]   File not found: ${file}`);
      vscode.window.showErrorMessage(`Lynx: firmware file not found - ${file}. Build the project first.`);
      return false;
    }
    channel.appendLine(`[lynx]   Address: 0x${addrNum.toString(16).toUpperCase()}`);

    // Streaming callback - mirrors python telink._run: log each line as it arrives
    const onOutput = (line: string) => channel.appendLine(line);

    // Pre-flash actions (explicit list + auto-* flags, deduped)
    const preFlash = buildPreFlashActions(flashCfg, options?.autoActivate, options?.autoUnlock);
    for (const action of preFlash) {
      channel.appendLine(`[lynx]   Pre-flash: ${action.type}`);
      const rc = await executeAction(backend, action, cfg.board.chip, options?.deviceId, onOutput);
      if (rc !== 0) {
        channel.appendLine(`[lynx]   Pre-flash ${action.type} failed (exit ${rc})`);
        vscode.window.showErrorMessage(`Lynx: Pre-flash ${action.type} failed`);
        return false;
      }
    }

    // Write
    channel.appendLine('[lynx]   Writing...');
    const rc = await backend.write(cfg.board.chip, file, addrNum, options?.deviceId, onOutput);
    if (rc !== 0) {
      channel.appendLine(`[lynx]   Flash write failed (exit code ${rc})`);
      vscode.window.showErrorMessage('Lynx: Flash write failed');
      return false;
    }

    // Post-flash actions (explicit list + auto-reset flag, deduped)
    const postFlash = buildPostFlashActions(flashCfg, options?.autoReset);
    for (const action of postFlash) {
      channel.appendLine(`[lynx]   Post-flash: ${action.type}`);
      const rc = await executeAction(backend, action, cfg.board.chip, options?.deviceId, onOutput);
      if (rc !== 0) {
        channel.appendLine(`[lynx]   Post-flash ${action.type} failed (exit ${rc})`);
      }
    }

    channel.appendLine('[lynx] Flash write succeeded');
    vscode.window.showInformationMessage(`Lynx: Flash write succeeded — ${cfg.projectKey}`);
    return true;
  } catch (err) {
    channel.appendLine(`[lynx] Flash error: ${err}`);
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
