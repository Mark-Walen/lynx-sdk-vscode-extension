import * as crypto from 'crypto';
import * as vscode from 'vscode';
import { HostToolStatus } from '../providers/setup';
import { WorkspaceConfig } from '../workspace/types';
import { expandPath } from '../workspace/parser';

export type SetupPanelTab = 'overview' | 'host-tools' | 'toolchains';

type SetupMessage =
  | { command: 'tab'; tab: SetupPanelTab }
  | { command: 'refresh' | 'settings' | 'docs' | 'sniffer' | 'flash' }
  | { command: 'setToolchain'; key: string };

export class SetupOverviewPanel {
  private static current: SetupOverviewPanel | undefined;
  private readonly panel: vscode.WebviewPanel;
  private workspace: WorkspaceConfig;
  private tools: HostToolStatus[];
  private activeTab: SetupPanelTab;

  private constructor(workspace: WorkspaceConfig, tools: HostToolStatus[], tab: SetupPanelTab) {
    this.workspace = workspace;
    this.tools = tools;
    this.activeTab = tab;
    this.panel = vscode.window.createWebviewPanel(
      'lynx.setupOverview',
      'Lynx SDK Setup',
      vscode.ViewColumn.Active,
      { enableScripts: true, retainContextWhenHidden: true },
    );
    this.panel.webview.onDidReceiveMessage((message: SetupMessage) => this.handle(message));
    this.panel.onDidDispose(() => { SetupOverviewPanel.current = undefined; });
    this.render();
  }

  static show(workspace: WorkspaceConfig, tools: HostToolStatus[], tab: SetupPanelTab = 'overview'): void {
    if (SetupOverviewPanel.current) {
      SetupOverviewPanel.current.workspace = workspace;
      SetupOverviewPanel.current.tools = tools;
      SetupOverviewPanel.current.activeTab = tab;
      SetupOverviewPanel.current.render();
      SetupOverviewPanel.current.panel.reveal(vscode.ViewColumn.Active);
      return;
    }
    SetupOverviewPanel.current = new SetupOverviewPanel(workspace, tools, tab);
  }

  static update(workspace: WorkspaceConfig | null, tools: HostToolStatus[]): void {
    if (!workspace || !SetupOverviewPanel.current) { return; }
    SetupOverviewPanel.current.workspace = workspace;
    SetupOverviewPanel.current.tools = tools;
    SetupOverviewPanel.current.render();
  }

  private async handle(message: SetupMessage): Promise<void> {
    if (message.command === 'tab') {
      this.activeTab = message.tab;
      return;
    }
    if (message.command === 'refresh') { await vscode.commands.executeCommand('lynx.refreshSetup'); }
    if (message.command === 'settings') { await vscode.commands.executeCommand('lynx.openSettings'); }
    if (message.command === 'docs') { await vscode.commands.executeCommand('lynx.openSetupDoc', 'host-tools'); }
    if (message.command === 'sniffer') { await vscode.commands.executeCommand('lynx.sniffer.open'); }
    if (message.command === 'flash') { await vscode.commands.executeCommand('lynx.flash.openPanel'); }
    if (message.command === 'setToolchain') {
      await vscode.commands.executeCommand('lynx.setup.selectToolchain', message.key);
    }
  }

  private render(): void {
    const nonce = crypto.randomBytes(16).toString('base64');
    const configured = this.tools.filter((tool) => tool.ok).length;
    const readiness = this.tools.length ? Math.round(configured / this.tools.length * 100) : 0;
    const activeProject = this.workspace.projects[this.workspace.defaults.project]
      ?? Object.values(this.workspace.projects)[0];
    const activeToolchainKey = this.workspace.defaults.toolchain || activeProject?.toolchain || '';
    const activeToolchain = this.workspace.toolchains[activeToolchainKey];
    const targetBoard = activeProject ? this.workspace.boards[activeProject.board] : undefined;

    const hostRows = this.tools.map((tool) => `
      <div class="tool-row">
        <strong>${escapeHtml(tool.label)}</strong>
        <span><em>${escapeHtml(tool.category)}</em></span>
        <code>${escapeHtml(tool.requiredVersion)}</code>
        <b class="${tool.ok ? 'good' : 'warn'}">${escapeHtml(tool.detectedVersion)}</b>
        <code class="path" title="${escapeHtml(tool.path)}">${escapeHtml(tool.path)}</code>
        <span class="tool-status ${tool.ok ? 'good' : 'warn'}">${tool.ok ? '◉ OK' : '◉ MISSING'}</span>
      </div>`).join('');

    const toolchainCards = Object.entries(this.workspace.toolchains).map(([key, toolchain]) => {
      const active = key === activeToolchainKey;
      const toolchainPath = expandPath(toolchain.path, this.workspace.sourceDir);
      return `<article class="toolchain-card ${active ? 'selected' : ''}">
        <div class="card-top"><span class="arch">${escapeHtml(toolchain.arch || key)}</span>
          ${active ? '<span class="active-badge">✓ Active</span>' : `<button class="link" data-toolchain="${escapeHtml(key)}">Set Active</button>`}
        </div>
        <h3>${escapeHtml(toolchain.name || key)}</h3>
        <div class="meta"><span>Vendor:</span> <strong>${escapeHtml(toolchain.vendor || '—')}</strong></div>
        <div class="meta"><span>Path:</span> <code title="${escapeHtml(toolchainPath)}">${escapeHtml(toolchainPath)}</code></div>
      </article>`;
    }).join('');

    this.panel.webview.html = `<!doctype html>
<html lang="en"><head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none';style-src 'unsafe-inline';script-src 'nonce-${nonce}';">
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>
  *{box-sizing:border-box}html,body{height:100%}body{margin:0;background:var(--vscode-editor-background,#1e1e1e);color:var(--vscode-editor-foreground,#d4d4d4);font-family:var(--vscode-font-family);font-size:12px}
  button{font:inherit}.topbar{height:45px;display:flex;align-items:stretch;border-bottom:1px solid var(--vscode-panel-border,#3c3c3c);background:var(--vscode-titleBar-activeBackground,#252526)}
  .tabs{display:flex;height:100%}.tab{position:relative;min-width:104px;padding:0 16px;border:0;background:transparent;color:var(--vscode-descriptionForeground,#969696);cursor:pointer;text-align:left}.tab:hover{color:var(--vscode-editor-foreground)}.tab.active{color:#fff;background:#1e1e1e;font-weight:600}.tab.active:after{content:"";position:absolute;left:0;right:0;bottom:0;height:2px;background:#1685d1}.tab .icon{margin-right:8px}.count{margin-left:8px;padding:2px 5px;border:1px solid #087f5b;border-radius:3px;background:#064d3c;color:#28e5a8;font-size:9px}
  .sdk-status{margin-left:auto;padding:0 18px;display:flex;align-items:center;color:var(--vscode-descriptionForeground);font-size:10px}.sdk-status:before{content:"";width:9px;height:9px;border-radius:50%;margin-right:7px;background:${readiness === 100 ? '#16825f' : '#b78116'}}
  .page{display:none;max-width:1080px;margin:0 auto;padding:26px 30px 34px}.page.active{display:block}.section-head{display:flex;align-items:center;margin-bottom:22px}.section-head h2{margin:0;color:#fff;font-size:18px}.section-head h2 span{color:#19cfea;margin-right:10px}.section-head p{margin:5px 0 0;color:var(--vscode-descriptionForeground)}.section-head .primary{margin-left:auto}
  .hero{position:relative;overflow:hidden;border:1px solid #415064;border-radius:7px;padding:25px;background:linear-gradient(105deg,#282828 0%,#282828 60%,#202d41 100%)}.hero:after{content:"▣";position:absolute;right:58px;top:24px;color:#0e6675;opacity:.36;font-size:130px;line-height:1}.eyeline{display:flex;align-items:center;gap:9px}.version{padding:4px 9px;border:1px solid #096c92;border-radius:3px;background:#073d57;color:#23bff3;font-family:var(--vscode-editor-font-family);font-size:9px;letter-spacing:.11em}.verified{color:#20e5ae;font-family:var(--vscode-editor-font-family)}.hero h1{position:relative;z-index:1;margin:17px 0 10px;color:#fff;font-size:23px}.hero p{position:relative;z-index:1;max-width:680px;margin:0;color:#aaa;font-size:13px;line-height:1.7}.hero-actions{position:relative;z-index:1;display:flex;flex-wrap:wrap;gap:12px;margin-top:23px}
  button.primary,button.secondary{height:35px;padding:0 17px;border-radius:3px;cursor:pointer;font-weight:600}button.primary{border:1px solid #168bd4;background:#087cc2;color:#fff}button.primary:hover{background:#1594df}button.secondary{border:1px solid #4a4a4a;background:#292929;color:#eee}button.secondary:hover{background:#353535}
  .metrics{display:grid;grid-template-columns:repeat(4,1fr);gap:16px;margin-top:23px}.metric{min-height:102px;padding:17px;border:1px solid #464646;border-radius:5px;background:#252525}.metric label{display:block;color:#8995a6}.metric strong{display:block;margin-top:9px;color:#fff;font-family:var(--vscode-editor-font-family);font-size:18px}.metric strong.good{color:#19e0aa}.metric small{display:block;margin-top:8px;color:#a7a7a7}
  .cap-title{margin:27px 0 13px;color:#ddd;font-weight:700;letter-spacing:.04em}.cap-title span{color:#159fdb;margin-right:8px}.caps{display:grid;grid-template-columns:1fr 1fr;gap:15px}.cap{min-height:102px;padding:17px;border:1px solid #454545;border-radius:5px;background:#252525}.cap h3{margin:0;color:#fff;font-size:13px}.cap h3 span{margin-right:9px;color:#1fd7ed}.cap:nth-child(2) h3 span{color:#f2bd16}.cap:nth-child(3) h3 span{color:#19dba6}.cap:nth-child(4) h3 span{color:#ff5274}.cap p{margin:10px 0 0;color:#aeb8c8;line-height:1.7}
  .tool-table{overflow:hidden;border:1px solid #454545;border-radius:6px;background:#252525}.tool-row{display:grid;grid-template-columns:1.25fr .9fr .78fr 1.2fr 1.9fr .55fr;align-items:center;min-height:47px;padding:0 13px;border-top:1px solid #3b3b3b}.tool-row:first-child{border-top:0}.tool-row.header{min-height:39px;background:#303030;color:#8e99a9;font-size:9px;font-weight:700;letter-spacing:.08em}.tool-row strong{color:#fff}.tool-row em{padding:4px 8px;border-radius:3px;background:#303030;color:#ddd;font-style:normal;font-size:9px}.tool-row code{color:#bec8d8}.tool-row b{font-family:var(--vscode-editor-font-family)}.tool-row .path{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:#8994a5}.good{color:#17e0a6!important}.warn{color:#f0ad2c!important}.tool-status{font-family:var(--vscode-editor-font-family);font-weight:700}
  .toolchains-grid{display:grid;grid-template-columns:1fr 1fr;gap:16px}.toolchain-card{min-height:130px;padding:16px;border:1px solid #444;border-radius:6px;background:#252525}.toolchain-card.selected{border-color:#168bd4}.card-top{display:flex;align-items:center}.arch{padding:4px 8px;border-radius:3px;background:#17383d;color:#20d1e7;font-family:var(--vscode-editor-font-family);font-size:9px}.active-badge{margin-left:auto;padding:5px 11px;border-radius:4px;background:#087cc2;color:#fff;font-size:9px}.link{margin-left:auto;border:0;background:transparent;color:#159ee8;cursor:pointer}.toolchain-card h3{margin:13px 0;color:#fff;font-size:14px}.meta{display:flex;min-width:0;gap:8px;margin-top:7px;color:#c5cbd4;font-family:var(--vscode-editor-font-family)}.meta span{color:#858585}.meta code{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  @media(max-width:760px){.sdk-status{display:none}.metrics{grid-template-columns:1fr 1fr}.caps,.toolchains-grid{grid-template-columns:1fr}.tool-row{grid-template-columns:1.2fr .8fr 1fr}.tool-row>*:nth-child(3),.tool-row>*:nth-child(5),.tool-row>*:nth-child(4){display:none}.hero:after{display:none}}
</style></head><body>
<header class="topbar">
  <nav class="tabs">
    <button class="tab ${this.activeTab === 'overview' ? 'active' : ''}" data-tab="overview"><span class="icon">▣</span>Overview</button>
    <button class="tab ${this.activeTab === 'host-tools' ? 'active' : ''}" data-tab="host-tools"><span class="icon">⌕</span>Host Tools <span class="count">${configured}/${this.tools.length} OK</span></button>
    <button class="tab ${this.activeTab === 'toolchains' ? 'active' : ''}" data-tab="toolchains"><span class="icon">▧</span>Toolchains</button>
  </nav>
  <div class="sdk-status">SDK Status: ${readiness === 100 ? 'Fully Configured' : `${readiness}% Ready`}</div>
</header>

<main id="overview" class="page ${this.activeTab === 'overview' ? 'active' : ''}">
  <section class="hero">
    <div class="eyeline"><span class="version">LYNX SDK EXTENSION V0.2.4</span><span class="verified">${readiness === 100 ? '◉ Environment Verified' : '◉ Setup Needs Attention'}</span></div>
    <h1>Lynx Embedded Wireless Development Environment</h1>
    <p>Build, flash, monitor, and inspect Telink RISC-V BLE Mesh projects directly inside Visual Studio Code with real Lynx SDK tools.</p>
    <div class="hero-actions"><button class="primary" data-command="sniffer">ϟ&nbsp; Launch RF Packet Sniffer</button><button class="secondary" data-command="flash">▰&nbsp; Open Device Flasher</button><button class="secondary" data-command="settings">⚙&nbsp; Open Lynx Settings</button><button class="secondary" data-command="refresh">⌕&nbsp; Check Host Dependencies</button></div>
  </section>
  <section class="metrics">
    <div class="metric"><label>System Readiness</label><strong class="${readiness === 100 ? 'good' : ''}">${readiness}% ${readiness === 100 ? 'OK' : ''}</strong><small>${configured}/${this.tools.length} Host Tools installed</small></div>
    <div class="metric"><label>Active Toolchain</label><strong class="good">${escapeHtml(activeToolchain?.name || activeToolchainKey || 'Not set')}</strong><small>${escapeHtml(activeToolchain?.arch || 'Select a toolchain')}</small></div>
    <div class="metric"><label>Target Hardware</label><strong>${escapeHtml(targetBoard?.chip || activeProject?.board || 'Not set')}</strong><small>${escapeHtml(activeProject?.target || 'No active project')}</small></div>
    <div class="metric"><label>RF Sniffer Status</label><strong class="good">Ready</strong><small>Real S2 protocol capture</small></div>
  </section>
  <div class="cap-title"><span>▱</span>LYNX SDK EXTENSION CAPABILITIES</div>
  <section class="caps">
    <article class="cap"><h3><span>⌕</span>1. Setup & Environment</h3><p>Checks build tools, Python, Telink flashing support, and configured toolchain paths.</p></article>
    <article class="cap"><h3><span>□</span>2. Build & Flash Projects</h3><p>Build firmware and flash individual images from each project's real lynx.yml plan.</p></article>
    <article class="cap"><h3><span>▧</span>3. Target Devices</h3><p>Discovers connected backend devices and provides native activate and reset actions.</p></article>
    <article class="cap"><h3><span>ϟ</span>4. RF Packet Sniffer & Monitor</h3><p>Captures Lynx-Wireless packets and opens interactive serial monitoring in VS Code.</p></article>
  </section>
</main>

<main id="host-tools" class="page ${this.activeTab === 'host-tools' ? 'active' : ''}">
  <div class="section-head"><div><h2><span>⌕</span>Host Build & Debug Tools</h2><p>Required command-line utilities detected from lynx.yml, settings, and PATH.</p></div><button class="primary" data-command="refresh">↻&nbsp; Scan Environment</button></div>
  <section class="tool-table">
    <div class="tool-row header"><span>TOOL NAME</span><span>CATEGORY</span><span>REQUIRED</span><span>DETECTED VERSION</span><span>BINARY PATH</span><span>STATUS</span></div>
    ${hostRows || '<div class="tool-row"><strong>No host tools configured</strong></div>'}
  </section>
</main>

<main id="toolchains" class="page ${this.activeTab === 'toolchains' ? 'active' : ''}">
  <div class="section-head"><div><h2><span>▧</span>Embedded Cross-Compiler Toolchains</h2><p>Select the default compiler configuration declared by the workspace.</p></div></div>
  <section class="toolchains-grid">${toolchainCards || '<p>No toolchains are declared in lynx.yml.</p>'}</section>
</main>

<script nonce="${nonce}">
  const vscode=acquireVsCodeApi();
  const showTab=(tab)=>{
    document.querySelectorAll('.tab').forEach(el=>el.classList.toggle('active',el.dataset.tab===tab));
    document.querySelectorAll('.page').forEach(el=>el.classList.toggle('active',el.id===tab));
  };
  document.querySelectorAll('[data-tab]').forEach(el=>el.addEventListener('click',()=>{showTab(el.dataset.tab);vscode.postMessage({command:'tab',tab:el.dataset.tab});}));
  document.querySelectorAll('[data-command]').forEach(el=>el.addEventListener('click',()=>vscode.postMessage({command:el.dataset.command})));
  document.querySelectorAll('[data-toolchain]').forEach(el=>el.addEventListener('click',()=>vscode.postMessage({command:'setToolchain',key:el.dataset.toolchain})));
</script></body></html>`;
  }
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!);
}
