import * as vscode from 'vscode';
import { listSerialPorts } from '../sniffer/serial';

type MonitorGroup = 'basic' | 'advanced' | 'ports';
type MonitorSettingKind = 'baud' | 'enum' | 'boolean' | 'port';

interface MonitorSettingDefinition {
  key: string;
  label: string;
  icon: string;
  kind: MonitorSettingKind;
  fallback: string | number | boolean;
  values?: Array<{ label: string; value: string | number }>;
}

const BASIC_SETTINGS: MonitorSettingDefinition[] = [
  { key: 'baudRate', label: 'Baud Rate', icon: 'dashboard', kind: 'baud', fallback: 115200 },
  {
    key: 'lineEnding', label: 'Line Ending', icon: 'symbol-key', kind: 'enum', fallback: 'crlf',
    values: [
      { label: 'CRLF (\\r\\n)', value: 'crlf' },
      { label: 'LF (\\n)', value: 'lf' },
      { label: 'CR (\\r)', value: 'cr' },
      { label: 'None', value: 'none' },
    ],
  },
  { key: 'localEcho', label: 'Local Echo', icon: 'output', kind: 'boolean', fallback: false },
  { key: 'timestamp', label: 'Timestamps', icon: 'clock', kind: 'boolean', fallback: false },
];

const ADVANCED_SETTINGS: MonitorSettingDefinition[] = [
  {
    key: 'dataBits', label: 'Data Bits', icon: 'symbol-number', kind: 'enum', fallback: 8,
    values: [5, 6, 7, 8].map((value) => ({ label: String(value), value })),
  },
  {
    key: 'parity', label: 'Parity', icon: 'symbol-operator', kind: 'enum', fallback: 'none',
    values: ['none', 'even', 'odd', 'mark', 'space'].map((value) => ({ label: titleCase(value), value })),
  },
  {
    key: 'stopBits', label: 'Stop Bits', icon: 'debug-pause', kind: 'enum', fallback: 1,
    values: [1, 1.5, 2].map((value) => ({ label: String(value), value })),
  },
  {
    key: 'flowControl', label: 'Flow Control', icon: 'git-compare', kind: 'enum', fallback: 'none',
    values: [
      { label: 'None', value: 'none' },
      { label: 'Hardware RTS/CTS', value: 'hardware' },
      { label: 'Software XON/XOFF', value: 'software' },
    ],
  },
  { key: 'dtr', label: 'DTR', icon: 'arrow-swap', kind: 'boolean', fallback: true },
  { key: 'rts', label: 'RTS', icon: 'arrow-swap', kind: 'boolean', fallback: true },
  { key: 'lock', label: 'Exclusive Lock', icon: 'lock', kind: 'boolean', fallback: true },
  {
    key: 'receiveMode', label: 'Receive Display', icon: 'eye', kind: 'enum', fallback: 'text',
    values: [{ label: 'UTF-8 Text', value: 'text' }, { label: 'Hexadecimal', value: 'hex' }],
  },
];

export class MonitorTreeItem extends vscode.TreeItem {
  constructor(
    label: string,
    collapsibleState: vscode.TreeItemCollapsibleState,
    public readonly kind: 'connect' | 'setting' | 'group' | 'port' | 'empty',
    public readonly setting?: MonitorSettingDefinition,
    public readonly portPath?: string,
    public readonly group?: MonitorGroup,
  ) {
    super(label, collapsibleState);
  }
}

export class MonitorTreeDataProvider implements vscode.TreeDataProvider<MonitorTreeItem> {
  private readonly changed = new vscode.EventEmitter<MonitorTreeItem | undefined>();
  readonly onDidChangeTreeData = this.changed.event;
  private ports: Awaited<ReturnType<typeof listSerialPorts>> = [];
  private portError = '';

  constructor() {
    void this.refreshPorts();
  }

  refresh(): void {
    this.changed.fire(undefined);
  }

  async refreshPorts(): Promise<void> {
    try {
      this.ports = await listSerialPorts();
      this.portError = '';
    } catch (error) {
      this.ports = [];
      this.portError = String(error);
    }
    this.changed.fire(undefined);
  }

  getTreeItem(item: MonitorTreeItem): vscode.TreeItem {
    return item;
  }

  getChildren(element?: MonitorTreeItem): MonitorTreeItem[] {
    if (!element) {
      const config = vscode.workspace.getConfiguration('lynx.monitor');
      const port = config.get<string>('port', '');
      const baud = config.get<number>('baudRate', 115200);

      const connect = new MonitorTreeItem(
        'Open Serial Monitor',
        vscode.TreeItemCollapsibleState.None,
        'connect',
      );
      connect.description = port ? `${port} @ ${baud}` : 'select a port';
      connect.iconPath = new vscode.ThemeIcon('vm-connect', new vscode.ThemeColor('charts.green'));
      connect.tooltip = 'Open the interactive serial monitor using saved or selected configuration';
      connect.command = port
        ? { command: 'lynx.monitor.connectPort', title: 'Open Serial Monitor', arguments: [port] }
        : { command: 'lynx.monitor.start', title: 'Open Serial Monitor' };
      connect.contextValue = 'monitor-connect';

      const portSetting: MonitorSettingDefinition = {
        key: 'port', label: 'Selected Port', icon: 'plug', kind: 'port', fallback: '',
      };
      const selectedPort = this.settingItem(portSetting);
      const basic = this.groupItem('Basic Configuration', 'basic', 'settings-gear', true);
      const advanced = this.groupItem('Advanced Configuration', 'advanced', 'tools', false);
      const portCount = this.ports.length + (port && !this.ports.some((item) => item.path === port) ? 1 : 0);
      const ports = this.groupItem(`Ports (${portCount})`, 'ports', 'radio-tower', true);
      return [connect, selectedPort, basic, advanced, ports];
    }

    if (element.group === 'basic') {
      return BASIC_SETTINGS.map((definition) => this.settingItem(definition));
    }
    if (element.group === 'advanced') {
      return ADVANCED_SETTINGS.map((definition) => this.settingItem(definition));
    }
    if (element.group === 'ports') {
      const selectedPort = vscode.workspace.getConfiguration('lynx.monitor').get<string>('port', '');
      const ports = [...this.ports];
      if (selectedPort && !ports.some((port) => port.path === selectedPort)) {
        ports.unshift({ path: selectedPort });
      }
      ports.sort((a, b) => Number(b.path === selectedPort) - Number(a.path === selectedPort));
      if (!ports.length) {
        const empty = new MonitorTreeItem(
          this.portError ? 'Port scan failed' : 'No serial ports detected',
          vscode.TreeItemCollapsibleState.None,
          'empty',
        );
        empty.description = this.portError || 'refresh or enter one manually';
        empty.iconPath = new vscode.ThemeIcon(this.portError ? 'error' : 'info');
        empty.command = { command: 'lynx.monitor.selectPort', title: 'Enter Serial Port' };
        return [empty];
      }
      return ports.map((port) => {
        const selected = port.path === selectedPort;
        const item = new MonitorTreeItem(
          port.path,
          vscode.TreeItemCollapsibleState.None,
          'port',
          undefined,
          port.path,
        );
        const hardware = port.manufacturer || formatUsbId(port.vendorId, port.productId);
        item.description = [selected && 'selected', hardware || (!this.ports.some((entry) => entry.path === port.path) ? 'not detected' : '')]
          .filter(Boolean).join(' · ');
        item.tooltip = [
          `Port: ${port.path}`,
          port.manufacturer && `Manufacturer: ${port.manufacturer}`,
          port.vendorId && `Vendor ID: ${port.vendorId}`,
          port.productId && `Product ID: ${port.productId}`,
          port.serialNumber && `Serial: ${port.serialNumber}`,
          selected && 'Selected monitor port',
          '',
          'Click to connect with the saved monitor configuration.',
        ].filter(Boolean).join('\n');
        item.iconPath = new vscode.ThemeIcon(
          selected ? 'check' : 'plug',
          selected ? new vscode.ThemeColor('charts.green') : undefined,
        );
        item.contextValue = 'monitor-port';
        item.command = {
          command: 'lynx.monitor.connectPort',
          title: 'Connect Serial Port',
          arguments: [port.path],
        };
        return item;
      });
    }
    return [];
  }

  async editSetting(item: MonitorTreeItem): Promise<void> {
    const definition = item.setting;
    if (!definition) { return; }
    if (definition.kind === 'port') {
      await vscode.commands.executeCommand('lynx.monitor.selectPort');
      return;
    }

    const config = vscode.workspace.getConfiguration('lynx.monitor');
    const current = config.get<string | number | boolean>(definition.key, definition.fallback);
    let next: string | number | boolean | undefined;
    if (definition.kind === 'baud') {
      const entered = await vscode.window.showInputBox({
        title: 'Serial Monitor Baud Rate',
        value: String(current),
        validateInput: (value) => /^\d+$/.test(value) && Number(value) > 0
          ? undefined : 'Enter a positive integer',
      });
      if (entered !== undefined) { next = Number(entered); }
    } else if (definition.kind === 'boolean') {
      const picked = await vscode.window.showQuickPick([
        { label: 'Enabled', value: true, description: current === true ? 'Current' : undefined },
        { label: 'Disabled', value: false, description: current === false ? 'Current' : undefined },
      ], { placeHolder: definition.label });
      next = picked?.value;
    } else {
      const picked = await vscode.window.showQuickPick(
        (definition.values || []).map((option) => ({
          ...option,
          description: option.value === current ? 'Current' : undefined,
        })),
        { placeHolder: definition.label },
      );
      next = picked?.value;
    }
    if (next !== undefined) {
      await config.update(definition.key, next, vscode.ConfigurationTarget.Global);
      this.refresh();
    }
  }

  async selectPort(): Promise<string | undefined> {
    const config = vscode.workspace.getConfiguration('lynx.monitor');
    const current = config.get<string>('port', '');
    const items = this.ports.map((port) => ({
      label: port.path,
      description: port.manufacturer || formatUsbId(port.vendorId, port.productId),
      value: port.path,
    }));
    items.push({ label: 'Enter port manually...', description: 'COM port or /dev path', value: '__manual__' });
    const picked = await vscode.window.showQuickPick(items, { placeHolder: 'Select default monitor port' });
    if (!picked) { return undefined; }
    let port = picked.value;
    if (port === '__manual__') {
      const entered = await vscode.window.showInputBox({
        title: 'Serial Monitor Port',
        value: current,
        placeHolder: process.platform === 'win32' ? 'COM5' : '/dev/ttyUSB0',
        validateInput: (value) => value.trim() ? undefined : 'A port is required',
      });
      if (!entered) { return undefined; }
      port = entered.trim();
    }
    await config.update('port', port, vscode.ConfigurationTarget.Global);
    this.refresh();
    return port;
  }

  private settingItem(definition: MonitorSettingDefinition): MonitorTreeItem {
    const config = vscode.workspace.getConfiguration('lynx.monitor');
    const value = config.get<string | number | boolean>(definition.key, definition.fallback);
    const item = new MonitorTreeItem(
      definition.label,
      vscode.TreeItemCollapsibleState.None,
      'setting',
      definition,
    );
    item.description = formatSettingValue(definition.key, value);
    item.tooltip = `Click to change ${definition.label.toLowerCase()}`;
    item.iconPath = new vscode.ThemeIcon(definition.icon);
    item.contextValue = 'monitor-setting';
    item.command = {
      command: 'lynx.monitor.editSetting',
      title: `Change ${definition.label}`,
      arguments: [item],
    };
    return item;
  }

  private groupItem(
    label: string,
    group: MonitorGroup,
    icon: string,
    expanded: boolean,
  ): MonitorTreeItem {
    const item = new MonitorTreeItem(
      label,
      expanded ? vscode.TreeItemCollapsibleState.Expanded : vscode.TreeItemCollapsibleState.Collapsed,
      'group',
      undefined,
      undefined,
      group,
    );
    item.iconPath = new vscode.ThemeIcon(icon);
    item.contextValue = `monitor-${group}`;
    return item;
  }
}

function formatSettingValue(key: string, value: string | number | boolean): string {
  if (typeof value === 'boolean') { return value ? 'enabled' : 'disabled'; }
  if (key === 'lineEnding') { return String(value).toUpperCase(); }
  if (key === 'flowControl') {
    return value === 'hardware' ? 'RTS/CTS' : value === 'software' ? 'XON/XOFF' : 'none';
  }
  if (key === 'receiveMode') { return value === 'hex' ? 'hexadecimal' : 'UTF-8 text'; }
  return String(value || 'not selected');
}

function formatUsbId(vendorId?: string, productId?: string): string {
  return [vendorId && `VID:${vendorId}`, productId && `PID:${productId}`].filter(Boolean).join(' ');
}

function titleCase(value: string): string {
  return value.charAt(0).toUpperCase() + value.slice(1);
}
