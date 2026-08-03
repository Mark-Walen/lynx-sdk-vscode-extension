import * as vscode from 'vscode';
import { WorkspaceConfig, ProjectEntry } from '../workspace/types';

/**
 * Tree item for a project in the Projects view.
 */
export class ProjectTreeItem extends vscode.TreeItem {
  constructor(
    public readonly projectKey: string,
    public readonly project: ProjectEntry,
    public readonly isActive: boolean
  ) {
    super(projectKey, vscode.TreeItemCollapsibleState.None);
    this.contextValue = 'project';
    this.description = `${project.target} · ${project.board} · ${project.toolchain}`;
    this.tooltip = [
      `Target: ${project.target}`,
      `Board: ${project.board}`,
      `Toolchain: ${project.toolchain}`,
      `Backend: ${project.backend}`,
      `Build dir: ${project.buildDir}`,
      project.kconfig.prjConf ? `Config: ${project.kconfig.prjConf}` : '',
    ].filter(Boolean).join('\n');

    if (isActive) {
      this.iconPath = new vscode.ThemeIcon('circle-filled', new vscode.ThemeColor('charts.green'));
    } else {
      this.iconPath = new vscode.ThemeIcon('circle-outline');
    }

    // Click selects the project and opens its focused editor details card.
    this.command = {
      command: 'lynx.project.open',
      title: 'Open Project Details',
      arguments: [this],
    };
  }
}

/**
 * TreeDataProvider for the Projects view.
 */
export class ProjectsTreeDataProvider implements vscode.TreeDataProvider<vscode.TreeItem> {
  private _onDidChangeTreeData = new vscode.EventEmitter<vscode.TreeItem | undefined>();
  readonly onDidChangeTreeData = this._onDidChangeTreeData.event;

  private workspace: WorkspaceConfig | null = null;
  private activeProject: string = '';

  setWorkspace(workspace: WorkspaceConfig | null): void {
    this.workspace = workspace;
    if (workspace) {
      this.activeProject = workspace.defaults.project || Object.keys(workspace.projects)[0] || '';
    }
    this._onDidChangeTreeData.fire(undefined);
  }

  setActiveProject(projectKey: string): void {
    this.activeProject = projectKey;
    this._onDidChangeTreeData.fire(undefined);
  }

  getActiveProject(): string {
    return this.activeProject;
  }

  getWorkspace(): WorkspaceConfig | null {
    return this.workspace;
  }

  refresh(): void {
    this._onDidChangeTreeData.fire(undefined);
  }

  getTreeItem(element: vscode.TreeItem): vscode.TreeItem {
    return element;
  }

  getChildren(element?: vscode.TreeItem): vscode.ProviderResult<vscode.TreeItem[]> {
    if (element) { return []; } // No children

    if (!this.workspace) {
      return [];
    }

    const items: ProjectTreeItem[] = [];
    for (const [key, project] of Object.entries(this.workspace.projects)) {
      items.push(new ProjectTreeItem(key, project, key === this.activeProject));
    }
    return items;
  }

  getParent(_element: vscode.TreeItem): vscode.ProviderResult<vscode.TreeItem> {
    return null;
  }
}
