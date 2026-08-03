import * as vscode from 'vscode';

export interface DeviceEntry {
  id: number;
  deviceId?: number;
  chip?: string;
  raw: string;
}

/**
 * Tree item for a device in the Devices view.
 */
export class DeviceTreeItem extends vscode.TreeItem {
  constructor(public readonly device: DeviceEntry) {
    const label = device.chip
      ? `${device.chip} #${device.deviceId ?? device.id}`
      : `Device #${device.deviceId ?? device.id}`;
    super(label, vscode.TreeItemCollapsibleState.None);
    this.contextValue = 'device';
    this.description = 'connected';
    this.iconPath = new vscode.ThemeIcon('plug', new vscode.ThemeColor('charts.green'));
    this.tooltip = new vscode.MarkdownString([
      `**${label}**`,
      '',
      device.chip ? `- Chip: \`${device.chip}\`` : '',
      `- Device ID: \`${device.deviceId ?? device.id}\``,
      `- Backend: \`${device.raw}\``,
      '',
      'Use the inline actions to activate or reset this device.',
    ].filter(Boolean).join('\n'));
  }
}

/**
 * TreeDataProvider for the Devices view.
 */
export class DevicesTreeDataProvider implements vscode.TreeDataProvider<DeviceTreeItem> {
  private _onDidChangeTreeData = new vscode.EventEmitter<DeviceTreeItem | undefined>();
  readonly onDidChangeTreeData = this._onDidChangeTreeData.event;

  private devices: DeviceEntry[] = [];

  setDevices(devices: DeviceEntry[]): void {
    this.devices = devices;
    this._onDidChangeTreeData.fire(undefined);
  }

  getDevices(): DeviceEntry[] {
    return this.devices.map((device) => ({ ...device }));
  }

  refresh(): void {
    this._onDidChangeTreeData.fire(undefined);
  }

  getTreeItem(element: DeviceTreeItem): vscode.TreeItem {
    return element;
  }

  getChildren(element?: DeviceTreeItem): vscode.ProviderResult<DeviceTreeItem[]> {
    if (element) { return []; }
    return this.devices.map(d => new DeviceTreeItem(d));
  }

  getParent(_element: DeviceTreeItem): vscode.ProviderResult<DeviceTreeItem> {
    return null;
  }
}
