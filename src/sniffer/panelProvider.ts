/**
 * Sniffer editor-panel provider.
 *
 * Owns a full editor-area WebviewPanel that hosts the React sniffer UI, and
 * bridges it to the real S2 binary-protocol capture engine (SnifferCapture).
 * All serial/protocol work happens host-side; the webview is pure presentation.
 *
 * Replaces the old inline-HTML sidebar view (views/snifferPanel.ts).
 */

import * as crypto from 'crypto';
import * as vscode from 'vscode';
import { SnifferCapture, SnifferPacket, SnifferStats, CaptureState } from './capture';
import { FilterConfig } from './protocol';
import { makeWriter, writeJsonCapture, CaptureWriter } from './export';
import { loadDecoder } from './decoder';
import { listSerialPorts } from './serial';
import { getSnifferChannel } from '../outputChannels';
import { setSnifferStatus } from '../statusBar';
import {
  WebviewToHost, HostToWebview, ConsoleLogType, ConsoleLogEntry,
  PortListEntry, StartOptions, FwInfo,
} from './messages';

const RAW_RING_CAP = 50000;
const PKT_RING_CAP = 50000;

export class SnifferPanel {
  public static readonly viewType = 'lynx.snifferPanel';
  private static currentPanel: SnifferPanel | undefined;

  private readonly panel: vscode.WebviewPanel;
  private readonly extensionUri: vscode.Uri;
  private readonly capture: SnifferCapture;
  private readonly channel = getSnifferChannel();

  private packetBatch: SnifferPacket[] = [];
  private rawRing: Buffer[] = [];
  private pktRing: SnifferPacket[] = [];

  private batchTimer: ReturnType<typeof setInterval> | null = null;
  private rateTimer: ReturnType<typeof setInterval> | null = null;
  private rateTick = 0;
  private lastCount = 0;
  private pps = 0;

  private logSeq = 0;
  private lastDecoderSpec: string | undefined;
  private fw: FwInfo | undefined;

  private currentPort: string | undefined;
  private connected = false;
  private currentChannel: number | undefined;

  private disposed = false;

  private constructor(panel: vscode.WebviewPanel, extensionUri: vscode.Uri) {
    this.panel = panel;
    this.extensionUri = extensionUri;

    this.capture = new SnifferCapture({
      onPacket: (p) => this.handlePacket(p),
      onRawPacket: (payload) => this.pushRaw(payload),
      onStats: (s) => this.handleStats(s),
      onStateChange: (st) => this.handleStateChange(st),
      onError: (msg) => this.emitLog('error', msg),
      onLog: (msg) => this.emitLog('info', msg),
    });

    this.panel.webview.html = this.getHtmlContent();
    this.panel.webview.onDidReceiveMessage(
      (msg: WebviewToHost) => { this.handleWebviewMessage(msg).catch((e) => this.emitLog('error', String(e))); },
      undefined,
      [],
    );
    this.panel.onDidDispose(() => this.dispose());

    this.batchTimer = setInterval(() => this.flushPacketBatch(), 50);
    this.rateTimer = setInterval(() => this.onRateTick(), 1000);
  }

  /** Reveal an existing Sniffer panel or create one. */
  public static show(extensionUri: vscode.Uri): SnifferPanel {
    if (SnifferPanel.currentPanel) {
      SnifferPanel.currentPanel.panel.reveal(vscode.ViewColumn.Active);
      return SnifferPanel.currentPanel;
    }
    const panel = vscode.window.createWebviewPanel(
      SnifferPanel.viewType,
      'Lynx Sniffer',
      vscode.ViewColumn.Active,
      {
        enableScripts: true,
        retainContextWhenHidden: true,
        localResourceRoots: [vscode.Uri.joinPath(extensionUri, 'out')],
      },
    );
    SnifferPanel.currentPanel = new SnifferPanel(panel, extensionUri);
    return SnifferPanel.currentPanel;
  }

  /** Register the serializer so the panel restores across reloads. */
  public static registerSerializer(extensionUri: vscode.Uri): vscode.Disposable {
    return vscode.window.registerWebviewPanelSerializer(SnifferPanel.viewType, {
      async deserializeWebviewPanel(panel: vscode.WebviewPanel): Promise<void> {
        SnifferPanel.currentPanel = new SnifferPanel(panel, extensionUri);
      },
    });
  }

  // ─── Webview plumbing ──────────────────────────────────────────────

  private postMessage(msg: HostToWebview): void {
    if (!this.disposed) {
      this.panel.webview.postMessage(msg);
    }
  }

  private getHtmlContent(): string {
    const webview = this.panel.webview;
    const nonce = crypto.randomBytes(16).toString('base64');
    const jsUri = webview.asWebviewUri(vscode.Uri.joinPath(this.extensionUri, 'out', 'snifferWebview.js'));
    const cssUri = webview.asWebviewUri(vscode.Uri.joinPath(this.extensionUri, 'out', 'snifferWebview.css'));
    const csp = [
      `default-src 'none'`,
      `style-src ${webview.cspSource} 'unsafe-inline'`,
      `script-src 'nonce-${nonce}'`,
      `img-src ${webview.cspSource} data:`,
      `font-src ${webview.cspSource}`,
    ].join('; ');
    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta http-equiv="Content-Security-Policy" content="${csp}">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Lynx Sniffer</title>
  <link rel="stylesheet" href="${cssUri}">
</head>
<body>
  <div id="root"></div>
  <script nonce="${nonce}" src="${jsUri}"></script>
</body>
</html>`;
  }

  // ─── Capture event forwarding ──────────────────────────────────────

  private handlePacket(packet: SnifferPacket): void {
    this.packetBatch.push(packet);
    this.pktRing.push(packet);
    if (this.pktRing.length > PKT_RING_CAP) {
      this.pktRing.splice(0, this.pktRing.length - PKT_RING_CAP);
    }
    if (this.packetBatch.length >= 50) {
      this.flushPacketBatch();
    }
  }

  private pushRaw(payload: Buffer): void {
    this.rawRing.push(payload);
    if (this.rawRing.length > RAW_RING_CAP) {
      this.rawRing.splice(0, this.rawRing.length - RAW_RING_CAP);
    }
  }

  private flushPacketBatch(): void {
    if (this.packetBatch.length === 0) { return; }
    this.postMessage({ type: 'packetBatch', packets: this.packetBatch });
    this.packetBatch = [];
    this.postMessage({ type: 'status', state: this.capture.getState(), packetCount: this.capture.getPacketCount(), port: this.currentPort, connected: this.connected, fw: this.fw });
  }

  private handleStats(stats: SnifferStats): void {
    this.currentChannel = stats.channel;
    this.postMessage({ type: 'stats', stats });
    this.emitLog('event', `STATS rx=${stats.rxPackets} dropped=${stats.dropped} crc=${stats.crcErrors} overruns=${stats.overruns} ch=${stats.channel} uptime=${stats.uptimeMs}ms`);
    this.updateStatusBar();
  }

  private handleStateChange(state: CaptureState): void {
    this.postMessage({ type: 'status', state, packetCount: this.capture.getPacketCount(), port: this.currentPort, connected: this.connected, fw: this.fw });
    this.emitLog('info', `capture ${state}`);
    this.updateStatusBar();
  }

  private onRateTick(): void {
    const count = this.capture.getPacketCount();
    this.pps = count - this.lastCount;
    this.lastCount = count;
    this.updateStatusBar();
    this.rateTick++;
    if (this.capture.isRunning() && this.rateTick % 5 === 0) {
      this.emitLog('info', `stream: ${count} captured, ~${this.pps} pkt/s`);
    }
  }

  private emitLog(type: ConsoleLogType, message: string): void {
    const entry: ConsoleLogEntry = { id: ++this.logSeq, timestamp: Date.now(), type, message };
    this.postMessage({ type: 'log', entry });
    this.channel.appendLine(`[${type}] ${message}`);
  }

  private updateStatusBar(): void {
    setSnifferStatus({
      connected: this.connected,
      sniffing: this.capture.isRunning(),
      port: this.currentPort,
      channel: this.currentChannel,
      pps: this.pps,
      captured: this.capture.getPacketCount(),
    });
  }

  // ─── Webview -> Host command handling ──────────────────────────────

  private async handleWebviewMessage(msg: WebviewToHost): Promise<void> {
    switch (msg.command) {
      case 'ready':
        await this.sendPortList();
        this.postMessage({ type: 'status', state: this.capture.getState(), packetCount: this.capture.getPacketCount(), port: this.currentPort, connected: this.connected, fw: this.fw });
        break;

      case 'refreshPorts':
        await this.sendPortList();
        break;

      case 'detectPort':
        await this.handleDetectPort();
        break;

      case 'connect':
        await this.handleConnect(msg.options.port, msg.options);
        break;

      case 'disconnect':
        this.capture.closePort();
        this.connected = false;
        this.currentPort = undefined;
        this.emitLog('info', 'disconnected');
        this.postMessage({ type: 'status', state: this.capture.getState(), packetCount: 0, connected: false });
        this.updateStatusBar();
        break;

      case 'hello':
        await this.runHello();
        break;

      case 'caps':
        await this.runCaps();
        break;

      case 'stats': {
        const stats = await this.capture.getStats();
        this.handleStats(stats);
        break;
      }

      case 'setChannel':
        await this.capture.setChannel(msg.channel);
        this.emitLog('event', `OK channel=${msg.channel}`);
        break;

      case 'setChannelMap':
        await this.capture.setChannelMap(msg.channels, msg.intervalMs);
        this.emitLog('event', `OK map=${msg.channels.join(',')} @${msg.intervalMs}ms`);
        break;

      case 'setFilter':
        await this.capture.setFilter(msg.filter);
        this.emitLog('event', 'OK filter applied');
        break;

      case 'start':
        this.lastDecoderSpec = msg.options.decoderSpec;
        this.emitLog('cmd', `START_CAPTURE ${this.describeStartOptions(msg.options)}`.trim());
        this.capture.startCapture('', msg.options);
        break;

      case 'stop':
        this.capture.requestStop();
        break;

      case 'exportBuffer':
        await this.exportBuffer(msg.format);
        break;

      case 'sendCommand':
        await this.dispatchConsoleCommand(msg.cmd);
        break;

      case 'clearHostBuffer':
        this.rawRing = [];
        this.pktRing = [];
        this.packetBatch = [];
        this.emitLog('info', 'host capture buffer cleared');
        break;
    }
  }

  private async handleConnect(port: string, opts: { baudRate?: number; dataBits?: 7 | 8; stopBits?: 1 | 2; parity?: 'none' | 'even' | 'odd'; flowControl?: 'none' | 'hardware' }): Promise<void> {
    await this.capture.openPort(port, opts);
    this.currentPort = port;
    this.connected = true;
    this.emitLog('info', `connected ${port} @ ${opts.baudRate ?? 115200} baud`);
    this.postMessage({ type: 'status', state: this.capture.getState(), packetCount: 0, port, connected: true, fw: this.fw });
    this.updateStatusBar();
    await this.runHello();
  }

  private async handleDetectPort(): Promise<void> {
    this.emitLog('cmd', 'auto-detect: probing serial ports (HELLO)...');
    const port = await SnifferCapture.detectPort();
    if (!port) {
      this.emitLog('error', 'no sniffer found on any serial port');
      await this.sendPortList();
      return;
    }
    this.emitLog('info', `sniffer detected on ${port}`);
    await this.capture.openPort(port);
    this.currentPort = port;
    this.connected = true;
    await this.runHello();
    await this.sendPortList(port);
    this.updateStatusBar();
  }

  private async runHello(): Promise<void> {
    try {
      const info = await this.capture.hello();
      this.fw = info;
      this.postMessage({ type: 'status', state: this.capture.getState(), packetCount: this.capture.getPacketCount(), port: this.currentPort, connected: this.connected, fw: info });
      this.emitLog('event', `HELLO_ACK proto=${info.protocol} fw=${info.fwMajor}.${info.fwMinor} caps=0x${info.caps.toString(16)}`);
    } catch (e) {
      this.emitLog('error', `hello failed: ${String(e)}`);
    }
  }

  private async runCaps(): Promise<void> {
    try {
      const caps = await this.capture.getCapabilities();
      this.emitLog('event', `CAPS=0x${caps.toString(16)}`);
    } catch (e) {
      this.emitLog('error', `caps failed: ${String(e)}`);
    }
  }

  private async sendPortList(selectedPort?: string): Promise<void> {
    const ports: PortListEntry[] = await listSerialPorts();
    this.postMessage({ type: 'ports', ports, selectedPort });
  }

  // ─── Host-side export over the raw-payload ring ────────────────────

  private async exportBuffer(format: 'pcapng' | 'csv' | 'log' | 'json'): Promise<void> {
    if (format === 'json' ? this.pktRing.length === 0 : this.rawRing.length === 0) {
      this.emitLog('error', 'no captured packets to export');
      return;
    }
    const ext = format;
    const uri = await vscode.window.showSaveDialog({
      defaultUri: vscode.Uri.file(`capture.${ext}`),
      filters: { [format]: [ext] },
      saveLabel: 'Export',
    });
    if (!uri) { return; }
    let filePath = uri.fsPath;
    if (!filePath.toLowerCase().endsWith(`.${ext}`)) { filePath += `.${ext}`; }
    this.emitLog('cmd', `export ${format} -> ${filePath}`);
    try {
      if (format === 'json') {
        writeJsonCapture(filePath, this.pktRing);
      } else {
        const decoder = this.lastDecoderSpec ? loadDecoder(this.lastDecoderSpec) : undefined;
        const writer: CaptureWriter = makeWriter(filePath, decoder);
        for (const payload of this.rawRing) {
          writer.writePacketEvent(payload);
        }
        writer.close();
      }
      this.emitLog('info', `exported ${format === 'json' ? this.pktRing.length : this.rawRing.length} packet(s) to ${filePath}`);
    } catch (e) {
      this.emitLog('error', `export failed: ${String(e)}`);
    }
  }

  // ─── Interactive console command parser (binary-protocol, not AT) ──

  private async dispatchConsoleCommand(raw: string): Promise<void> {
    const cmd = raw.trim();
    if (!cmd) { return; }
    this.emitLog('tx', `> ${cmd}`);
    const lower = cmd.toLowerCase();

    try {
      if (lower === 'help' || lower === '?') {
        this.emitLog('info', 'commands: hello | caps | stats | set-channel <n> | set-map <ch>,<ch>[,<ch>] [interval=<ms>] | set-filter <k=v ...> | start [opts] | stop | clear');
        return;
      }
      if (lower === 'stop') {
        this.capture.requestStop();
        return;
      }
      if (this.capture.isRunning()) {
        this.emitLog('error', 'port busy: capture running - only "stop" allowed');
        return;
      }
      if (lower === 'hello') { await this.runHello(); return; }
      if (lower === 'caps') { await this.runCaps(); return; }
      if (lower === 'stats') { this.handleStats(await this.capture.getStats()); return; }

      if (lower.startsWith('set-channel')) {
        const n = parseInt(cmd.split(/\s+/)[1], 10);
        if (isNaN(n) || n < 0 || n > 39) { throw new Error('usage: set-channel <0..39>'); }
        await this.capture.setChannel(n);
        this.emitLog('event', `OK channel=${n}`);
        return;
      }

      if (lower.startsWith('set-map')) {
        const parts = cmd.split(/\s+/).slice(1);
        const chansStr = parts.find((p) => !p.includes('=')) ?? '';
        const intervalTok = parts.find((p) => p.toLowerCase().startsWith('interval='));
        const channels = chansStr.split(',').map((s) => parseInt(s.trim(), 10)).filter((n) => !isNaN(n));
        const interval = intervalTok ? parseInt(intervalTok.split('=')[1], 10) : 4000;
        if (channels.length === 0) { throw new Error('usage: set-map <ch>,<ch>[,<ch>] [interval=<ms>]'); }
        await this.capture.setChannelMap(channels, interval);
        this.emitLog('event', `OK map=${channels.join(',')} @${interval}ms`);
        return;
      }

      if (lower.startsWith('set-filter')) {
        const filter = parseFilterArgs(cmd.split(/\s+/).slice(1));
        await this.capture.setFilter(filter);
        this.emitLog('event', 'OK filter applied');
        return;
      }

      if (lower === 'start' || lower.startsWith('start ')) {
        const opts = parseStartArgs(cmd.split(/\s+/).slice(1));
        this.lastDecoderSpec = opts.decoderSpec;
        this.emitLog('cmd', `START_CAPTURE ${this.describeStartOptions(opts)}`.trim());
        this.capture.startCapture('', opts);
        return;
      }

      this.emitLog('error', `unknown command: ${cmd}`);
    } catch (e) {
      this.emitLog('error', String(e));
    }
  }

  private describeStartOptions(o: StartOptions): string {
    const parts: string[] = [];
    if (o.channel !== undefined) { parts.push(`channel=${o.channel}`); }
    if (o.channels) { parts.push(`map=${o.channels.join(',')}`); }
    if (o.intervalMs) { parts.push(`interval=${o.intervalMs}ms`); }
    if (o.count) { parts.push(`count=${o.count}`); }
    if (o.duration) { parts.push(`duration=${o.duration}s`); }
    if (o.decoderSpec) { parts.push(`decode=${o.decoderSpec}`); }
    if (o.exportFile) { parts.push(`file=${o.exportFile}`); }
    return parts.join(' ');
  }

  // ─── Lifecycle ─────────────────────────────────────────────────────

  public dispose(): void {
    if (this.disposed) { return; }
    this.disposed = true;
    if (this.batchTimer) { clearInterval(this.batchTimer); this.batchTimer = null; }
    if (this.rateTimer) { clearInterval(this.rateTimer); this.rateTimer = null; }
    this.capture.requestStop();
    this.capture.closePort();
    setSnifferStatus(null);
    SnifferPanel.currentPanel = undefined;
    this.panel.dispose();
  }
}

// ─── Console arg parsers ─────────────────────────────────────────────

function parseFilterArgs(tokens: string[]): FilterConfig {
  const filter: FilterConfig = {};
  for (const tok of tokens) {
    const eq = tok.indexOf('=');
    if (eq < 0) { continue; }
    const key = tok.slice(0, eq).toLowerCase();
    const val = tok.slice(eq + 1);
    switch (key) {
      case 'allow-mac': filter.allowMac = (filter.allowMac ?? []).concat(val.split(',')); break;
      case 'block-mac': filter.blockMac = (filter.blockMac ?? []).concat(val.split(',')); break;
      case 'allow-channel': filter.allowChannel = val; break;
      case 'block-channel': filter.blockChannel = val; break;
      case 'min-rssi': filter.minRssi = parseInt(val, 10); break;
      case 'max-rssi': filter.maxRssi = parseInt(val, 10); break;
    }
  }
  return filter;
}

function parseStartArgs(tokens: string[]): StartOptions {
  const opts: StartOptions = {};
  for (const tok of tokens) {
    const eq = tok.indexOf('=');
    if (eq < 0) { continue; }
    const key = tok.slice(0, eq).toLowerCase();
    const val = tok.slice(eq + 1);
    switch (key) {
      case 'channel': opts.channel = parseInt(val, 10); break;
      case 'channels': opts.channels = val.split(',').map((s) => parseInt(s.trim(), 10)).filter((n) => !isNaN(n)); break;
      case 'interval': opts.intervalMs = parseInt(val, 10); break;
      case 'count': opts.count = parseInt(val, 10); break;
      case 'duration': opts.duration = parseFloat(val); break;
      case 'decode': opts.decoderSpec = val; break;
      case 'file': opts.exportFile = val; break;
    }
  }
  return opts;
}
