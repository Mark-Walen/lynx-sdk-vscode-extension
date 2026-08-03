import * as vscode from 'vscode';

let projectStatusBar: vscode.StatusBarItem | null = null;
let buildStatusBar: vscode.StatusBarItem | null = null;
let buildActionStatusBar: vscode.StatusBarItem | null = null;
let cleanActionStatusBar: vscode.StatusBarItem | null = null;
let deviceStatusBar: vscode.StatusBarItem | null = null;
let snifferStatusBar: vscode.StatusBarItem | null = null;
let monitorStatusBar: vscode.StatusBarItem | null = null;
let flashStatusBar: vscode.StatusBarItem | null = null;
let buildFlashMonitorStatusBar: vscode.StatusBarItem | null = null;

export type BuildState = 'idle' | 'building' | 'success' | 'failed';

export interface SnifferStatusState {
  connected: boolean;
  sniffing: boolean;
  port?: string;
  channel?: number;
  pps?: number;
  captured?: number;
}

let currentBuildState: BuildState = 'idle';
let currentProjectName: string = '';
let activeMonitorPort = '';
let activeMonitorBaudRate: number | undefined;

export function createStatusBarItems(): void {
  // Project selector
  projectStatusBar = vscode.window.createStatusBarItem(
    vscode.StatusBarAlignment.Left,
    100
  );
  projectStatusBar.command = 'lynx.selectProject';
  projectStatusBar.tooltip = 'Select Lynx project';
  projectStatusBar.show();

  // Build state
  buildStatusBar = vscode.window.createStatusBarItem(
    vscode.StatusBarAlignment.Left,
    99
  );
  buildStatusBar.command = 'lynx.showBuildOutput';
  buildStatusBar.hide();

  // Persistent active-project build action.
  buildActionStatusBar = vscode.window.createStatusBarItem(
    vscode.StatusBarAlignment.Right,
    99
  );
  buildActionStatusBar.text = '$(tools) Build';
  buildActionStatusBar.command = 'lynx.build';
  buildActionStatusBar.tooltip = 'Build the active Lynx project';
  buildActionStatusBar.show();

  // Persistent active-project clean action.
  cleanActionStatusBar = vscode.window.createStatusBarItem(
    vscode.StatusBarAlignment.Right,
    98
  );
  cleanActionStatusBar.text = '$(trash) Clean';
  cleanActionStatusBar.command = 'lynx.clean';
  cleanActionStatusBar.tooltip = 'Clean the active Lynx project build directory';
  cleanActionStatusBar.show();

  // Device indicator
  deviceStatusBar = vscode.window.createStatusBarItem(
    vscode.StatusBarAlignment.Right,
    100
  );
  deviceStatusBar.command = 'lynx.deviceList';
  deviceStatusBar.tooltip = 'List connected devices';
  deviceStatusBar.hide();

  // Flash the active project directly; the sidebar remains available for
  // selecting and flashing an individual configured image.
  flashStatusBar = vscode.window.createStatusBarItem(
    vscode.StatusBarAlignment.Right,
    97
  );
  flashStatusBar.text = '$(zap) Flash';
  flashStatusBar.command = 'lynx.flashWrite';
  flashStatusBar.tooltip = 'Flash the active Lynx project';
  flashStatusBar.show();

  // ESP-IDF-style one-click active-project workflow.
  buildFlashMonitorStatusBar = vscode.window.createStatusBarItem(
    vscode.StatusBarAlignment.Right,
    96
  );
  buildFlashMonitorStatusBar.text = '$(flame)';
  buildFlashMonitorStatusBar.command = 'lynx.buildFlashMonitor';
  buildFlashMonitorStatusBar.tooltip = 'Build, flash, then open Serial Monitor for the active Lynx project';
  buildFlashMonitorStatusBar.show();

  // Connect the selected serial port immediately. Port selection/configuration
  // remains available in the native Monitor tree.
  monitorStatusBar = vscode.window.createStatusBarItem(
    vscode.StatusBarAlignment.Right,
    95
  );
  monitorStatusBar.command = 'lynx.monitor.connectSelected';
  refreshMonitorStatusBar();

  // Sniffer indicator (opens the Sniffer editor panel)
  snifferStatusBar = vscode.window.createStatusBarItem(
    vscode.StatusBarAlignment.Right,
    90
  );
  snifferStatusBar.command = 'lynx.sniffer.open';
  snifferStatusBar.tooltip = 'Open Lynx Sniffer';
  snifferStatusBar.hide();
}

export function setProjectName(name: string): void {
  currentProjectName = name;
  if (projectStatusBar) {
    projectStatusBar.text = `$(organization) Lynx: ${name}`;
    projectStatusBar.tooltip = `Active project: ${name}\nClick to change`;
  }
}

export function setBuildState(state: BuildState): void {
  currentBuildState = state;
  if (!buildStatusBar) { return; }

  switch (state) {
    case 'building':
      buildStatusBar.text = '$(sync~spin) Building...';
      buildStatusBar.backgroundColor = undefined;
      buildStatusBar.show();
      break;
    case 'success':
      buildStatusBar.text = '$(check) Build OK';
      buildStatusBar.backgroundColor = undefined;
      buildStatusBar.show();
      // Auto-hide after 5 seconds
      setTimeout(() => {
        if (currentBuildState === 'success') {
          buildStatusBar?.hide();
        }
      }, 5000);
      break;
    case 'failed':
      buildStatusBar.text = '$(error) Build failed';
      buildStatusBar.backgroundColor = new vscode.ThemeColor('statusBarItem.errorBackground');
      buildStatusBar.show();
      break;
    case 'idle':
    default:
      buildStatusBar.hide();
      break;
  }
}

export function setDeviceConnected(connected: boolean, info?: string): void {
  if (!deviceStatusBar) { return; }
  if (connected) {
    deviceStatusBar.text = `$(plug) ${info || 'Device connected'}`;
    deviceStatusBar.show();
  } else {
    deviceStatusBar.hide();
  }
}

export function setSnifferStatus(state: SnifferStatusState | null): void {
  if (!snifferStatusBar) { return; }
  if (!state || (!state.connected && !state.sniffing)) {
    snifferStatusBar.hide();
    return;
  }
  const parts: string[] = [];
  if (state.sniffing) {
    parts.push('$(radio-tower)');
    if (state.channel !== undefined) { parts.push(`ch${state.channel}`); }
    if (state.pps !== undefined) { parts.push(`${state.pps}pkt/s`); }
    if (state.captured !== undefined) { parts.push(`${state.captured}`); }
    snifferStatusBar.tooltip = `Sniffer capturing - ${state.captured ?? 0} packets, ~${state.pps ?? 0} pkt/s${state.port ? ' on ' + state.port : ''}`;
  } else {
    parts.push('$(plug)');
    if (state.port) { parts.push(state.port); }
    snifferStatusBar.tooltip = `Sniffer connected${state.port ? ' on ' + state.port : ''}`;
  }
  snifferStatusBar.text = parts.join(' ');
  snifferStatusBar.show();
}

export function setMonitorStatus(port?: string, baudRate?: number): void {
  activeMonitorPort = port || '';
  activeMonitorBaudRate = baudRate;
  refreshMonitorStatusBar();
}

export function refreshMonitorStatusBar(): void {
  if (!monitorStatusBar) { return; }
  const selectedPort = vscode.workspace.getConfiguration('lynx.monitor').get<string>('port', '');
  if (activeMonitorPort) {
    monitorStatusBar.text = `$(vm-connect) ${activeMonitorPort}`;
    monitorStatusBar.tooltip = `Serial monitor connected to ${activeMonitorPort}${activeMonitorBaudRate ? ` at ${activeMonitorBaudRate} baud` : ''}`;
    monitorStatusBar.backgroundColor = new vscode.ThemeColor('statusBarItem.prominentBackground');
  } else if (selectedPort) {
    monitorStatusBar.text = `$(plug) ${selectedPort}`;
    monitorStatusBar.tooltip = `Connect selected serial port ${selectedPort}`;
    monitorStatusBar.backgroundColor = undefined;
  } else {
    monitorStatusBar.text = '$(terminal) Select Serial';
    monitorStatusBar.tooltip = 'Select and connect a serial port';
    monitorStatusBar.backgroundColor = undefined;
  }
  monitorStatusBar.show();
}

export function disposeStatusBarItems(): void {
  projectStatusBar?.dispose();
  projectStatusBar = null;
  buildStatusBar?.dispose();
  buildStatusBar = null;
  buildActionStatusBar?.dispose();
  buildActionStatusBar = null;
  cleanActionStatusBar?.dispose();
  cleanActionStatusBar = null;
  deviceStatusBar?.dispose();
  deviceStatusBar = null;
  snifferStatusBar?.dispose();
  snifferStatusBar = null;
  monitorStatusBar?.dispose();
  monitorStatusBar = null;
  flashStatusBar?.dispose();
  flashStatusBar = null;
  buildFlashMonitorStatusBar?.dispose();
  buildFlashMonitorStatusBar = null;
}
