/**
 * Setup tree view - surfaces host-tool / toolchain health at a glance.
 *
 * Shown above the Projects view. Top level: Overview, Host Tools, Toolchains.
 * Host Tools children are live-checked (CMake, Cygwin, Python+Lynx CLI, BDT);
 * Toolchains children are the entries from lynx.yml. Clicking a node opens the
 * relevant doc (markdown preview) or, for configurable tools, its setting.
 */

import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import { spawnSync } from 'child_process';
import { WorkspaceConfig } from '../workspace/types';
import { expandPath } from '../workspace/parser';
import { getPythonExe, isBareCommand, resetPythonCache } from '../build/python';

export type DocKey = 'overview' | 'host-tools' | 'toolchains' | 'settings';

/** Metadata for host tools that can be selected or installed via winget. */
export interface ToolMeta {
  setting: string;          // the lynx.* setting to write when selecting
  wingetId?: string;        // winget package id, if installable
  pipPackage?: string;      // package installed into the configured Python
  pickType: 'file' | 'folder';
  label: string;
  postInstallNote?: string; // shown to the user after a winget install
}

export const TOOL_META: Record<string, ToolMeta> = {
  cmake: { setting: 'lynx.cmakePath', wingetId: 'Kitware.CMake', pickType: 'file', label: 'CMake' },
  cygwin: { setting: 'lynx.cygwinPath', pickType: 'folder', label: 'Cygwin' },
  python: { setting: 'lynx.pythonPath', wingetId: 'Python.Python.3.12', pickType: 'file', label: 'Python' },
  'lynx-cli': { setting: 'lynx.pythonPath', pipPackage: 'lynx-sdk', pickType: 'file', label: 'Python for Lynx CLI' },
};

export class SetupNode extends vscode.TreeItem {
  public toolKey?: string;
  constructor(
    public readonly id: string,
    label: string,
    collapsible: vscode.TreeItemCollapsibleState,
    public readonly doc: DocKey,
  ) {
    super(label, collapsible);
    this.contextValue = 'setup';
  }
}

export interface HostToolStatus {
  label: string;
  path: string;
  ok: boolean;
  detail: string;
  category: string;
  requiredVersion: string;
  detectedVersion: string;
  setting?: string;
  toolKey?: string;
}

export class SetupTreeProvider implements vscode.TreeDataProvider<SetupNode> {
  private _onDidChange = new vscode.EventEmitter<SetupNode | undefined>();
  readonly onDidChangeTreeData = this._onDidChange.event;

  private workspace: WorkspaceConfig | null = null;
  private toolStatuses: HostToolStatus[] = [];

  constructor() {}

  setWorkspace(ws: WorkspaceConfig | null): void {
    this.workspace = ws;
    // Non-blocking: checks use spawnSync; don't stall activation.
    this.refresh();
  }

  refresh(): void {
    resetPythonCache(); // re-probe python (setting may have changed)
    this.toolStatuses = this.workspace ? this.checkHostTools(this.workspace) : [];
    this._onDidChange.fire(undefined);
  }

  getToolStatuses(): HostToolStatus[] {
    return this.toolStatuses.map((status) => ({ ...status }));
  }

  private checkHostTools(ws: WorkspaceConfig): HostToolStatus[] {
    const out: HostToolStatus[] = [];

    // CMake
    const cmakeRaw = ws.cmake.path || '';
    const cmakePath = cmakeRaw ? expandPath(cmakeRaw, ws.sourceDir) : 'cmake';
    const cmakeProbe = probeCommand(cmakePath, ['--version'], /cmake version\s+([^\s]+)/i);
    const cmakeOk = cmakeProbe.ok || (cmakeRaw ? fs.existsSync(cmakePath) : false);
    out.push({ label: 'CMake', path: cmakePath, ok: cmakeOk, detail: cmakeRaw ? 'lynx.yml' : 'PATH', category: 'Build System', requiredVersion: 'configured', detectedVersion: cmakeProbe.version, setting: 'lynx.cmakePath', toolKey: 'cmake' });

    // Cygwin (make)
    const cygRaw = ws.env.cygwin || '';
    const cygPath = cygRaw ? expandPath(cygRaw, ws.sourceDir) : '';
    const makePath = cygPath ? path.join(cygPath, process.platform === 'win32' ? 'make.exe' : 'make') : 'make';
    const makeProbe = cygPath ? probeCommand(makePath, ['--version'], /GNU Make\s+([^\s]+)/i) : { ok: false, version: '—' };
    out.push({ label: 'Cygwin (make)', path: cygPath || '(not set)', ok: !!cygPath && (fs.existsSync(makePath) || makeProbe.ok), detail: cygRaw ? 'lynx.yml' : 'not set', category: 'Build System', requiredVersion: 'configured', detectedVersion: makeProbe.version, setting: 'lynx.cygwinPath', toolKey: 'cygwin' });

    // Python
    const py = getPythonExe(ws);
    const pyProbe = probeCommand(py, ['--version'], /Python\s+([^\s]+)/i);
    out.push({ label: 'Python', path: py, ok: pyProbe.ok, detail: pyProbe.ok ? 'interpreter available' : 'interpreter missing', category: 'Python', requiredVersion: 'Python 3', detectedVersion: pyProbe.version, setting: 'lynx.pythonPath', toolKey: 'python' });

    // Lynx CLI owns manifest resolution and interactive menuconfig.
    const cliProbe = probeCommand(py, ['-m', 'lynx_sdk.cli', '--version'], /lynx\s+([^\s]+)/i);
    out.push({ label: 'Lynx CLI', path: `${py} -m lynx_sdk.cli`, ok: cliProbe.ok, detail: cliProbe.ok ? 'lynx-sdk available' : 'install with pip', category: 'SDK', requiredVersion: 'installed', detectedVersion: cliProbe.version, setting: 'lynx.pythonPath', toolKey: 'lynx-cli' });

    // BDT (Cmd_download_tool) - proprietary, select-only (no winget); path comes from lynx.yml
    let bdtPath = '';
    let bdtOk = false;
    for (const be of Object.values(ws.backends)) {
      const exe = be.executable || be.tool || '';
      if (!exe) { continue; }
      bdtPath = expandPath(exe, ws.sourceDir);
      bdtOk = fs.existsSync(bdtPath);
      break;
    }
    out.push({ label: 'BDT (Cmd_download_tool)', path: bdtPath || '(not set)', ok: bdtOk, detail: bdtPath ? 'lynx.yml' : 'not set', category: 'Flashing', requiredVersion: 'configured', detectedVersion: bdtOk ? 'installed' : '—' });

    return out;
  }

  getTreeItem(node: SetupNode): vscode.TreeItem {
    return node;
  }

  getChildren(element?: SetupNode): SetupNode[] {
    if (!element) {
      const overview = new SetupNode('overview', 'Overview', vscode.TreeItemCollapsibleState.None, 'overview');
      overview.iconPath = new vscode.ThemeIcon('book');
      overview.contextValue = 'setup-overview';
      overview.command = { command: 'lynx.setup.openOverview', title: 'Open Setup Overview', arguments: ['overview'] };
      overview.tooltip = 'Open the visual SDK setup overview';

      const host = new SetupNode('host-tools', 'Host Tools', vscode.TreeItemCollapsibleState.Expanded, 'host-tools');
      host.iconPath = new vscode.ThemeIcon('tools');
      host.description = `${this.toolStatuses.filter((tool) => tool.ok).length}/${this.toolStatuses.length} OK`;
      host.tooltip = 'CMake, Cygwin, Python, BDT - click items for details';
      host.command = { command: 'lynx.setup.openOverview', title: 'Open Host Tools', arguments: ['host-tools'] };

      const tcs = new SetupNode('toolchains', 'Toolchains', vscode.TreeItemCollapsibleState.Expanded, 'toolchains');
      tcs.iconPath = new vscode.ThemeIcon('package');
      tcs.description = this.workspace?.defaults.toolchain || undefined;
      tcs.tooltip = 'Toolchains declared in lynx.yml';
      tcs.command = { command: 'lynx.setup.openOverview', title: 'Open Toolchains', arguments: ['toolchains'] };

      return [overview, host, tcs];
    }

    if (element.id === 'host-tools') {
      return this.toolStatuses.map((s) => {
        const node = new SetupNode('tool-' + s.label, s.label, vscode.TreeItemCollapsibleState.None, 'host-tools');
        node.iconPath = new vscode.ThemeIcon(s.ok ? 'pass' : 'error');
        node.description = s.path;
        node.tooltip = `${s.label}\npath: ${s.path}\nstatus: ${s.ok ? 'ok' : 'missing'} (${s.detail})${s.setting ? `\nsetting: ${s.setting}` : ''}`;
        // Tools with a toolKey get Select/Install actions via the contextValue.
        // The status suffix (-ok/-missing) lets the install action hide when
        // the tool is already found.
        if (s.toolKey) {
          node.toolKey = s.toolKey;
          node.contextValue = `setup-tool-${s.toolKey}-${s.ok ? 'ok' : 'missing'}`;
        }
        // Configurable tools open their setting; others open the doc.
        node.command = s.setting
          ? { command: 'lynx.openSetupSetting', title: 'Open Setting', arguments: [s.setting] }
          : { command: 'lynx.openSetupDoc', title: 'Open Doc', arguments: ['host-tools'] };
        return node;
      });
    }

    if (element.id === 'toolchains' && this.workspace) {
      return Object.entries(this.workspace.toolchains).map(([key, tc]) => {
        const tcPath = expandPath(tc.path, this.workspace!.sourceDir);
        const ok = fs.existsSync(tcPath);
        const node = new SetupNode('tc-' + key, tc.name || key, vscode.TreeItemCollapsibleState.None, 'toolchains');
        node.iconPath = new vscode.ThemeIcon(ok ? 'pass' : 'error');
        node.description = `${tc.arch} · ${ok ? 'found' : 'missing'}`;
        node.tooltip = `${tc.name || key}\narch: ${tc.arch}\nvendor: ${tc.vendor}\npath: ${tcPath}`;
        node.command = { command: 'lynx.setup.openOverview', title: 'Open Toolchains', arguments: ['toolchains'] };
        return node;
      });
    }

    return [];
  }
}

function probeCommand(cmd: string, args: string[], versionPattern: RegExp): { ok: boolean; version: string } {
  try {
    const result = spawnSync(cmd, args, {
      encoding: 'utf8',
      shell: isBareCommand(cmd) && process.platform === 'win32',
      timeout: 5000,
    });
    const output = `${result.stdout || ''}\n${result.stderr || ''}`;
    const match = output.match(versionPattern);
    return { ok: result.status === 0, version: match?.[1] || (result.status === 0 ? 'detected' : '—') };
  } catch {
    return { ok: false, version: '—' };
  }
}
