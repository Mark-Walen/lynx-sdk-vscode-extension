import * as crypto from 'crypto';
import * as vscode from 'vscode';
import { WorkspaceConfig } from '../workspace/types';
import { flashWrite } from '../flash/commands';
import { McuMgrBackend, McuMgrSlotInfo, buildMcuMgrConfig } from '../flash/mcumgr';
import { checkMcubootTools, ToolPresence } from '../flash/toolCheck';
import { getFlashChannel, getOtaChannel } from '../outputChannels';
import { runOtaUpgrade, runOtaScan, otaUpgradePreview } from '../ota/commands';
import type { BleScanDevice, LynxOtaConfig, UpgradeProgress } from '../ota/types';
import type { OutputCallback } from '../flash/backend';

/**
 * Flash / OTA Tool - inline-HTML editor webview (no new sidebar).
 *
 * Two tabs:
 *   - Flash: backend selector (BDT | MCUmgr), MCUboot host-tool status, SMP
 *     connection settings + dual-slot image table, and the classic BDT
 *     project/image/address form. Everything is also reachable from the
 *     existing Flash sidebar tree (`lynx.flashWrite`/`lynx.flashErase` route
 *     through the same `lynx.flash.backend` setting).
 *   - OTA: `lynx ota upgrade` over UART/BLE with a generated-command box.
 *     Runs via the tested Python CLI; output streams to the Lynx OTA
 *     OutputChannel + the webview console. No terminal is created.
 *
 * The panel renders once and drives dynamic regions (slot table, console,
 * tool status, busy state) with postMessage, so user-entered form values
 * survive console updates.
 */

export type McuMgrSettingsView = {
  path: string;
  connType: 'serial' | 'ble';
  port: string;
  baudRate: number;
  peerName: string;
  timeout: number;
  mtu: number;
  imgtoolPath: string;
};

export interface ToolStatusView {
  label: string;
  found: boolean;
  path: string;
  hint: string;
}

interface PanelState {
  workspaceName: string;
  projects: { key: string; target: string; board: string; images: { file: string; address: string }[]; artifact: string }[];
  backend: 'bdt' | 'mcumgr';
  mcuMgr: McuMgrSettingsView;
  tools: ToolStatusView[];
  /** Tab to activate on first render ('ota' when opened from the sidebar button). */
  initialTab: 'flash' | 'ota';
}

type FlashToolMessage =
  | { command: 'setBackend'; backend: 'bdt' | 'mcumgr' }
  | { command: 'saveMcuMgrSettings'; settings: McuMgrSettingsView }
  | { command: 'listImages' | 'uploadImage' | 'eraseImage' | 'resetDevice' | 'refreshTools' | 'pickFwFile' }
  | { command: 'testImage' | 'confirmImage'; hash: string }
  | { command: 'bdtFlash'; opts: { project: string; file?: string; address?: string; deviceId?: string; reset: boolean } }
  | { command: 'otaPreview' | 'otaRun'; config: LynxOtaConfig }
  | { command: 'otaScan'; timeout: number; continuous?: boolean; interval?: number; stale?: number; json?: boolean }
  | { command: 'otaCancel' }
  | { command: 'clearConsole'; stream: 'flash' | 'ota' }
  | { command: 'copy'; text: string };

type PanelPostMessage =
  | { type: 'state'; state: PanelState }
  | { type: 'backend'; backend: 'bdt' | 'mcumgr' }
  | { type: 'tools'; tools: ToolStatusView[] }
  | { type: 'settings'; settings: McuMgrSettingsView }
  | { type: 'console'; stream: 'flash' | 'ota'; line: string }
  | { type: 'consoleClear'; stream: 'flash' | 'ota' }
  | { type: 'slots'; slots: McuMgrSlotInfo[] }
  | { type: 'busy'; busy: boolean }
  | { type: 'otaPreview'; command: string }
  | { type: 'scanDevices'; devices: BleScanDevice[] }
  | { type: 'otaProgress'; progress: UpgradeProgress }
  | { type: 'fwFile'; path: string };

export class FlashToolPanel {
  private static current: FlashToolPanel | undefined;
  private readonly panel: vscode.WebviewPanel;
  private workspace: WorkspaceConfig;
  private busy = false;
  private activeAbort: AbortController | null = null;
  private initialTab: 'flash' | 'ota' = 'flash';

  private constructor(workspace: WorkspaceConfig, tab: 'flash' | 'ota' = 'flash') {
    this.workspace = workspace;
    this.initialTab = tab;
    this.panel = vscode.window.createWebviewPanel(
      'lynx.flashTool',
      'Flash / OTA Tool',
      vscode.ViewColumn.Active,
      { enableScripts: true, retainContextWhenHidden: true },
    );
    this.panel.webview.onDidReceiveMessage((message: FlashToolMessage) => this.handle(message));
    this.panel.onDidDispose(() => { FlashToolPanel.current = undefined; });
    this.render();
  }

  /** Open (or reveal) the panel, activating the given tab on render. */
  static show(workspace: WorkspaceConfig, tab: 'flash' | 'ota' = 'flash'): void {
    if (FlashToolPanel.current) {
      FlashToolPanel.current.workspace = workspace;
      FlashToolPanel.current.initialTab = tab;
      FlashToolPanel.current.render();
      FlashToolPanel.current.panel.reveal(vscode.ViewColumn.Active);
      return;
    }
    FlashToolPanel.current = new FlashToolPanel(workspace, tab);
  }

  static update(workspace: WorkspaceConfig): void {
    if (!FlashToolPanel.current) { return; }
    FlashToolPanel.current.workspace = workspace;
    FlashToolPanel.current.render();
  }

  /** Push a backend change to an open panel (e.g. via Settings UI). */
  static notifyBackend(): void {
    const p = FlashToolPanel.current;
    if (!p) { return; }
    const backend = vscode.workspace.getConfiguration('lynx').get<'bdt' | 'mcumgr'>('flash.backend', 'bdt');
    p.post({ type: 'backend', backend });
  }

  /** Push mcumgr settings + tool status to an open panel (e.g. via Settings UI). */
  static notifyMcumgr(): void {
    const p = FlashToolPanel.current;
    if (!p) { return; }
    p.post({ type: 'tools', tools: p.toolsView() });
    p.post({ type: 'settings', settings: p.readMcuMgrSettings() });
  }

  private post(message: PanelPostMessage): void {
    void this.panel.webview.postMessage(message);
  }

  private setBusy(busy: boolean): void {
    this.busy = busy;
    this.post({ type: 'busy', busy });
  }

  private stream(stream: 'flash' | 'ota', line: string): void {
    const ch = stream === 'ota' ? getOtaChannel() : getFlashChannel();
    ch.appendLine(line);
    this.post({ type: 'console', stream, line });
  }

  private mcuMgr(): McuMgrBackend {
    return new McuMgrBackend(buildMcuMgrConfig());
  }

  /**
   * Optional host-tool guard. mcumgr and the serial port are *optional* - no
   * warning is shown when they are missing - but any MCUmgr operation that is
   * actually invoked must report a clear error instead of a raw ENOENT.
   */
  private assertMcuMgrReady(): void {
    const [mcumgr] = checkMcubootTools();
    const s = this.readMcuMgrSettings();
    if (!mcumgr.found) {
      throw new Error('mcumgr executable not found — install mcumgr or set lynx.mcumgr.path');
    }
    if (s.connType === 'serial' && !s.port.trim()) {
      throw new Error('serial port not set — enter a COM port (lynx.mcumgr.port)');
    }
    if (s.connType === 'ble' && !s.peerName.trim()) {
      throw new Error('BLE peer name not set — enter a peer name (lynx.mcumgr.peerName)');
    }
  }

  private toolsView(): ToolStatusView[] {
    const [mcumgr, imgtool] = checkMcubootTools();
    return [
      { label: 'mcumgr', found: mcumgr.found, path: mcumgr.path, hint: mcumgr.hint },
      { label: 'imgtool', found: imgtool.found, path: imgtool.path, hint: imgtool.hint },
    ];
  }

  private readMcuMgrSettings(): McuMgrSettingsView {
    const s = vscode.workspace.getConfiguration('lynx.mcumgr');
    return {
      path: s.get<string>('path', ''),
      connType: s.get<'serial' | 'ble'>('connType', 'serial'),
      port: s.get<string>('port', ''),
      baudRate: s.get<number>('baudRate', 115200),
      peerName: s.get<string>('peerName', ''),
      timeout: s.get<number>('timeout', 30),
      mtu: s.get<number>('mtu', 0),
      imgtoolPath: s.get<string>('imgtoolPath', ''),
    };
  }

  private initialState(): PanelState {
    const projects = Object.entries(this.workspace.projects).map(([key, p]) => ({
      key,
      target: p.target,
      board: p.board,
      images: p.flash.images.map((i) => ({ file: i.file, address: i.address })),
      artifact: `${p.target}.bin`,
    }));
    return {
      workspaceName: this.workspace.name,
      projects,
      backend: vscode.workspace.getConfiguration('lynx').get<'bdt' | 'mcumgr'>('flash.backend', 'bdt'),
      mcuMgr: this.readMcuMgrSettings(),
      tools: this.toolsView(),
      initialTab: this.initialTab,
    };
  }

  /** Run a single MCUmgr verb, streaming output and guarding concurrency. */
  private async runMcuOp(fn: (backend: McuMgrBackend, out: OutputCallback) => Promise<number>, label: string): Promise<void> {
    if (this.busy) { return; }
    this.setBusy(true);
    const out: OutputCallback = (line) => this.stream('flash', line);
    try {
      this.assertMcuMgrReady();
      const rc = await fn(this.mcuMgr(), out);
      if (rc !== 0) {
        this.stream('flash', `[lynx] ${label} failed (exit ${rc})`);
        vscode.window.showErrorMessage(`Lynx: ${label} failed`);
      }
    } catch (err) {
      this.stream('flash', `[lynx] ${label} error: ${err}`);
      vscode.window.showErrorMessage(`Lynx: ${label} error — ${err}`);
    } finally {
      this.setBusy(false);
    }
  }

  private async listImages(): Promise<void> {
    if (this.busy) { return; }
    this.setBusy(true);
    try {
      this.assertMcuMgrReady();
      const out: OutputCallback = (line) => this.stream('flash', line);
      const slots = await this.mcuMgr().imageList(out);
      this.post({ type: 'slots', slots });
    } catch (err) {
      this.stream('flash', `[lynx] image list error: ${err}`);
      vscode.window.showErrorMessage(`Lynx: image list error — ${err}`);
    } finally {
      this.setBusy(false);
    }
  }

  private async uploadImage(): Promise<void> {
    if (this.busy) { return; }
    try {
      this.assertMcuMgrReady();
    } catch (err) {
      this.stream('flash', `[lynx] image upload error: ${err}`);
      vscode.window.showErrorMessage(`Lynx: image upload error — ${err}`);
      return;
    }
    const uris = await vscode.window.showOpenDialog({
      canSelectFiles: true,
      canSelectMany: false,
      title: 'Select firmware image (.bin)',
      filters: { 'Firmware image': ['bin'] },
    });
    if (!uris || uris.length === 0) { return; }
    const file = uris[0].fsPath;
    await this.runMcuOp((b, out) => b.write('', file, 0, undefined, out), 'image upload');
    if (!this.busy) { await this.listImages(); }
  }

  private async bdtFlash(opts: { project: string; file?: string; address?: string; deviceId?: string; reset: boolean }): Promise<void> {
    if (this.busy) { return; }
    this.setBusy(true);
    try {
      const ok = await flashWrite(this.workspace, opts.project, {
        file: opts.file || undefined,
        address: opts.address || undefined,
        deviceId: opts.deviceId ? parseInt(opts.deviceId, 10) : undefined,
        autoReset: opts.reset,
        onLine: (line) => this.stream('flash', line),
      });
      if (!ok) { this.stream('flash', '[lynx] BDT flash failed'); }
    } catch (err) {
      this.stream('flash', `[lynx] BDT flash error: ${err}`);
      vscode.window.showErrorMessage(`Lynx: BDT flash error — ${err}`);
    } finally {
      this.setBusy(false);
    }
  }

  private async otaRun(config: LynxOtaConfig): Promise<void> {
    if (this.busy) { return; }
    this.setBusy(true);
    const controller = new AbortController();
    this.activeAbort = controller;
    const out: OutputCallback = (line) => this.stream('ota', line);
    // Progress frames parsed from stdout become `otaProgress` webview messages;
    // the progress card (not the removed console) is the upgrade display.
    const onProgress = (progress: UpgradeProgress) => this.post({ type: 'otaProgress', progress });
    try {
      const { exitCode } = await runOtaUpgrade(this.workspace, config, out, onProgress, controller.signal);
      if (controller.signal.aborted) {
        onProgress({ stage: 'cancelled' });
        this.stream('ota', '[lynx] ota upgrade cancelled');
      } else if (exitCode !== 0) {
        onProgress({ stage: 'error', message: `CLI exited with code ${exitCode}` });
        this.stream('ota', `[lynx] ota upgrade failed (exit ${exitCode})`);
      } else {
        this.stream('ota', '[lynx] ota upgrade finished');
      }
    } catch (err) {
      onProgress({ stage: 'error', message: err instanceof Error ? err.message : String(err) });
      this.stream('ota', `[lynx] ota upgrade error: ${err}`);
      vscode.window.showErrorMessage(`Lynx: OTA upgrade error — ${err}`);
    } finally {
      this.activeAbort = null;
      this.setBusy(false);
    }
  }

  private async otaScan(msg: { timeout: number; continuous?: boolean; interval?: number; stale?: number; json?: boolean }): Promise<void> {
    if (this.busy) { return; }
    this.setBusy(true);
    const controller = new AbortController();
    this.activeAbort = controller;
    const out: OutputCallback = (line) => {
      // Raw machine-contract JSON (`SCAN_FRAME`/`BLE_DEVICE`) stays out of the
      // console — the device table is the display. The per-frame human summary
      // (`[frame N] X device(s) in range`) still streams so scan activity stays
      // visible even when filters hide every row.
      if (line.includes('SCAN_FRAME ') || line.includes('BLE_DEVICE ')) {
        return;
      }
      this.stream('ota', line);
    };
    // Live frames replace the whole device list as they arrive; the webview
    // re-renders on every `scanDevices` message.
    const onFrame = (devices: BleScanDevice[]) => this.post({ type: 'scanDevices', devices });
    try {
      const { devices } = await runOtaScan(
        this.workspace,
        { timeout: msg.timeout, continuous: msg.continuous, interval: msg.interval, stale: msg.stale, json: msg.json },
        out,
        onFrame,
        controller.signal,
      );
      if (msg.continuous) {
        // Live scan ended via Cancel — the last frame stays on screen so the
        // user can still pick a target; nothing more to post.
        this.stream('ota', '[lynx] scan stopped');
      } else {
        this.post({ type: 'scanDevices', devices });
        this.stream('ota', devices.length
          ? `[lynx] scan found ${devices.length} device(s)`
          : '[lynx] no BLE devices found by scan');
      }
    } catch (err) {
      if (controller.signal.aborted) {
        this.stream('ota', '[lynx] scan stopped');
      } else {
        this.stream('ota', `[lynx] ota scan error: ${err}`);
        vscode.window.showErrorMessage(`Lynx: OTA scan error — ${err}`);
      }
    } finally {
      this.activeAbort = null;
      this.setBusy(false);
    }
  }

  private async handle(message: FlashToolMessage): Promise<void> {
    switch (message.command) {
      case 'setBackend':
        await vscode.workspace.getConfiguration('lynx').update('flash.backend', message.backend, vscode.ConfigurationTarget.Global);
        this.post({ type: 'backend', backend: message.backend });
        return;
      case 'saveMcuMgrSettings': {
        const cfg = vscode.workspace.getConfiguration('lynx.mcumgr');
        const s = message.settings;
        await cfg.update('path', s.path, vscode.ConfigurationTarget.Global);
        await cfg.update('connType', s.connType, vscode.ConfigurationTarget.Global);
        await cfg.update('port', s.port, vscode.ConfigurationTarget.Global);
        await cfg.update('baudRate', s.baudRate, vscode.ConfigurationTarget.Global);
        await cfg.update('peerName', s.peerName, vscode.ConfigurationTarget.Global);
        await cfg.update('timeout', s.timeout, vscode.ConfigurationTarget.Global);
        await cfg.update('mtu', s.mtu, vscode.ConfigurationTarget.Global);
        await cfg.update('imgtoolPath', s.imgtoolPath, vscode.ConfigurationTarget.Global);
        this.post({ type: 'settings', settings: s });
        this.post({ type: 'tools', tools: this.toolsView() });
        return;
      }
      case 'listImages':
        await this.listImages();
        return;
      case 'uploadImage':
        await this.uploadImage();
        return;
      case 'testImage':
        await this.runMcuOp((b, out) => b.imageTest(message.hash, out), 'image test');
        if (!this.busy) { await this.listImages(); }
        return;
      case 'confirmImage':
        await this.runMcuOp((b, out) => b.imageConfirm(message.hash, out), 'image confirm');
        if (!this.busy) { await this.listImages(); }
        return;
      case 'eraseImage':
        await this.runMcuOp((b, out) => b.erase('', 0, 0, undefined, out), 'image erase');
        if (!this.busy) { await this.listImages(); }
        return;
      case 'resetDevice':
        await this.runMcuOp((b, out) => b.reset('', undefined, out), 'device reset');
        return;
      case 'bdtFlash':
        await this.bdtFlash(message.opts);
        return;
      case 'pickFwFile': {
        const uris = await vscode.window.showOpenDialog({
          canSelectFiles: true,
          canSelectMany: false,
          title: 'Select firmware .bin for OTA',
          filters: { 'Firmware image': ['bin'] },
        });
        if (uris && uris.length > 0) { this.post({ type: 'fwFile', path: uris[0].fsPath }); }
        return;
      }
      case 'otaPreview':
        this.post({ type: 'otaPreview', command: otaUpgradePreview(message.config) });
        return;
      case 'otaRun':
        await this.otaRun(message.config);
        return;
      case 'otaScan':
        await this.otaScan(message);
        return;
      case 'otaCancel':
        this.activeAbort?.abort();
        return;
      case 'clearConsole':
        (message.stream === 'ota' ? getOtaChannel() : getFlashChannel()).clear();
        this.post({ type: 'consoleClear', stream: message.stream });
        return;
      case 'refreshTools':
        this.post({ type: 'tools', tools: this.toolsView() });
        return;
      case 'copy':
        await vscode.env.clipboard.writeText(message.text);
        return;
    }
  }

  private render(): void {
    const nonce = crypto.randomBytes(16).toString('base64');
    const state = this.initialState();
    // Embed initial state as escaped JSON text (avoids CSP/HTML pitfalls).
    const stateJson = JSON.stringify(state)
      .replace(/&/g, '\\u0026')
      .replace(/</g, '\\u003c')
      .replace(/>/g, '\\u003e');

    this.panel.webview.html = `<!doctype html>
<html lang="en"><head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none';style-src 'unsafe-inline';script-src 'nonce-${nonce}';">
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>
  *{box-sizing:border-box}html,body{height:100%}body{margin:0;background:var(--vscode-editor-background,#1e1e1e);color:var(--vscode-editor-foreground,#d4d4d4);font-family:var(--vscode-font-family);font-size:12px}
  button{font:inherit}input,select{font:inherit;background:var(--vscode-input-background,#252526);color:var(--vscode-input-foreground);border:1px solid var(--vscode-input-border,#3c3c3c);border-radius:3px;padding:4px 7px;min-width:0}
  input[type=checkbox]{width:auto}
  .topbar{height:45px;display:flex;align-items:stretch;border-bottom:1px solid var(--vscode-panel-border,#3c3c3c);background:var(--vscode-titleBar-activeBackground,#252526)}
  .tabs{display:flex;height:100%}.tab{position:relative;min-width:110px;padding:0 18px;border:0;background:transparent;color:var(--vscode-descriptionForeground,#969696);cursor:pointer}.tab:hover{color:var(--vscode-editor-foreground)}.tab.active{color:#fff;background:#1e1e1e;font-weight:600}.tab.active:after{content:"";position:absolute;left:0;right:0;bottom:0;height:2px;background:#1685d1}.ws-name{margin-left:auto;padding:0 18px;display:flex;align-items:center;color:var(--vscode-descriptionForeground);font-size:10px}
  .page{display:none;max-width:1120px;margin:0 auto;padding:22px 26px 40px}.page.active{display:block}
  .section-head{display:flex;align-items:center;gap:10px;margin:0 0 16px}.section-head h2{margin:0;color:#fff;font-size:16px}.section-head h2 span{color:#19cfea;margin-right:8px}.section-head .spacer{margin-left:auto}
  .card{border:1px solid #3d3d3d;border-radius:6px;background:#242424;padding:14px 16px;margin-bottom:16px}
  .card h3{margin:0 0 10px;color:#ddd;font-size:12px;letter-spacing:.05em;font-weight:700}
  .card h3 small{color:#8995a6;font-weight:400;margin-left:8px}
  .seg{display:inline-flex;border:1px solid #3d3d3d;border-radius:4px;overflow:hidden;margin-right:8px}
  .seg button{border:0;background:#2b2b2b;color:#cfcfcf;padding:6px 14px;cursor:pointer;font-weight:600}.seg button:hover{background:#353535}.seg button.active{background:#087cc2;color:#fff}
  .row{display:flex;flex-wrap:wrap;gap:8px 14px;align-items:center;margin-bottom:8px}
  .field{display:flex;flex-direction:column;gap:3px}.field label{color:#8995a6;font-size:10px;letter-spacing:.04em;text-transform:uppercase}.field input,.field select{width:190px}
  .field.wide input{width:340px}.field.fill input{width:100%}.fill{flex:1}
  .btn{border:1px solid #444;background:#2d2d2d;color:#eee;border-radius:3px;padding:6px 13px;cursor:pointer;font-weight:600}.btn:hover{background:#383838}
  .btn.primary{border:1px solid #168bd4;background:#087cc2;color:#fff}.btn.primary:hover{background:#1594df}
  .btn.danger{border:1px solid #a84040;background:#8a2f2f;color:#fff}.btn.danger:hover{background:#a54040}
  .btn:disabled{opacity:.45;cursor:default}
  .tools-row{display:flex;flex-wrap:wrap;gap:8px;align-items:center}.tool-chip{display:inline-flex;align-items:center;gap:7px;padding:4px 10px;border-radius:3px;border:1px solid #3d3d3d;background:#2a2a2a;color:#ccc;font-size:11px;cursor:help}.tool-chip code{color:#9aa5b5;font-size:10px}.tool-chip.good{border-color:#1d6a4c}.tool-chip.muted{border-color:#3d3d3d;color:#9aa5b5}
  .console{height:230px;overflow:auto;border:1px solid #2f2f2f;border-radius:4px;background:#1a1a1a;padding:8px 10px;font-family:var(--vscode-editor-font-family);font-size:11px;line-height:1.5;white-space:pre-wrap;word-break:break-all}
  .console div .dim{color:#666}.console div.ok{color:#20e5ae}.console div.err{color:#ff6b6b}
  .slot-table{display:flex;flex-direction:column;gap:6px}
  .slot-row{display:grid;grid-template-columns:76px 1.1fr 1.4fr 1fr auto;gap:10px;align-items:center;padding:8px 10px;border:1px solid #363636;border-radius:4px;background:#202020}
  .slot-row .slot-idx{color:#19cfea;font-family:var(--vscode-editor-font-family);font-weight:700}
  .slot-row .slot-ver{color:#fff}.slot-row .slot-hash{color:#9aa5b5;font-size:10px;overflow:hidden;text-overflow:ellipsis}
  .slot-row .slot-flags{color:#b8860b;font-size:10px;text-transform:uppercase}.slot-row .slot-flags:empty{color:#666}
  .slot-row .dim{color:#666;font-size:10px}
  .mini{border:1px solid #4a6d8a;background:#1d3346;color:#cfe3ff;border-radius:3px;padding:3px 9px;cursor:pointer;font-size:11px}.mini:hover{background:#28465e}.mini.warn{border-color:#8a6d1a;background:#3a2f0d;color:#ffd97a}.mini.sel{border-color:#1d6a4c;background:#0d3b2b;color:#7ef2c2;font-weight:700}
  .ota-rssi-scale{display:flex;justify-content:space-between;width:180px;font-size:9px;color:#6b7686;font-style:normal}.ota-rssi-scale em{font-style:normal}
  .hint{color:#8995a6;font-size:11px;line-height:1.6}
  .cmd-box{border:1px solid #2f2f2f;border-radius:4px;background:#161616;color:#7ee3a8;font-family:var(--vscode-editor-font-family);font-size:11px;padding:8px 10px;word-break:break-all;user-select:all;margin:8px 0}
  .busy-dot{display:inline-block;width:8px;height:8px;border-radius:50%;background:#b78116;margin-right:6px;vertical-align:middle}
  .ok-dot{display:inline-block;width:8px;height:8px;border-radius:50%;background:#16825f;margin-right:6px;vertical-align:middle}
  .err-dot{display:inline-block;width:8px;height:8px;border-radius:50%;background:#a84040;margin-right:6px;vertical-align:middle}
  .toolbar{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
  .ota-filters{background:#1f1f1f;border:1px solid #333;border-radius:4px;padding:10px 12px;margin-bottom:10px}
  .ota-brands{display:flex;flex-wrap:wrap;gap:6px;align-items:center;flex:1}
  .ota-pill{border:1px solid #3c3c3c;background:#2a2a2a;color:#ccc;border-radius:3px;padding:3px 8px;font-size:10px;cursor:pointer;display:inline-flex;align-items:center;gap:5px}
  .ota-pill:hover{background:#353535}
  .ota-pill-hidden{border-color:#8a3a3a;background:#3a1f1f;color:#e07a7a}
  .ota-pill-ex{color:#e07a7a;font-style:normal;font-size:9px}
  .ota-pill-sh{color:#2fd07a;font-style:normal;font-size:9px}
  .ota-table-wrap{border:1px solid #333;border-radius:4px;overflow-y:auto;max-height:360px;background:#1a1a1a}
  .ota-table-head{position:sticky;top:0;z-index:1;display:grid;grid-template-columns:1.4fr 1fr 90px 80px;gap:10px;padding:7px 12px;background:#252525;color:#858585;font-size:10px;font-family:var(--vscode-editor-font-family);font-weight:700}
  .ota-row{border-top:1px solid #2a2a2b}.ota-row-sel{background:rgba(29,106,76,.16);border-left:2px solid #2fd07a}
  .ota-row-main{display:grid;grid-template-columns:1.4fr 1fr 90px 80px;gap:10px;padding:8px 12px;align-items:center;cursor:pointer;font-size:11px}
  .ota-row-main:hover{background:#202021}
  .ota-col-name{display:flex;align-items:center;gap:6px;min-width:0}
  .ota-col-name b{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-family:var(--vscode-editor-font-family);color:#fff}
  .ota-chev{color:#19cfea;font-size:9px;flex-shrink:0}
  .ota-brand{font-style:normal;font-size:9px;padding:1px 5px;border-radius:2px;background:#2d2d2d;color:#858585;flex-shrink:0}
  .ota-col-mac{color:#a0a0a0;font-family:var(--vscode-editor-font-family)}
  .ota-col-rssi{text-align:right;font-family:var(--vscode-editor-font-family);font-weight:600}
  .ota-rssi-good{color:#2fd07a}.ota-rssi-mid{color:#f0ad2c}.ota-rssi-bad{color:#e05a5a}
  .ota-col-act{text-align:center}
  .ota-row-detail{background:#121212;border-top:1px solid #2a2a2b;padding:12px;display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:10px;font-family:var(--vscode-editor-font-family);font-size:11px}
  .ota-detail-field span{display:block;color:#858585;font-size:9px;text-transform:uppercase;letter-spacing:.04em}
  .ota-detail-field div{color:#ccc;margin-top:2px;word-break:break-all}
  .ota-detail-full{grid-column:1/-1}
  .ota-summary{color:#858585;font-size:10px;margin-bottom:6px;display:flex;align-items:center;justify-content:space-between;gap:8px}
  .ota-filter-hint{color:#f0ad2c;font-size:10px}
  .ota-empty{text-align:center;color:#858585;font-size:11px;padding:22px 12px}
  .ota-empty .ota-empty-glyph{font-size:22px;opacity:.35;display:block;margin-bottom:6px}
  .ota-progress{margin-top:6px}
  .ota-progress-track{height:8px;background:#1a1a1a;border:1px solid #2f2f2f;border-radius:4px;overflow:hidden;margin:8px 0}
  .ota-progress-bar{height:100%;background:linear-gradient(90deg,#19cfea,#20e5ae);width:0%;transition:width .15s}
  .ota-progress-status{font-size:11px;color:#c9d1d9}
  .ota-progress-meta{font-size:10px;color:#8995a6;margin-top:2px}
  .ota-progress.ok .ota-progress-status{color:#20e5ae}
  .ota-progress.err .ota-progress-status{color:#ff6b6b}
  @media(max-width:760px){.slot-row{grid-template-columns:64px 1fr 1fr;}.slot-row .slot-hash,.slot-row .slot-flags{display:none}.field input,.field select{width:100%}.field{flex:1 1 45%}.ota-table-head,.ota-row-main{grid-template-columns:1fr 70px 60px}.ota-col-mac{display:none}}
</style></head><body>
<header class="topbar">
  <nav class="tabs">
    <button class="tab active" data-tab="flash">▰ Flash</button>
    <button class="tab" data-tab="ota">⇪ OTA</button>
  </nav>
  <div class="ws-name" id="workspaceName">Lynx Workspace</div>
</header>

<main id="flash" class="page active">
  <div class="section-head"><h2><span>▰</span>Device Flash</h2><span class="spacer"></span><span id="busyLabel" style="color:#b78116;font-weight:600"></span></div>

  <div class="card">
    <h3>Backend<small>route tree commands + this tool through the selected backend</small></h3>
    <div class="row">
      <span class="seg" id="backendSeg">
        <button data-backend="bdt">BDT (Telink)</button>
        <button data-backend="mcumgr">MCUmgr (SMP)</button>
      </span>
      <button class="btn" data-op="refreshToolsBtn" id="refreshToolsBtn">↻ Check host tools</button>
    </div>
    <div class="tools-row" id="toolsRow"></div>
  </div>

  <div id="mcuMgrSection" style="display:none">
    <div class="card">
      <h3>MCUmgr Connection</h3>
      <div class="row">
        <span class="field"><label>Executable</label><input id="smpPath" placeholder="mcumgr (PATH)"></span>
        <span class="field"><label>Conn type</label><select id="smpConnType"><option value="serial">serial</option><option value="ble">ble</option></select></span>
      </div>
      <div id="smpSerialGroup">
        <div class="row">
          <span class="field"><label>Serial port</label><input id="smpPort" placeholder="COM7"></span>
          <span class="field"><label>Baud rate</label><input id="smpBaud" type="number" min="1"></span>
        </div>
      </div>
      <div id="smpBleGroup" style="display:none">
        <div class="row"><span class="field wide"><label>BLE peer name</label><input id="smpPeer" placeholder="e.g. lynx-ota-1"></span></div>
      </div>
      <div class="row">
        <span class="field"><label>Timeout (s)</label><input id="smpTimeout" type="number" min="0"></span>
        <span class="field"><label>MTU (0=auto)</label><input id="smpMtu" type="number" min="0"></span>
        <span class="field wide"><label>imgtool path</label><input id="smpImgtool" placeholder="imgtool (PATH)"></span>
        <button class="btn" id="smpSave">Save SMP settings</button>
      </div>
    </div>

    <div class="card">
      <h3>Images <small>MCUboot dual-slot; slot-based, address is N/A</small></h3>
      <div class="toolbar" style="margin-bottom:10px">
        <button class="btn primary" data-op="listImagesBtn" id="listImagesBtn">▤ Image list</button>
        <button class="btn primary" data-op="uploadImageBtn" id="uploadImageBtn">⬆ Upload image</button>
        <button class="btn danger" data-op="eraseImageBtn" id="eraseImageBtn">▦ Erase image</button>
        <button class="btn" data-op="resetDeviceBtn" id="resetDeviceBtn">⟲ Reset device</button>
      </div>
      <div class="slot-table" id="slotTable"><div class="hint">Run Image list to see the current slots.</div></div>
    </div>
  </div>

  <div id="bdtSection">
    <div class="card">
      <h3>BDT (Telink raw flash)</h3>
      <div class="row">
        <span class="field"><label>Project</label><select id="bdtProject"></select></span>
        <span class="field wide"><label>Image</label><select id="bdtImage"></select></span>
        <span class="field"><label>Address</label><input id="bdtAddress" value="0x00000000"></span>
        <span class="field"><label>Device id</label><input id="bdtDeviceId" placeholder="default"></span>
        <span class="field"><label>Reset after</label><input id="bdtReset" type="checkbox" checked></span>
        <button class="btn primary" data-op="bdtFlashBtn" id="bdtFlashBtn">⚡ Flash</button>
      </div>
      <div class="hint">Configured project images are listed here; the default artifact is &lt;target&gt;.bin in the build dir.</div>
    </div>
  </div>

  <div class="card">
    <h3>Console</h3>
    <div class="console" id="flashConsole"></div>
    <div style="margin-top:8px"><button class="btn" id="clearFlashBtn">Clear</button></div>
  </div>
</main>

<main id="ota" class="page">
  <div class="section-head"><h2><span>⇪</span>Lynx OTA Manager</h2><span class="spacer"></span><span style="color:#8995a6;font-size:10px">drives the tested <code>lynx ota upgrade</code> Python CLI</span></div>

  <div class="card">
    <h3>Connection</h3>
    <div class="row">
      <span class="seg" id="otaModeSeg">
        <button data-ota-mode="uart" class="active">UART</button>
        <button data-ota-mode="ble">BLE</button>
      </span>
    </div>
    <div id="otaUartGroup">
      <div class="row">
        <span class="field"><label>Port</label><input id="otaUartPort" placeholder="COM7"></span>
        <span class="field"><label>Baud rate</label><input id="otaBaudrate" type="number" min="1" value="115200"></span>
      </div>
    </div>
    <div id="otaBleGroup" style="display:none">
      <div class="ota-filters">
        <div class="row">
          <span class="field"><label>Name filter</label><input id="otaNameFilter" placeholder="e.g. LYNX"></span>
          <span class="field"><label>Address filter</label><input id="otaAddrFilter" placeholder="e.g. C4:4E:AC"></span>
          <span class="field"><label>Adv data filter</label><input id="otaAdvDataFilter" placeholder="020106 or Lynx Tech"></span>
          <span class="field"><label>Adv type</label><select id="otaAdvTypeFilter"><option value="ALL">All types</option><option value="ADV_IND">ADV_IND</option><option value="ADV_DIRECT_IND">ADV_DIRECT_IND</option><option value="ADV_NONCONN_IND">ADV_NONCONN_IND</option><option value="ADV_SCAN_IND">ADV_SCAN_IND</option></select></span>
          <button class="btn primary" id="otaScanBtn">⌕ Scan BLE</button>
        </div>
        <div class="row">
          <span class="field"><label>Min RSSI <b id="otaRssiVal" style="color:#19cfea">-90 dBm</b></label><input id="otaMinRssi" type="range" min="0" max="100" value="90" style="width:180px"><span class="ota-rssi-scale"><em>0 dBm</em><em>-100 dBm</em></span></span>
          <span class="ota-brands" id="otaBrandPills"></span>
        </div>
      </div>
      <div class="ota-summary" id="otaScanSummary">
        <span id="otaScanSummaryText">No scan yet - run Scan BLE to list nearby devices.</span>
        <span class="ota-filter-hint" id="otaFilterHint" style="display:none">No devices match current filters. Clear filters or adjust RSSI threshold.</span>
      </div>
      <div class="ota-table-wrap">
        <div class="ota-table-head">
          <span>NAME / IDENTIFIER</span>
          <span>MAC ADDRESS</span>
          <span style="text-align:right">RSSI</span>
          <span style="text-align:center">TARGET</span>
        </div>
        <div id="otaDeviceList"><div class="hint" style="padding:12px">Scan BLE to list nearby devices; no filters = all devices.</div></div>
      </div>
      <div class="row" style="margin-top:10px">
        <span class="field"><label>Target address</label><input id="otaBleAddress" placeholder="00:11:22:33:44:55"></span>
        <span class="field"><label>Target name</label><input id="otaBleName" placeholder="lynx-ota-1"></span>
        <span class="hint" style="flex:1">Click <b>Target</b> on a device row to fill both, or type them directly.</span>
      </div>
    </div>
  </div>

  <div class="card">
    <h3>Firmware</h3>
    <div class="row">
      <span class="field fill"><label>Firmware .bin</label><input id="otaFwPath" placeholder="path to signed firmware .bin"></span>
      <button class="btn" id="pickFwBtn">… Browse</button>
      <span class="field"><label>Type</label><select id="otaType"><option value="module">module</option><option value="mcu-control">mcu-control</option><option value="mcu-driver">mcu-driver</option></select></span>
      <span class="field"><label>Node ids</label><input id="otaNodeIds" placeholder="0x0001,0x0002"></span>
      <span class="field"><label>Version</label><input id="otaVersion" placeholder="optional"></span>
      <span class="field"><label>Timeout (s)</label><input id="otaTimeout" type="number" min="1" value="15"></span>
    </div>
  </div>

  <div class="card">
    <h3>Command</h3>
    <div class="cmd-box" id="otaCommand">lynx ota upgrade --no-progress ...</div>
    <div class="toolbar">
      <button class="btn" id="otaPreviewBtn">↻ Generate command</button>
      <button class="btn" id="copyBtn">▣ Copy</button>
      <button class="btn primary" data-op="otaRunBtn" id="otaRunBtn">▶ Execute</button>
      <button class="btn danger" id="otaCancelBtn">■ Cancel</button>
    </div>
    <div class="hint" style="margin-top:8px">Output streams to the Lynx OTA output view (View → Output) - no terminal window is opened. Upgrade progress is shown below.</div>
  </div>

  <div class="card">
    <h3>Upgrade progress</h3>
    <div class="ota-progress" id="otaProgress">
      <div class="ota-progress-status" id="otaProgressStatus">Idle - run Execute to start an upgrade.</div>
      <div class="ota-progress-track"><div class="ota-progress-bar" id="otaProgressBar" style="width:0%"></div></div>
      <div class="ota-progress-meta" id="otaProgressMeta"></div>
    </div>
  </div>
</main>

<div id="initial-state" style="display:none">${stateJson}</div>
<script nonce="${nonce}">
(function(){
  var vscode = acquireVsCodeApi();
  function esc(s){ return String(s==null?'':s).replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];}); }
  var state = JSON.parse(document.getElementById('initial-state').textContent);

  /* ---- tabs ---- */
  function showTab(tab){
    document.querySelectorAll('.tab').forEach(function(el){ el.classList.toggle('active', el.dataset.tab===tab); });
    document.querySelectorAll('.page').forEach(function(el){ el.classList.toggle('active', el.id===tab); });
  }
  document.querySelectorAll('[data-tab]').forEach(function(el){ el.addEventListener('click', function(){ showTab(el.dataset.tab); }); });
  showTab(state.initialTab || 'flash');

  /* ---- backend selector ---- */
  function setBackendUI(backend){
    document.getElementById('mcuMgrSection').style.display = backend==='mcumgr' ? '' : 'none';
    document.getElementById('bdtSection').style.display = backend==='bdt' ? '' : 'none';
    document.querySelectorAll('[data-backend]').forEach(function(el){ el.classList.toggle('active', el.dataset.backend===backend); });
  }
  document.querySelectorAll('[data-backend]').forEach(function(el){
    el.addEventListener('click', function(){ vscode.postMessage({ command:'setBackend', backend: el.dataset.backend }); });
  });

  /* ---- host tools ---- */
  /* mcumgr / imgtool are *optional* host tools: no warning when missing. The
     tool-chip only shows status; a missing tool errors when an op is invoked. */
  function renderTools(tools){
    var row = document.getElementById('toolsRow');
    row.innerHTML = tools.map(function(t){
      if(t.found){
        return '<span class="tool-chip good" title="'+esc(t.hint)+'"><b>'+esc(t.label)+'</b> ✓ <code>'+esc(t.path)+'</code></span>';
      }
      return '<span class="tool-chip muted" title="'+esc(t.hint)+'"><b>'+esc(t.label)+'</b> auto (PATH)</span>';
    }).join('');
  }

  /* ---- SMP settings ---- */
  function applyConnTypeVisibility(connType){
    document.getElementById('smpSerialGroup').style.display = connType==='serial' ? '' : 'none';
    document.getElementById('smpBleGroup').style.display = connType==='ble' ? '' : 'none';
  }
  function fillSettings(s){
    document.getElementById('smpPath').value = s.path;
    document.getElementById('smpConnType').value = s.connType;
    document.getElementById('smpPort').value = s.port;
    document.getElementById('smpBaud').value = s.baudRate;
    document.getElementById('smpPeer').value = s.peerName;
    document.getElementById('smpTimeout').value = s.timeout;
    document.getElementById('smpMtu').value = s.mtu;
    document.getElementById('smpImgtool').value = s.imgtoolPath;
    applyConnTypeVisibility(s.connType);
  }
  document.getElementById('smpConnType').addEventListener('change', function(e){ applyConnTypeVisibility(e.target.value); });
  document.getElementById('smpSave').addEventListener('click', function(){
    var n = function(id,def){ var v = document.getElementById(id).value.trim(); return v==='' ? def : parseFloat(v); };
    vscode.postMessage({ command:'saveMcuMgrSettings', settings:{
      path: document.getElementById('smpPath').value.trim(),
      connType: document.getElementById('smpConnType').value,
      port: document.getElementById('smpPort').value.trim(),
      baudRate: n('smpBaud',115200),
      peerName: document.getElementById('smpPeer').value.trim(),
      timeout: n('smpTimeout',30),
      mtu: n('smpMtu',0),
      imgtoolPath: document.getElementById('smpImgtool').value.trim()
    }});
  });

  /* ---- slot table ---- */
  function renderSlots(slots){
    var host = document.getElementById('slotTable');
    if(!slots || slots.length===0){
      host.innerHTML = '<div class="hint">No image slots reported. Run Image list or upload a firmware.</div>';
      return;
    }
    host.innerHTML = slots.map(function(s){
      var f = [];
      if(s.flags.active)f.push('active'); if(s.flags.confirmed)f.push('confirmed');
      if(s.flags.pending)f.push('pending'); if(s.flags.permanent)f.push('permanent');
      var hash = s.hash ? s.hash.slice(0,12) : '—';
      var actions;
      if(s.slot===1 || !s.flags.active){
        actions = '<button class="mini" data-act="test" data-hash="'+esc(s.hash)+'">Test</button> '+
                  '<button class="mini warn" data-act="confirm" data-hash="'+esc(s.hash)+'">Confirm</button>';
      } else {
        actions = '<span class="dim">running</span>';
      }
      return '<div class="slot-row">'+
        '<div class="slot-idx">slot '+s.slot+'</div>'+
        '<div class="slot-ver">'+esc(s.version)+'</div>'+
        '<code class="slot-hash" title="'+esc(s.hash)+'">'+esc(hash)+'</code>'+
        '<div class="slot-flags">'+esc(f.join(', '))+'</div>'+
        '<div class="slot-actions">'+actions+'</div></div>';
    }).join('');
    host.querySelectorAll('[data-act]').forEach(function(el){
      el.addEventListener('click', function(){
        vscode.postMessage({ command: el.dataset.act==='test' ? 'testImage' : 'confirmImage', hash: el.dataset.hash });
      });
    });
  }

  /* ---- console (flash page only; the OTA tool has no in-webview console) ---- */
  function appendConsole(stream,line){
    var el = document.getElementById(stream==='ota' ? 'otaConsole' : 'flashConsole');
    if(!el){ return; }
    var div = document.createElement('div');
    if(line.indexOf('error')>=0 || line.indexOf('failed')>=0){ div.className='err'; }
    div.textContent = line;
    el.appendChild(div);
    while(el.childNodes.length > 400){ el.removeChild(el.firstChild); }
    el.scrollTop = el.scrollHeight;
  }
  function clearConsole(stream){
    var el = document.getElementById(stream==='ota' ? 'otaConsole' : 'flashConsole');
    if(!el){ return; }
    el.innerHTML = '';
  }

  /* ---- busy state ---- */
  function setBusy(b){
    document.querySelectorAll('[data-op]').forEach(function(el){ el.disabled = b; });
    document.getElementById('busyLabel').textContent = b ? '⏳ running…' : '';
    // A live scan ends when the host clears busy (Cancel); flip the Scan
    // button back to its idle state so it can start a new scan.
    if(!b && otaScanning){
      otaScanning = false;
      var sb = document.getElementById('otaScanBtn');
      if(sb){ sb.textContent = '⌕ Scan BLE'; }
    }
  }

  /* ---- OTA ---- */
  function renderOtaProgress(p){
    var card = document.getElementById('otaProgress');
    if(!card){ return; }
    var status = document.getElementById('otaProgressStatus');
    var bar = document.getElementById('otaProgressBar');
    var meta = document.getElementById('otaProgressMeta');
    card.className = 'ota-progress';
    var pct = p.percent || 0;
    var hex = function(n){ return '0x' + (n||0).toString(16).toUpperCase().padStart(4,'0'); };
    switch(p.stage){
      case 'start':
        status.textContent = 'Starting upgrade - ' + (p.nodes||[]).length + ' node(s), ' +
          (p.total_bytes||0) + ' bytes';
        break;
      case 'ready':
        status.textContent = 'Device ready - transferring firmware to node ' + hex(p.node);
        break;
      case 'transfer':
        status.textContent = 'Sending ' + p.sent + '/' + p.total + ' chunks (' + p.percent + '%)';
        bar.style.width = Math.min(100, pct) + '%';
        meta.textContent = (p.sent_bytes||0) + ' / ' + (p.total_bytes||0) + ' bytes  ·  node ' + hex(p.node);
        break;
      case 'end':
        status.textContent = 'Finalizing upgrade (END)...';
        bar.style.width = '100%';
        break;
      case 'complete':
        status.textContent = '✓ Upgrade complete';
        card.className = 'ota-progress ok';
        bar.style.width = '100%';
        break;
      case 'error':
        status.textContent = '✗ Upgrade failed: ' + (p.message || 'unknown error');
        card.className = 'ota-progress err';
        break;
      case 'cancelled':
        status.textContent = '■ Upgrade cancelled';
        card.className = 'ota-progress err';
        break;
      default:
        status.textContent = p.stage + '...';
    }
  }
  var currentOtaMode = 'uart';
  var otaScanning = false;
  var scannedDevices = [];
  var expandedIds = {};
  // No brand exclusions by default: "no filters = all devices". The scan shows
  // every discovered device and the user can hide phone/laptop noise via the
  // brand pills. (The AI-studio reference defaulted to hiding Apple/Microsoft/
  // Samsung, which empties the table in a typical office environment.)
  var excludedBrands = [];
  var BRAND_CATEGORIES = ['Apple', 'Microsoft', 'Samsung', 'Google', 'Bluetooth Mesh', 'Beacons', 'Other'];
  document.querySelectorAll('[data-ota-mode]').forEach(function(el){
    el.addEventListener('click', function(){
      currentOtaMode = el.dataset.otaMode;
      document.querySelectorAll('[data-ota-mode]').forEach(function(x){ x.classList.toggle('active', x===el); });
      document.getElementById('otaUartGroup').style.display = currentOtaMode==='uart' ? '' : 'none';
      document.getElementById('otaBleGroup').style.display = currentOtaMode==='ble' ? '' : 'none';
    });
  });
  function readOtaConfig(){
    var n = function(id,def){ var v=document.getElementById(id).value.trim(); return v==='' ? def : parseFloat(v); };
    var cfg = {
      connectionMode: currentOtaMode,
      uartPort: document.getElementById('otaUartPort').value.trim(),
      baudrate: n('otaBaudrate',115200),
      bleAddress: document.getElementById('otaBleAddress').value.trim(),
      bleName: document.getElementById('otaBleName').value.trim(),
      fwPath: document.getElementById('otaFwPath').value.trim(),
      type: document.getElementById('otaType').value,
      nodeIds: document.getElementById('otaNodeIds').value.trim(),
      version: document.getElementById('otaVersion').value.trim(),
      timeout: n('otaTimeout',15)
    };
    return cfg;
  }
  function otaFilterState(){
    return {
      name: document.getElementById('otaNameFilter').value.trim(),
      addr: document.getElementById('otaAddrFilter').value.trim(),
      advData: document.getElementById('otaAdvDataFilter').value.trim(),
      advType: document.getElementById('otaAdvTypeFilter').value,
      // Slider is a 0..100 strictness knob: 0 => 0 dBm (strongest, left),
      // 100 => -100 dBm (weakest, right). Negate to get the real threshold.
      minRssi: -parseInt(document.getElementById('otaMinRssi').value, 10)
    };
  }
  /* Port of the AI-studio reference filter pipeline (exclude brand -> rssi ->
     name -> address -> adv-data -> adv-type), as vanilla JS. */
  function filteredDevices(){
    var f = otaFilterState();
    var out = [];
    var pinned = [];
    for(var i=0;i<scannedDevices.length;i++){
      var dev = scannedDevices[i];
      // The selected OTA target is pinned: exempt from every filter and always
      // shown first, so a live scan or a filter tweak can never hide it.
      if(isSelectedTarget(dev)){ pinned.push(dev); continue; }
      if(excludedBrands.indexOf(dev.brandCategory) >= 0){ continue; }
      if(dev.rssi < f.minRssi){ continue; }
      if(f.name){ if((dev.name||'').toLowerCase().indexOf(f.name.toLowerCase()) < 0){ continue; } }
      if(f.addr){ if(dev.address.toLowerCase().indexOf(f.addr.toLowerCase()) < 0){ continue; } }
      if(f.advData){
        var q = f.advData.toLowerCase();
        if((dev.advDataHex||'').toLowerCase().indexOf(q) < 0 &&
           (dev.manufacturerData||'').toLowerCase().indexOf(q) < 0){ continue; }
      }
      if(f.advType !== 'ALL'){ if((dev.advType||'').toUpperCase().indexOf(f.advType.toUpperCase()) < 0){ continue; } }
      out.push(dev);
    }
    return pinned.concat(out);
  }
  function rowFor(el){
    while(el && el.parentNode){ if(el.getAttribute && el.getAttribute('data-addr')!=null){ return el; } el = el.parentNode; }
    return null;
  }
  function selectOtaTarget(addr){
    var dev = null;
    for(var i=0;i<scannedDevices.length;i++){ if(scannedDevices[i].address===addr){ dev = scannedDevices[i]; break; } }
    if(!dev){ return; }
    document.getElementById('otaBleAddress').value = dev.address;
    document.getElementById('otaBleName').value = dev.name || '';
    updateOtaSummary();
  }
  function isSelectedTarget(d){
    if(!d){ return false; }
    var addr = document.getElementById('otaBleAddress').value;
    var name = document.getElementById('otaBleName').value;
    return d.address === addr || (name && d.name === name);
  }
  function resetBleFilters(){
    document.getElementById('otaNameFilter').value = '';
    document.getElementById('otaAddrFilter').value = '';
    document.getElementById('otaAdvDataFilter').value = '';
    document.getElementById('otaAdvTypeFilter').value = 'ALL';
    document.getElementById('otaMinRssi').value = '100';
    document.getElementById('otaRssiVal').textContent = '-100 dBm';
    excludedBrands = [];
    renderBrandPills();
    updateOtaSummary();
  }
  function renderScanTable(devices){
    var host = document.getElementById('otaDeviceList');
    if(!devices || devices.length===0){
      // AI-studio empty state: muted glyph + message + a reset action when
      // filters (not the scan) are what emptied the list.
      var filteredOut = scannedDevices.length > 0;
      host.innerHTML = '<div class="ota-empty">' +
        '<span class="ota-empty-glyph">◎</span>' +
        '<p>' + (filteredOut
          ? 'No BLE devices found matching your specified filters.'
          : 'Scan BLE to list nearby devices; no filters = all devices.') + '</p>' +
        (filteredOut
          ? '<button class="btn" id="otaResetFiltersBtn" style="margin-top:6px">Reset All BLE Filters</button>'
          : '') +
        '</div>';
      var rb = document.getElementById('otaResetFiltersBtn');
      if(rb){ rb.addEventListener('click', resetBleFilters); }
      return;
    }
    var html = '';
    for(var i=0;i<devices.length;i++){
      var d = devices[i];
      var isExp = expandedIds[d.address] === true;
      var isSel = isSelectedTarget(d);
      var name = d.name || '<Unnamed Device>';
      var rssiCls = d.rssi > -60 ? 'ota-rssi-good' : (d.rssi > -75 ? 'ota-rssi-mid' : 'ota-rssi-bad');
      html += '<div class="ota-row'+(isSel?' ota-row-sel':'')+'" data-addr="'+esc(d.address)+'">';
      html += '  <div class="ota-row-main" data-toggle="1">';
      html += '    <span class="ota-col-name"><span class="ota-chev">'+(isExp?'▼':'▶')+'</span><b>'+(isSel?'📌 ':'')+esc(name)+'</b><em class="ota-brand">'+esc(d.brandCategory)+'</em></span>';
      html += '    <span class="ota-col-mac">'+esc(d.address)+'</span>';
      html += '    <span class="ota-col-rssi '+rssiCls+'">'+esc(d.rssi)+' dBm</span>';
      html += '    <span class="ota-col-act"><button class="mini'+(isSel?' sel':'')+'" data-target="1">'+(isSel?'✓ Selected':'Target')+'</button></span>';
      html += '  </div>';
      if(isExp){
        html += '  <div class="ota-row-detail">';
        html += '    <div class="ota-detail-field"><span>Device Type</span><div style="color:#19cfea">'+esc(d.deviceType)+'</div></div>';
        html += '    <div class="ota-detail-field"><span>Advertising Type</span><div style="color:#f0ad2c">'+esc(d.advType)+'</div></div>';
        html += '    <div class="ota-detail-field"><span>Adv Flags</span><div style="color:#2fd07a">'+esc(d.flags)+'</div></div>';
        html += '    <div class="ota-detail-field"><span>TX Power</span><div>'+esc(d.txPower||'N/A')+'</div></div>';
        html += '    <div class="ota-detail-field"><span>Appearance</span><div>'+esc(d.appearance||'Generic (0x0000)')+'</div></div>';
        html += '    <div class="ota-detail-field"><span>Service UUIDs</span><div style="color:#9ad0ff">'+(d.serviceUuids && d.serviceUuids.length ? esc(d.serviceUuids.join(', ')) : 'None advertised')+'</div></div>';
        html += '    <div class="ota-detail-field ota-detail-full"><span>Manufacturer Data Payload</span><div style="color:#f5c26b;background:#080808;border:1px solid #202020;border-radius:3px;padding:4px 6px">'+esc(d.manufacturerData||'(none)')+'</div></div>';
        html += '    <div class="ota-detail-field ota-detail-full"><span>Raw Hex Adv Data</span><div style="color:#a0a0a0;background:#080808;border:1px solid #202020;border-radius:3px;padding:4px 6px">'+esc(d.advDataHex||'(none)')+'</div></div>';
        html += '    <div class="ota-detail-field ota-detail-full" style="display:flex;justify-content:flex-end"><button class="btn primary" data-target="1">Use '+esc(d.name||'(unnamed)')+' ('+esc(d.address)+') for OTA Target</button></div>';
        html += '  </div>';
      }
      html += '</div>';
    }
    host.innerHTML = html;
    host.querySelectorAll('[data-toggle]').forEach(function(el){
      el.addEventListener('click', function(){
        var row = rowFor(el);
        if(!row){ return; }
        var addr = row.getAttribute('data-addr');
        expandedIds[addr] = !(expandedIds[addr] === true);
        updateOtaSummary();
      });
    });
    host.querySelectorAll('[data-target]').forEach(function(el){
      el.addEventListener('click', function(e){
        // Selecting a target must not also toggle the row's expand/collapse.
        e.stopPropagation();
        var row = rowFor(el);
        if(!row){ return; }
        selectOtaTarget(row.getAttribute('data-addr'));
      });
    });
  }
  function updateOtaSummary(){
    var list = filteredDevices();
    var total = scannedDevices.length;
    var txt = document.getElementById('otaScanSummaryText');
    var hint = document.getElementById('otaFilterHint');
    if(total){
      // AI-studio summary line: the filtered count is emphasized in white.
      txt.innerHTML = 'Displaying <strong style="color:#fff">' + list.length +
        '</strong> of ' + total + ' discovered BLE devices';
      hint.style.display = list.length === 0 ? '' : 'none';
    } else if(otaScanning){
      txt.innerHTML = 'Scanning… 0 devices in range';
      hint.style.display = 'none';
    } else {
      txt.innerHTML = 'No scan yet - run Scan BLE to list nearby devices.';
      hint.style.display = 'none';
    }
    renderScanTable(list);
  }
  function renderBrandPills(){
    var host = document.getElementById('otaBrandPills');
    var html = '';
    for(var i=0;i<BRAND_CATEGORIES.length;i++){
      var b = BRAND_CATEGORIES[i];
      var isEx = excludedBrands.indexOf(b) >= 0;
      html += '<button class="ota-pill'+(isEx?' ota-pill-hidden':'')+'" data-brand="'+esc(b)+'">'+esc(b)+' '+
        (isEx ? '<em class="ota-pill-ex">[Hidden]</em>' : '<em class="ota-pill-sh">[Shown]</em>') + '</button>';
    }
    host.innerHTML = html;
    host.querySelectorAll('[data-brand]').forEach(function(el){
      el.addEventListener('click', function(){
        var b = el.getAttribute('data-brand');
        var idx = excludedBrands.indexOf(b);
        if(idx >= 0){ excludedBrands.splice(idx, 1); } else { excludedBrands.push(b); }
        renderBrandPills();
        updateOtaSummary();
      });
    });
  }
  ['otaNameFilter','otaAddrFilter','otaAdvDataFilter'].forEach(function(id){
    document.getElementById(id).addEventListener('input', updateOtaSummary);
  });
  document.getElementById('otaAdvTypeFilter').addEventListener('change', updateOtaSummary);
  document.getElementById('otaMinRssi').addEventListener('input', function(e){
    var v = parseInt(e.target.value, 10);
    document.getElementById('otaRssiVal').textContent = (v === 0 ? '0' : '-' + v) + ' dBm';
    updateOtaSummary();
  });
  renderBrandPills();

  /* ---- BDT form ---- */
  function imagesFor(key){
    var p = null;
    state.projects.forEach(function(x){ if(x.key===key) p=x; });
    var out = '<option value="__default__">'+(p ? esc(p.artifact) : 'target.bin')+' (default artifact)</option>';
    if(p){
      out += p.images.map(function(i){ return '<option data-file="'+esc(i.file)+'" data-addr="'+esc(i.address)+'" value="'+esc(i.file)+'@'+esc(i.address)+'">'+esc(i.file)+' @ '+esc(i.address)+'</option>'; }).join('');
    }
    return out;
  }
  function initBdtForm(){
    var projSel = document.getElementById('bdtProject');
    projSel.innerHTML = state.projects.map(function(p){ return '<option value="'+esc(p.key)+'">'+esc(p.key)+'</option>'; }).join('');
    var imgSel = document.getElementById('bdtImage');
    var repop = function(){
      imgSel.innerHTML = imagesFor(projSel.value);
      var img = imgSel.selectedOptions[0];
      document.getElementById('bdtAddress').value = (img && img.dataset.addr) ? img.dataset.addr : '0x00000000';
    };
    projSel.addEventListener('change', repop);
    imgSel.addEventListener('change', function(){
      var img = imgSel.selectedOptions[0];
      document.getElementById('bdtAddress').value = (img && img.dataset.addr) ? img.dataset.addr : '0x00000000';
    });
    repop();
  }
  document.getElementById('bdtFlashBtn').addEventListener('click', function(){
    if(document.getElementById('busyLabel').textContent){ return; }
    var img = document.getElementById('bdtImage').selectedOptions[0];
    var file = (img && img.dataset.file) ? img.dataset.file : undefined;
    var addr = document.getElementById('bdtAddress').value.trim() || undefined;
    var deviceId = document.getElementById('bdtDeviceId').value.trim() || undefined;
    vscode.postMessage({ command:'bdtFlash', opts:{
      project: document.getElementById('bdtProject').value,
      file: file, address: addr, deviceId: deviceId,
      reset: document.getElementById('bdtReset').checked
    }});
  });

  /* ---- static buttons ---- */
  document.getElementById('listImagesBtn').addEventListener('click', function(){ vscode.postMessage({ command:'listImages' }); });
  document.getElementById('uploadImageBtn').addEventListener('click', function(){ vscode.postMessage({ command:'uploadImage' }); });
  document.getElementById('eraseImageBtn').addEventListener('click', function(){ vscode.postMessage({ command:'eraseImage' }); });
  document.getElementById('resetDeviceBtn').addEventListener('click', function(){ vscode.postMessage({ command:'resetDevice' }); });
  document.getElementById('refreshToolsBtn').addEventListener('click', function(){ vscode.postMessage({ command:'refreshTools' }); });
  document.getElementById('clearFlashBtn').addEventListener('click', function(){ vscode.postMessage({ command:'clearConsole', stream:'flash' }); });
  document.getElementById('pickFwBtn').addEventListener('click', function(){ vscode.postMessage({ command:'pickFwFile' }); });
  document.getElementById('otaPreviewBtn').addEventListener('click', function(){ vscode.postMessage({ command:'otaPreview', config: readOtaConfig() }); });
  document.getElementById('otaRunBtn').addEventListener('click', function(){ vscode.postMessage({ command:'otaRun', config: readOtaConfig() }); });
  document.getElementById('otaCancelBtn').addEventListener('click', function(){ vscode.postMessage({ command:'otaCancel' }); });
  document.getElementById('otaScanBtn').addEventListener('click', function(){
    if(otaScanning){
      otaScanning = false;
      this.textContent = '⌕ Scan BLE';
      vscode.postMessage({ command:'otaCancel' });
      return;
    }
    otaScanning = true;
    this.textContent = '■ Stop scan';
    // Live scan: fresh device list every 3s, devices unseen for >5s dropped.
    // json:true asks the CLI for machine-readable JSON Lines on stdout so the
    // device table is populated from parsed frames (human logs stay on stderr
    // and stream into the console).
    var t = parseFloat(document.getElementById('otaTimeout').value) || 10;
    vscode.postMessage({ command:'otaScan', timeout: t, continuous: true, interval: 3, stale: 5, json: true });
  });
  document.getElementById('copyBtn').addEventListener('click', function(){
    vscode.postMessage({ command:'copy', text: document.getElementById('otaCommand').textContent });
  });

  /* ---- incoming messages ---- */
  window.addEventListener('message', function(e){
    var m = e.data;
    switch(m.type){
      case 'backend': setBackendUI(m.backend); break;
      case 'tools': renderTools(m.tools); break;
      case 'settings': fillSettings(m.settings); break;
      case 'console': appendConsole(m.stream, m.line); break;
      case 'consoleClear': clearConsole(m.stream); break;
      case 'otaProgress': renderOtaProgress(m.progress); break;
      case 'slots': renderSlots(m.slots); break;
      case 'busy': setBusy(m.busy); break;
      case 'otaPreview': document.getElementById('otaCommand').textContent = m.command; break;
      case 'scanDevices':
        scannedDevices = m.devices || [];
        updateOtaSummary();
        break;
      case 'fwFile': document.getElementById('otaFwPath').value = m.path; break;
      case 'state': state = m.state; initBdtForm(); fillSettings(state.mcuMgr); renderTools(state.tools); setBackendUI(state.backend); break;
    }
  });

  /* ---- initial apply ---- */
  document.getElementById('workspaceName').textContent = state.workspaceName;
  initBdtForm();
  fillSettings(state.mcuMgr);
  renderTools(state.tools);
  setBackendUI(state.backend);
  updateOtaSummary();
})();
</script></body></html>`;
  }
}
