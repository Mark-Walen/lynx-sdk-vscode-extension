import * as vscode from 'vscode';
import { WorkspaceConfig, FlashImageConfig } from '../workspace/types';

export class FlashImageTreeItem extends vscode.TreeItem {
  constructor(
    public readonly projectKey: string,
    public readonly imageIndex: number,
    public readonly image: FlashImageConfig,
    selected: boolean,
  ) {
    super(image.file || `Image ${imageIndex + 1}`, vscode.TreeItemCollapsibleState.None);
    this.description = image.address;
    this.tooltip = `File: ${image.file}\nAddress: ${image.address}\nErase: ${image.erase ? 'yes' : 'no'}`;
    this.contextValue = 'flashImage';
    this.iconPath = new vscode.ThemeIcon(selected ? 'check' : (image.image !== null ? 'layers' : 'file-binary'));
    this.command = {
      command: 'lynx.flash.selectImage',
      title: 'Select Flash Image',
      arguments: [this],
    };
  }
}

class FlashProjectTreeItem extends vscode.TreeItem {
  constructor(public readonly projectKey: string, imageCount: number, active: boolean) {
    super(projectKey, vscode.TreeItemCollapsibleState.Expanded);
    this.description = `${imageCount} image${imageCount === 1 ? '' : 's'}${active ? ' · active' : ''}`;
    this.contextValue = 'flashProject';
    this.iconPath = new vscode.ThemeIcon(active ? 'flame' : 'folder-library');
  }
}

class FlashEmptyTreeItem extends vscode.TreeItem {
  constructor(label: string, description?: string) {
    super(label, vscode.TreeItemCollapsibleState.None);
    this.description = description;
    this.iconPath = new vscode.ThemeIcon('info');
  }
}

export class FlashTreeDataProvider implements vscode.TreeDataProvider<vscode.TreeItem> {
  private readonly changed = new vscode.EventEmitter<vscode.TreeItem | undefined>();
  readonly onDidChangeTreeData = this.changed.event;
  private workspace: WorkspaceConfig | null = null;
  private activeProject = '';
  private selected?: { projectKey: string; imageIndex: number };

  setWorkspace(workspace: WorkspaceConfig | null, activeProject = ''): void {
    this.workspace = workspace;
    this.activeProject = activeProject;
    this.changed.fire(undefined);
  }

  setActiveProject(projectKey: string): void {
    this.activeProject = projectKey;
    this.changed.fire(undefined);
  }

  refresh(): void { this.changed.fire(undefined); }
  selectImage(item: FlashImageTreeItem): void {
    this.selected = { projectKey: item.projectKey, imageIndex: item.imageIndex };
    this.changed.fire(undefined);
  }
  getSelectedImage(): { projectKey: string; imageIndex: number; image: FlashImageConfig } | undefined {
    if (!this.workspace || !this.selected) { return undefined; }
    const image = this.workspace.projects[this.selected.projectKey]?.flash.images[this.selected.imageIndex];
    return image ? { ...this.selected, image } : undefined;
  }
  getTreeItem(item: vscode.TreeItem): vscode.TreeItem { return item; }

  getChildren(element?: vscode.TreeItem): vscode.TreeItem[] {
    if (!this.workspace) { return [new FlashEmptyTreeItem('No Lynx workspace', 'Open a folder with lynx.yml')]; }
    if (!element) {
      return Object.entries(this.workspace.projects).map(([key, project]) =>
        new FlashProjectTreeItem(key, project.flash.images.length, key === this.activeProject));
    }
    if (element instanceof FlashProjectTreeItem) {
      const images = this.workspace.projects[element.projectKey]?.flash.images ?? [];
      if (!images.length) { return [new FlashEmptyTreeItem('Default build artifact', 'Resolved when flashing')]; }
      return images.map((image, index) => new FlashImageTreeItem(
        element.projectKey,
        index,
        image,
        this.selected?.projectKey === element.projectKey && this.selected.imageIndex === index,
      ));
    }
    return [];
  }

  getParent(): vscode.TreeItem | null { return null; }
}
