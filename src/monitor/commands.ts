/**
 * Interactive bidirectional serial monitor backed by a VS Code
 * Pseudoterminal. The terminal owns the SerialPort for its entire lifetime.
 */

import * as vscode from 'vscode';
import { StringDecoder } from 'string_decoder';
import { SerialPort, SerialPortOpenOptions } from 'serialport';
import { listSerialPorts } from '../sniffer/serial';
import { setMonitorStatus } from '../statusBar';
import { TerminalManager } from '../terminal/manager';

const DEFAULT_BAUD = 115200;
const DISCONNECT_KEY = '\x1d'; // Ctrl+]
const CLEAR_KEY = '\x0c'; // Ctrl+L
const CLEAR_SCREEN = '\x1b[2J\x1b[H';

export type MonitorDataBits = 5 | 6 | 7 | 8;
export type MonitorStopBits = 1 | 1.5 | 2;
export type MonitorParity = 'none' | 'even' | 'odd' | 'mark' | 'space';
export type MonitorFlowControl = 'none' | 'hardware' | 'software';
export type MonitorLineEnding = 'crlf' | 'lf' | 'cr' | 'none';
export type MonitorReceiveMode = 'text' | 'hex';

export interface SerialMonitorOptions {
  port: string;
  baudRate: number;
  dataBits: MonitorDataBits;
  stopBits: MonitorStopBits;
  parity: MonitorParity;
  flowControl: MonitorFlowControl;
  lineEnding: MonitorLineEnding;
  localEcho: boolean;
  timestamp: boolean;
  dtr: boolean;
  rts: boolean;
  lock: boolean;
  receiveMode: MonitorReceiveMode;
}

export function buildSerialOpenOptions(
  options: SerialMonitorOptions
): SerialPortOpenOptions<any> {
  return {
    path: options.port,
    baudRate: options.baudRate,
    dataBits: options.dataBits,
    stopBits: options.stopBits,
    parity: options.parity,
    lock: options.lock,
    rtscts: options.flowControl === 'hardware',
    xon: options.flowControl === 'software',
    xoff: options.flowControl === 'software',
    xany: false,
    autoOpen: false,
  };
}

/** Convert terminal Enter sequences to the configured device line ending. */
export function translateTerminalInput(data: string, lineEnding: MonitorLineEnding): Buffer {
  const ending = lineEnding === 'crlf' ? '\r\n'
    : lineEnding === 'lf' ? '\n'
      : lineEnding === 'cr' ? '\r'
        : '';
  let output = '';
  for (let i = 0; i < data.length; i++) {
    const char = data[i];
    if (char === '\r') {
      if (data[i + 1] === '\n') { i++; }
      output += ending;
    } else if (char === '\n') {
      output += ending;
    } else {
      output += char;
    }
  }
  return Buffer.from(output, 'utf8');
}

export class MonitorPseudoterminal implements vscode.Pseudoterminal {
  private readonly writeEmitter = new vscode.EventEmitter<string>();
  private readonly closeEmitter = new vscode.EventEmitter<number>();
  readonly onDidWrite = this.writeEmitter.event;
  readonly onDidClose = this.closeEmitter.event;

  private port: SerialPort | null = null;
  private readonly decoder = new StringDecoder('utf8');
  private connected = false;
  private closed = false;
  private receivedLineStart = true;
  private receivedCarriageReturn = false;

  constructor(
    private readonly options: SerialMonitorOptions,
    private readonly createPort: (openOptions: SerialPortOpenOptions<any>) => SerialPort
      = (openOptions) => new SerialPort(openOptions)
  ) {}

  open(_initialDimensions: vscode.TerminalDimensions | undefined): void {
    this.writeEmitter.fire(`[lynx] Opening ${this.describe()} ...\r\n`);

    try {
      const port = this.createPort(buildSerialOpenOptions(this.options));
      this.port = port;
      port.on('data', (data: Buffer) => this.handleRx(data));
      port.on('error', (error: Error) => this.handleSerialError(error));
      port.on('close', () => this.handlePortClosed());
      port.open((error) => {
        if (this.closed) {
          if (port.isOpen) { port.close(() => {}); }
          return;
        }
        if (error) {
          this.failOpen(error);
          return;
        }
        port.set({ dtr: this.options.dtr, rts: this.options.rts }, (setError) => {
          if (setError) {
            this.writeEmitter.fire(`[lynx] Warning: unable to set DTR/RTS: ${setError.message}\r\n`);
          }
          this.connected = true;
          setMonitorStatus(this.options.port, this.options.baudRate);
          this.writeEmitter.fire(
            `[lynx] Connected ${this.describe()}\r\n`
            + '[lynx] Type to send. Ctrl+] disconnects; Ctrl+L clears the terminal.\r\n\r\n'
          );
        });
      });
    } catch (error) {
      this.failOpen(error instanceof Error ? error : new Error(String(error)));
    }
  }

  close(): void {
    this.closed = true;
    this.connected = false;
    setMonitorStatus();
    const port = this.port;
    this.port = null;
    if (port?.isOpen) {
      port.close(() => {});
    }
  }

  handleInput(data: string): void {
    if (data.includes(DISCONNECT_KEY)) {
      this.writeEmitter.fire('\r\n[lynx] Disconnecting ...\r\n');
      this.disconnect();
      return;
    }
    if (data.includes(CLEAR_KEY)) {
      this.writeEmitter.fire(CLEAR_SCREEN);
      data = data.replaceAll(CLEAR_KEY, '');
    }
    if (!data) { return; }
    if (!this.connected || !this.port?.isOpen) {
      this.writeEmitter.fire('\x07');
      return;
    }

    const payload = translateTerminalInput(data, this.options.lineEnding);
    if (payload.length > 0) {
      this.port.write(payload, (error) => {
        if (error) {
          this.writeEmitter.fire(`\r\n[lynx] Write error: ${error.message}\r\n`);
        }
      });
    }
    if (this.options.localEcho) {
      this.echoInput(data);
    }
  }

  setDimensions(_dimensions: vscode.TerminalDimensions): void {}

  private describe(): string {
    const flow = this.options.flowControl === 'hardware' ? 'RTS/CTS'
      : this.options.flowControl === 'software' ? 'XON/XOFF'
        : 'no flow control';
    return `${this.options.port} @ ${this.options.baudRate} `
      + `${this.options.dataBits}-${this.options.parity[0].toUpperCase()}-${this.options.stopBits}, ${flow}`;
  }

  private echoInput(data: string): void {
    let display = '';
    for (const char of data) {
      if (char === '\r' || char === '\n') {
        display += '\r\n';
      } else if (char === '\x7f' || char === '\b') {
        display += '\b \b';
      } else {
        display += char;
      }
    }
    this.writeEmitter.fire(display);
  }

  private handleRx(data: Buffer): void {
    if (this.options.receiveMode === 'hex') {
      const hex = Array.from(data, (value) => value.toString(16).padStart(2, '0')).join(' ');
      this.writeEmitter.fire(`${this.timestampPrefix()}${hex}\r\n`);
      return;
    }

    const text = this.decoder.write(data);
    let display = '';
    for (const char of text) {
      if (char === '\r') {
        display += '\r\n';
        this.receivedLineStart = true;
        this.receivedCarriageReturn = true;
        continue;
      }
      if (char === '\n') {
        if (!this.receivedCarriageReturn) { display += '\r\n'; }
        this.receivedLineStart = true;
        this.receivedCarriageReturn = false;
        continue;
      }
      this.receivedCarriageReturn = false;
      if (this.receivedLineStart) {
        display += this.timestampPrefix();
        this.receivedLineStart = false;
      }
      display += char;
    }
    if (display) { this.writeEmitter.fire(display); }
  }

  private timestampPrefix(): string {
    if (!this.options.timestamp) { return ''; }
    const now = new Date();
    const time = now.toTimeString().slice(0, 8);
    const millis = String(now.getMilliseconds()).padStart(3, '0');
    return `[${time}.${millis}] `;
  }

  private handleSerialError(error: Error): void {
    this.writeEmitter.fire(`\r\n[lynx] Serial error: ${error.message}\r\n`);
    if (!this.port?.isOpen) {
      this.finish(1);
    }
  }

  private failOpen(error: Error): void {
    this.writeEmitter.fire(
      `[lynx] Unable to open ${this.options.port}: ${error.message}\r\n`
      + '[lynx] Check that the port exists, is not used by another program, and you have permission.\r\n'
    );
    vscode.window.showErrorMessage(`Lynx Monitor: unable to open ${this.options.port} - ${error.message}`);
    setTimeout(() => this.finish(1), 300);
  }

  private disconnect(): void {
    this.connected = false;
    setMonitorStatus();
    if (this.port?.isOpen) {
      this.port.close((error) => {
        if (error) {
          this.writeEmitter.fire(`[lynx] Close error: ${error.message}\r\n`);
          this.finish(1);
        }
      });
    } else {
      this.finish(0);
    }
  }

  private handlePortClosed(): void {
    this.connected = false;
    setMonitorStatus();
    if (!this.closed) {
      this.writeEmitter.fire('\r\n[lynx] Serial port closed\r\n');
      this.finish(0);
    }
  }

  private finish(code: number): void {
    if (this.closed) { return; }
    this.closed = true;
    this.connected = false;
    setMonitorStatus();
    this.closeEmitter.fire(code);
  }
}

export async function startMonitor(
  terminalManager: TerminalManager,
  overrides?: Partial<SerialMonitorOptions>
): Promise<void> {
  const port = overrides?.port || await pickSerialPort();
  if (!port) { return; }

  let options = readMonitorOptions(port, overrides);
  if (!overrides?.port) {
    const mode = await vscode.window.showQuickPick([
      { label: '$(plug) Connect', description: describeOptions(options), value: 'connect' },
      { label: '$(settings-gear) Basic configuration', description: 'Baud, line ending, echo, timestamps', value: 'basic' },
      { label: '$(tools) Advanced configuration', description: 'Framing, flow control, modem lines, receive mode', value: 'advanced' },
    ], { placeHolder: `Configure ${port}` });
    if (!mode) { return; }
    if (mode.value === 'basic' || mode.value === 'advanced') {
      const configured = await configureBasic(options);
      if (!configured) { return; }
      options = configured;
    }
    if (mode.value === 'advanced') {
      const configured = await configureAdvanced(options);
      if (!configured) { return; }
      options = configured;
    }
  }

  await persistMonitorOptions(options);
  const name = `Lynx Monitor: ${port}`;
  const { terminal } = terminalManager.getOrCreatePty(
    name,
    () => new MonitorPseudoterminal(options)
  );
  terminal.show();
}

function readMonitorOptions(
  port: string,
  overrides?: Partial<SerialMonitorOptions>
): SerialMonitorOptions {
  const config = vscode.workspace.getConfiguration('lynx.monitor');
  const rootConfig = vscode.workspace.getConfiguration('lynx');
  return {
    port,
    baudRate: overrides?.baudRate
      ?? config.get<number>('baudRate', rootConfig.get<number>('defaultBaudRate', DEFAULT_BAUD)),
    dataBits: overrides?.dataBits ?? config.get<MonitorDataBits>('dataBits', 8),
    stopBits: overrides?.stopBits ?? config.get<MonitorStopBits>('stopBits', 1),
    parity: overrides?.parity ?? config.get<MonitorParity>('parity', 'none'),
    flowControl: overrides?.flowControl ?? config.get<MonitorFlowControl>('flowControl', 'none'),
    lineEnding: overrides?.lineEnding ?? config.get<MonitorLineEnding>('lineEnding', 'crlf'),
    localEcho: overrides?.localEcho ?? config.get<boolean>('localEcho', false),
    timestamp: overrides?.timestamp ?? config.get<boolean>('timestamp', false),
    dtr: overrides?.dtr ?? config.get<boolean>('dtr', true),
    rts: overrides?.rts ?? config.get<boolean>('rts', true),
    lock: overrides?.lock ?? config.get<boolean>('lock', true),
    receiveMode: overrides?.receiveMode ?? config.get<MonitorReceiveMode>('receiveMode', 'text'),
  };
}

async function pickSerialPort(): Promise<string | undefined> {
  let ports: Awaited<ReturnType<typeof listSerialPorts>> = [];
  try {
    ports = await listSerialPorts();
  } catch (error) {
    vscode.window.showWarningMessage(`Lynx Monitor: could not enumerate serial ports - ${error}`);
  }

  const configuredPort = vscode.workspace.getConfiguration('lynx.monitor').get<string>('port', '');
  const items: Array<vscode.QuickPickItem & { value: string }> = ports.map((port) => ({
    label: `$(plug) ${port.path}`,
    description: port.manufacturer || port.pnpId || '',
    detail: [port.vendorId && `VID:${port.vendorId}`, port.productId && `PID:${port.productId}`, port.serialNumber].filter(Boolean).join('  '),
    value: port.path,
  }));
  if (configuredPort && !ports.some((port) => port.path === configuredPort)) {
    items.unshift({
      label: `$(history) ${configuredPort}`,
      description: 'Previously selected',
      value: configuredPort,
    });
  }
  items.push({
    label: '$(edit) Enter port path manually...',
    description: 'COM port or /dev device',
    value: '__manual__',
  });

  const picked = await vscode.window.showQuickPick(items, {
    placeHolder: ports.length ? 'Select a serial port' : 'No ports detected - enter one manually',
    matchOnDescription: true,
    matchOnDetail: true,
  });
  if (!picked) { return undefined; }
  if (picked.value !== '__manual__') { return picked.value; }
  return vscode.window.showInputBox({
    title: 'Serial port',
    prompt: 'Enter a serial device path',
    placeHolder: process.platform === 'win32' ? 'COM5' : '/dev/ttyUSB0',
    value: configuredPort,
    validateInput: (value) => value.trim() ? undefined : 'A port path is required',
  }).then((value) => value?.trim() || undefined);
}

async function configureBasic(
  options: SerialMonitorOptions
): Promise<SerialMonitorOptions | undefined> {
  const baudItems = [9600, 19200, 38400, 57600, 115200, 230400, 460800, 921600]
    .map((value) => ({ label: String(value), value }));
  const baud = await vscode.window.showQuickPick([
    ...baudItems,
    { label: 'Custom...', value: -1 },
  ], { placeHolder: `Baud rate (current: ${options.baudRate})` });
  if (!baud) { return undefined; }
  if (baud.value === -1) {
    const custom = await vscode.window.showInputBox({
      title: 'Custom baud rate',
      value: String(options.baudRate),
      validateInput: (value) => /^\d+$/.test(value) && Number(value) > 0 ? undefined : 'Enter a positive integer',
    });
    if (!custom) { return undefined; }
    options = { ...options, baudRate: Number(custom) };
  } else {
    options = { ...options, baudRate: baud.value };
  }

  const lineEnding = await pickValue<MonitorLineEnding>(
    'Line ending sent when Enter is pressed',
    options.lineEnding,
    [
      ['CRLF (\\r\\n)', 'crlf'],
      ['LF (\\n)', 'lf'],
      ['CR (\\r)', 'cr'],
      ['None', 'none'],
    ]
  );
  if (!lineEnding) { return undefined; }

  const features = await vscode.window.showQuickPick([
    { label: 'Local echo', picked: options.localEcho, value: 'echo' },
    { label: 'Receive timestamps', picked: options.timestamp, value: 'timestamp' },
  ], {
    placeHolder: 'Display features',
    canPickMany: true,
  });
  if (!features) { return undefined; }
  return {
    ...options,
    lineEnding,
    localEcho: features.some((item) => item.value === 'echo'),
    timestamp: features.some((item) => item.value === 'timestamp'),
  };
}

async function configureAdvanced(
  options: SerialMonitorOptions
): Promise<SerialMonitorOptions | undefined> {
  const dataBits = await pickValue<MonitorDataBits>(
    'Data bits', options.dataBits, [[5, 5], [6, 6], [7, 7], [8, 8]]
  );
  if (!dataBits) { return undefined; }
  const parity = await pickValue<MonitorParity>(
    'Parity', options.parity,
    [['None', 'none'], ['Even', 'even'], ['Odd', 'odd'], ['Mark', 'mark'], ['Space', 'space']]
  );
  if (!parity) { return undefined; }
  const stopBits = await pickValue<MonitorStopBits>(
    'Stop bits', options.stopBits, [[1, 1], [1.5, 1.5], [2, 2]]
  );
  if (!stopBits) { return undefined; }
  const flowControl = await pickValue<MonitorFlowControl>(
    'Flow control', options.flowControl,
    [['None', 'none'], ['Hardware RTS/CTS', 'hardware'], ['Software XON/XOFF', 'software']]
  );
  if (!flowControl) { return undefined; }
  const receiveMode = await pickValue<MonitorReceiveMode>(
    'Receive display', options.receiveMode, [['Text (UTF-8)', 'text'], ['Hex bytes', 'hex']]
  );
  if (!receiveMode) { return undefined; }

  const lines = await vscode.window.showQuickPick([
    { label: 'Assert DTR', picked: options.dtr, value: 'dtr' },
    { label: 'Assert RTS', picked: options.rts, value: 'rts' },
    { label: 'Exclusive port lock', picked: options.lock, value: 'lock' },
  ], {
    placeHolder: 'Modem lines and access',
    canPickMany: true,
  });
  if (!lines) { return undefined; }
  return {
    ...options,
    dataBits,
    parity,
    stopBits,
    flowControl,
    receiveMode,
    dtr: lines.some((item) => item.value === 'dtr'),
    rts: lines.some((item) => item.value === 'rts'),
    lock: lines.some((item) => item.value === 'lock'),
  };
}

async function pickValue<T extends string | number>(
  placeHolder: string,
  current: T,
  values: Array<[string | number, T]>
): Promise<T | undefined> {
  const picked = await vscode.window.showQuickPick(
    values.map(([label, value]) => ({
      label: String(label),
      description: value === current ? 'Current' : undefined,
      value,
    })),
    { placeHolder }
  );
  return picked?.value;
}

async function persistMonitorOptions(options: SerialMonitorOptions): Promise<void> {
  const config = vscode.workspace.getConfiguration('lynx.monitor');
  const rootConfig = vscode.workspace.getConfiguration('lynx');
  const target = vscode.ConfigurationTarget.Global;
  await Promise.all([
    config.update('port', options.port, target),
    config.update('baudRate', options.baudRate, target),
    config.update('dataBits', options.dataBits, target),
    config.update('stopBits', options.stopBits, target),
    config.update('parity', options.parity, target),
    config.update('flowControl', options.flowControl, target),
    config.update('lineEnding', options.lineEnding, target),
    config.update('localEcho', options.localEcho, target),
    config.update('timestamp', options.timestamp, target),
    config.update('dtr', options.dtr, target),
    config.update('rts', options.rts, target),
    config.update('lock', options.lock, target),
    config.update('receiveMode', options.receiveMode, target),
  ]);
}

function describeOptions(options: SerialMonitorOptions): string {
  return `${options.baudRate}, ${options.dataBits}-${options.parity[0].toUpperCase()}-${options.stopBits}, `
    + `${options.lineEnding.toUpperCase()}, ${options.flowControl} flow`;
}
