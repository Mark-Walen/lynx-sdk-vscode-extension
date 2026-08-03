import * as vscode from 'vscode';
import { WorkspaceConfig } from '../workspace/types';
import { resolveConfig } from '../workspace/resolver';
import { createBackend, DeviceInfo } from '../flash/backend';
import { getBuildChannel } from '../outputChannels';

/**
 * List connected devices via the backend.
 */
export async function listDevices(
  workspace: WorkspaceConfig,
  projectName?: string
): Promise<DeviceInfo[]> {
  const cfg = resolveConfig(workspace, projectName);
  const backend = createBackend(cfg.backend, cfg.workspace.sourceDir);
  const channel = getBuildChannel();
  channel.show(true);

  try {
    channel.appendLine(`[lynx] === Device List: ${cfg.backendKey} ===`);
    const devices = await backend.listDevices();
    if (devices.length === 0) {
      channel.appendLine('[lynx] No devices found');
      vscode.window.showInformationMessage('Lynx: No devices found');
    } else {
      for (const [i, dev] of devices.entries()) {
        channel.appendLine(`[lynx]   [${i}] ${dev.raw}`);
      }
      vscode.window.showInformationMessage(`Lynx: ${devices.length} device(s) found`);
    }
    return devices;
  } catch (err) {
    channel.appendLine(`[lynx] Device list error: ${err}`);
    vscode.window.showErrorMessage(`Lynx: Device list error — ${err}`);
    return [];
  }
}

/**
 * Reset a device.
 */
export async function resetDevice(
  workspace: WorkspaceConfig,
  projectName?: string,
  deviceId?: number
): Promise<void> {
  const cfg = resolveConfig(workspace, projectName);
  const backend = createBackend(cfg.backend, cfg.workspace.sourceDir);
  const channel = getBuildChannel();
  channel.show(true);

  try {
    channel.appendLine(`[lynx] === Device Reset: ${cfg.board.chip} ===`);
    const rc = await backend.reset(cfg.board.chip, deviceId);
    if (rc !== 0) {
      channel.appendLine(`[lynx] Reset failed (exit code ${rc})`);
      vscode.window.showErrorMessage('Lynx: Device reset failed');
    } else {
      channel.appendLine('[lynx] Device reset succeeded');
      vscode.window.showInformationMessage('Lynx: Device reset succeeded');
    }
  } catch (err) {
    channel.appendLine(`[lynx] Device reset error: ${err}`);
    vscode.window.showErrorMessage(`Lynx: Device reset error — ${err}`);
  }
}

/**
 * Activate a device (wake from low-power).
 */
export async function activateDevice(
  workspace: WorkspaceConfig,
  projectName?: string,
  deviceId?: number
): Promise<void> {
  const cfg = resolveConfig(workspace, projectName);
  const backend = createBackend(cfg.backend, cfg.workspace.sourceDir);
  const channel = getBuildChannel();
  channel.show(true);

  try {
    channel.appendLine(`[lynx] === Device Activate: ${cfg.board.chip} ===`);
    const rc = await backend.activate(cfg.board.chip, deviceId);
    if (rc !== 0) {
      channel.appendLine(`[lynx] Activation failed (exit code ${rc})`);
      vscode.window.showErrorMessage('Lynx: Device activation failed');
    } else {
      channel.appendLine('[lynx] Device activation succeeded');
      vscode.window.showInformationMessage('Lynx: Device activation succeeded');
    }
  } catch (err) {
    channel.appendLine(`[lynx] Device activate error: ${err}`);
    vscode.window.showErrorMessage(`Lynx: Device activate error — ${err}`);
  }
}
