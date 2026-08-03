/**
 * Compact sidebar launcher for the Sniffer.
 *
 * The rich Sniffer UI now lives in a full editor-area WebviewPanel (opened by
 * `lynx.sniffer.open`). This sidebar view is just a launcher button plus a
 * short hint, so the Lynx activity-bar entry still has a meaningful target.
 */

import * as vscode from 'vscode';

export class SnifferLauncherProvider implements vscode.WebviewViewProvider {
  public static readonly viewType = 'lynx.sniffer';

  constructor(private readonly extensionUri: vscode.Uri) {}

  resolveWebviewView(view: vscode.WebviewView): void {
    view.webview.options = {
      enableCommandUris: true,
      enableScripts: false,
    };
    view.webview.html = this.getHtml();
  }

  private getHtml(): string {
    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <style>
    body {
      margin: 0;
      padding: 12px;
      color: var(--vscode-editor-foreground);
      background: var(--vscode-editor-background);
      font-family: var(--vscode-font-family);
      font-size: var(--vscode-font-size);
    }
    .card { display: flex; flex-direction: column; gap: 10px; }
    p { margin: 0; line-height: 1.5; color: var(--vscode-descriptionForeground); }
    .btn {
      display: inline-block;
      text-align: center;
      text-decoration: none;
      padding: 6px 12px;
      border-radius: 3px;
      background: var(--vscode-button-background);
      color: var(--vscode-button-foreground) !important;
      font-weight: 600;
    }
    .btn:hover { background: var(--vscode-button-hoverBackground); }
    code {
      font-family: var(--vscode-editor-font-family);
      background: var(--vscode-textCodeBlock-background);
      padding: 1px 4px;
      border-radius: 3px;
    }
  </style>
</head>
<body>
      <div class="card">
    <p>Open the real Lynx Sniffer for live packet capture, spectrum analysis, protocol commands, and export.</p>
    <a class="btn" href="command:lynx.sniffer.open">Open Sniffer</a>
    <p>Or run <code>Lynx: Open Sniffer</code> from the Command Palette.</p>
  </div>
</body>
</html>`;
  }
}
