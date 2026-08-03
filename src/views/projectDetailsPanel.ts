import * as crypto from 'crypto';
import * as vscode from 'vscode';
import { WorkspaceConfig } from '../workspace/types';

type ProjectAction = 'build' | 'configure' | 'clean' | 'menuconfig' | 'flash';

export class ProjectDetailsPanel {
  private static current: ProjectDetailsPanel | undefined;
  private readonly panel: vscode.WebviewPanel;
  private workspace: WorkspaceConfig;
  private projectKey: string;

  private constructor(extensionUri: vscode.Uri, workspace: WorkspaceConfig, projectKey: string) {
    this.workspace = workspace;
    this.projectKey = projectKey;
    this.panel = vscode.window.createWebviewPanel(
      'lynx.projectDetails',
      `Lynx Project: ${projectKey}`,
      vscode.ViewColumn.Active,
      { enableScripts: true, retainContextWhenHidden: true },
    );
    this.panel.webview.onDidReceiveMessage((message: { command: ProjectAction }) => this.handleAction(message.command));
    this.panel.onDidDispose(() => { ProjectDetailsPanel.current = undefined; });
    this.render();
  }

  static show(extensionUri: vscode.Uri, workspace: WorkspaceConfig, projectKey: string): void {
    if (ProjectDetailsPanel.current) {
      ProjectDetailsPanel.current.workspace = workspace;
      ProjectDetailsPanel.current.projectKey = projectKey;
      ProjectDetailsPanel.current.panel.title = `Lynx Project: ${projectKey}`;
      ProjectDetailsPanel.current.render();
      ProjectDetailsPanel.current.panel.reveal(vscode.ViewColumn.Active);
      return;
    }
    ProjectDetailsPanel.current = new ProjectDetailsPanel(extensionUri, workspace, projectKey);
  }

  static update(workspace: WorkspaceConfig | null, projectKey?: string): void {
    if (!workspace || !ProjectDetailsPanel.current) { return; }
    ProjectDetailsPanel.current.workspace = workspace;
    if (projectKey && workspace.projects[projectKey]) {
      ProjectDetailsPanel.current.projectKey = projectKey;
    }
    ProjectDetailsPanel.current.render();
  }

  private async handleAction(action: ProjectAction): Promise<void> {
    const command = action === 'flash' ? 'lynx.flashWrite' : `lynx.${action}`;
    await vscode.commands.executeCommand(command, this.projectKey);
    this.render();
  }

  private render(): void {
    const project = this.workspace.projects[this.projectKey];
    if (!project) { return; }
    const board = this.workspace.boards[project.board];
    const active = true;
    const nonce = crypto.randomBytes(16).toString('base64');
    const field = (label: string, value: string) => `
      <div class="field"><div class="label">${escapeHtml(label)}</div><div class="value">${escapeHtml(value || '—')}</div></div>`;
    this.panel.webview.html = `<!doctype html>
<html lang="en"><head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}';">
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>
  *{box-sizing:border-box}body{margin:0;padding:24px;background:var(--vscode-editor-background);color:var(--vscode-editor-foreground);font-family:var(--vscode-font-family);font-size:13px}
  .card{max-width:820px;border:1px solid var(--vscode-panel-border);background:var(--vscode-sideBar-background);padding:20px}
  .head{display:flex;align-items:center;padding-bottom:22px}.title{font-size:16px;font-weight:700;color:var(--vscode-editor-foreground)}.active{margin-left:auto;border:1px solid #007f5f;color:#2ee6a6;background:#003b2d;padding:2px 7px;font-size:9px;letter-spacing:.08em}
  .grid{display:grid;grid-template-columns:1fr 1fr;gap:18px 48px}.label{font-size:9px;letter-spacing:.11em;color:var(--vscode-descriptionForeground);text-transform:uppercase}.value{margin-top:6px;color:var(--vscode-editor-foreground);font-family:var(--vscode-editor-font-family);font-size:12px;font-weight:600}
  .actions{display:flex;gap:8px;margin-top:24px;padding-top:16px;border-top:1px solid var(--vscode-panel-border)}button{height:30px;padding:0 13px;border:1px solid var(--vscode-button-border,transparent);background:var(--vscode-button-secondaryBackground);color:var(--vscode-button-secondaryForeground);cursor:pointer}button:hover{background:var(--vscode-button-secondaryHoverBackground)}button.primary{background:var(--vscode-button-background);color:var(--vscode-button-foreground)}button.primary:hover{background:var(--vscode-button-hoverBackground)}button.flash{margin-left:auto}
  .images{margin-top:18px;padding:12px;background:var(--vscode-textCodeBlock-background);font-family:var(--vscode-editor-font-family);font-size:11px}.images strong{font-family:var(--vscode-font-family);font-size:9px;letter-spacing:.1em;color:var(--vscode-descriptionForeground)}.image{display:flex;gap:16px;margin-top:8px}.image span:last-child{color:var(--vscode-descriptionForeground)}
  @media(max-width:560px){.grid{grid-template-columns:1fr}.actions{flex-wrap:wrap}.flash{margin-left:0!important}}
</style></head><body>
<div class="card">
  <div class="head"><div class="title">${escapeHtml(this.projectKey)}</div>${active ? '<span class="active">ACTIVE</span>' : ''}</div>
  <div class="grid">
    ${field('Target', project.target)}
    ${field('Chip', board?.chip || project.board)}
    ${field('Board', project.board)}
    ${field('Toolchain', project.toolchain)}
    ${field('Backend', project.backend)}
    ${field('Build directory', project.buildDir)}
  </div>
  ${project.flash.images.length ? `<div class="images"><strong>FLASH IMAGES</strong>${project.flash.images.map((image) => `<div class="image"><span>${escapeHtml(image.file)}</span><span>${escapeHtml(image.address)}</span></div>`).join('')}</div>` : ''}
  <div class="actions">
    <button class="primary" data-action="build">Build</button>
    <button data-action="configure">Configure</button>
    <button data-action="clean">Clean</button>
    <button data-action="menuconfig">Menuconfig</button>
    <button class="flash" data-action="flash">Flash</button>
  </div>
</div>
<script nonce="${nonce}">const vscode=acquireVsCodeApi();document.querySelectorAll('[data-action]').forEach(b=>b.addEventListener('click',()=>vscode.postMessage({command:b.dataset.action})));</script>
</body></html>`;
  }
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!);
}
