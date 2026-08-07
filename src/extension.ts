import * as vscode from 'vscode';
import * as path from 'path';
import { findProjectRoot, findManifest, loadLynxYml, updateLynxYmlEnvPython, updateLynxYmlDefaultProject, updateLynxYmlDefaultToolchain } from './workspace/parser';
import { WorkspaceConfig } from './workspace/types';
import { ProjectsTreeDataProvider } from './providers/projects';
import { DevicesTreeDataProvider } from './providers/devices';
import { SetupTreeProvider, DocKey, SetupNode, TOOL_META } from './providers/setup';
import { buildProject, configureProject, cleanProject, openMenuconfig, cancelBuild } from './build/commands';
import { flashWrite, flashErase } from './flash/commands';
import { listDevices, resetDevice, activateDevice } from './device/commands';
import { getBuildChannel, disposeOutputChannels } from './outputChannels';
import { flushDiagnostics, disposeDiagnosticCollection } from './diagnostics/gccMatcher';
import { createStatusBarItems, setProjectName, disposeStatusBarItems, refreshMonitorStatusBar } from './statusBar';
import { Disposables } from './disposables';
import { SnifferPanel } from './sniffer/panelProvider';
import { SnifferLauncherProvider } from './views/snifferLauncher';
import { ProjectDetailsPanel } from './views/projectDetailsPanel';
import { SetupOverviewPanel, SetupPanelTab } from './views/setupOverviewPanel';
import { FlashToolPanel } from './views/flashToolPanel';
import { FlashImageTreeItem, FlashTreeDataProvider } from './providers/flash';
import { MonitorTreeDataProvider, MonitorTreeItem } from './providers/monitor';
import { startMonitor } from './monitor/commands';
import { TerminalManager } from './terminal/manager';
import { getPythonExe, isBareCommand, resetPythonCache } from './build/python';
import { resolveConfig } from './workspace/resolver';

let workspace: WorkspaceConfig | null = null;
let projectsProvider: ProjectsTreeDataProvider;
let devicesProvider: DevicesTreeDataProvider;
let setupProvider: SetupTreeProvider;
let flashProvider: FlashTreeDataProvider;
let monitorProvider: MonitorTreeDataProvider;
let diagnosticsFlushTimer: ReturnType<typeof setInterval> | null = null;
let terminalManager: TerminalManager;
const disposables = new Disposables();

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  console.log('[lynx] Activating  extension');

  // Try to auto-detect workspace
  const rootDir = findProjectRoot();
  if (rootDir) {
    try {
      const manifestPath = findManifest(rootDir);
      workspace = loadLynxYml(manifestPath);
      console.log(`[lynx] Loaded workspace: ${workspace.name} (${Object.keys(workspace.projects).length} projects)`);
      await vscode.commands.executeCommand('setContext', 'lynx:workspaceLoaded', true);
    } catch (err) {
      console.error(`[lynx] Failed to load workspace: ${err}`);
      vscode.window.showWarningMessage(`Lynx: Failed to load workspace — ${err}`);
    }
  }

  // Create status bar items
  createStatusBarItems();
  disposables.push({ dispose: disposeStatusBarItems });

  // Set current project in status bar
  if (workspace) {
    const defaultProject = workspace.defaults.project || Object.keys(workspace.projects)[0] || '';
    setProjectName(defaultProject);
  }

  // Register tree data providers
  projectsProvider = new ProjectsTreeDataProvider();
  projectsProvider.setWorkspace(workspace);
  const projectsTree = vscode.window.createTreeView('lynx.projects', {
    treeDataProvider: projectsProvider,
    showCollapseAll: false,
  });
  disposables.push(projectsTree);

  // Setup view (host tools / toolchains health) - above Projects in the sidebar
  setupProvider = new SetupTreeProvider();
  setupProvider.setWorkspace(workspace);
  const setupTree = vscode.window.createTreeView('lynx.setup', {
    treeDataProvider: setupProvider,
    showCollapseAll: true,
  });
  disposables.push(setupTree);

  devicesProvider = new DevicesTreeDataProvider();
  const devicesTree = vscode.window.createTreeView('lynx.devices', {
    treeDataProvider: devicesProvider,
    showCollapseAll: false,
  });
  disposables.push(devicesTree);

  monitorProvider = new MonitorTreeDataProvider();
  const monitorTree = vscode.window.createTreeView('lynx.monitor', {
    treeDataProvider: monitorProvider,
    showCollapseAll: true,
  });
  disposables.push(monitorTree);

  // Register sniffer sidebar launcher (opens the full editor-area panel)
  const snifferLauncher = new SnifferLauncherProvider(context.extensionUri);
  const snifferLauncherView = vscode.window.registerWebviewViewProvider(
    SnifferLauncherProvider.viewType,
    snifferLauncher,
    { webviewOptions: { retainContextWhenHidden: true } }
  );
  disposables.push(snifferLauncherView);

  // Register the sniffer editor-panel serializer (restore across reloads)
  disposables.push(SnifferPanel.registerSerializer(context.extensionUri));

  // Native Flash tree: projects -> configured images.
  flashProvider = new FlashTreeDataProvider();
  flashProvider.setWorkspace(workspace, projectsProvider.getActiveProject());
  const flashTree = vscode.window.createTreeView('lynx.flashPanel', {
    treeDataProvider: flashProvider,
    showCollapseAll: true,
  });
  disposables.push(flashTree);

  // Diagnostics flush timer (every 200ms during build)
  diagnosticsFlushTimer = setInterval(() => flushDiagnostics(), 200);
  disposables.push({ dispose: () => { if (diagnosticsFlushTimer) { clearInterval(diagnosticsFlushTimer); diagnosticsFlushTimer = null; } } });

  // Watch lynx.yml for changes
  if (rootDir) {
    const watcher = vscode.workspace.createFileSystemWatcher(
      new vscode.RelativePattern(vscode.Uri.file(rootDir), '{lynx.yml,lynx.yaml}')
    );
    watcher.onDidChange(() => reloadWorkspace());
    watcher.onDidCreate(() => reloadWorkspace());
    disposables.push(watcher);
  }

  // Register commands
  terminalManager = new TerminalManager();
  registerCommands(context);

  // Check Python availability for Kconfig
  checkPythonAvailability();

  // Resolve python path conflicts (lynx.yml vs lynx.pythonPath) and mirror.
  syncPythonSetting();

  // Build on save (opt-in via lynx.buildOnSave, debounced)
  setupBuildOnSave();

  // Re-check host tools when a lynx.* path setting changes.
  disposables.push(
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration('lynx.monitor')) {
        monitorProvider.refresh();
        refreshMonitorStatusBar();
      }
      if (
        e.affectsConfiguration('lynx.pythonPath') ||
        e.affectsConfiguration('lynx.cmakePath') ||
        e.affectsConfiguration('lynx.cygwinPath') ||
        e.affectsConfiguration('lynx.toolchainPath')
      ) {
        resetPythonCache();
        setupProvider.refresh();
        SetupOverviewPanel.update(workspace, setupProvider.getToolStatuses());
      }
      if (e.affectsConfiguration('lynx.flash.backend')) {
        FlashToolPanel.notifyBackend();
      }
      if (e.affectsConfiguration('lynx.mcumgr')) {
        FlashToolPanel.notifyMcumgr();
      }
    })
  );

  console.log('[lynx] Extension activated');
}

let buildOnSaveTimer: ReturnType<typeof setTimeout> | null = null;

function setupBuildOnSave(): void {
  const listener = vscode.workspace.onDidSaveTextDocument((doc) => {
    if (!workspace) { return; }
    const cfg = vscode.workspace.getConfiguration('lynx');
    if (!cfg.get<boolean>('buildOnSave', false)) { return; }

    const fsPath = doc.uri.fsPath.toLowerCase();
    const src = workspace.sourceDir.toLowerCase();
    if (!fsPath.startsWith(src)) { return; }
    // Skip generated/build output to avoid feedback loops.
    if (fsPath.includes('cmake_builds') || fsPath.includes(`${path.sep}out${path.sep}`)) { return; }

    const debounce = cfg.get<number>('buildDebounceMs', 800);
    if (buildOnSaveTimer) { clearTimeout(buildOnSaveTimer); }
    buildOnSaveTimer = setTimeout(() => {
      buildOnSaveTimer = null;
      const proj = projectsProvider.getActiveProject();
      buildProject(workspace!, proj);
      projectsProvider.refresh();
    }, debounce);
  });
  disposables.push(listener);
}

function registerCommands(context: vscode.ExtensionContext): void {
  const cmd = (command: string, callback: (...args: any[]) => any) => {
    disposables.push(vscode.commands.registerCommand(command, callback));
  };

  // When a command is triggered from view/item/context, VSCode passes the
  // TreeItem as the first argument. Extract the project key from whatever we get.
  const resolveProjectName = (arg: unknown): string => {
    if (typeof arg === 'string') { return arg; }
    if (arg && typeof arg === 'object' && 'projectKey' in arg) {
      return String((arg as { projectKey: string }).projectKey);
    }
    return projectsProvider.getActiveProject();
  };

  // Device tree items pass a DeviceTreeItem; pull the numeric device id out of it.
  const resolveDeviceId = (arg: unknown): number | undefined => {
    if (typeof arg === 'number') { return arg; }
    if (arg && typeof arg === 'object' && 'device' in arg) {
      const dev = (arg as { device: { deviceId?: number; id: number } }).device;
      return dev.deviceId ?? dev.id;
    }
    return undefined;
  };

  // Build
  cmd('lynx.build', async (projectName?: string) => {
    if (!workspace) { return showNoWorkspace(); }
    await buildProject(workspace, resolveProjectName(projectName));
    projectsProvider.refresh();
  });

  cmd('lynx.configure', async (projectName?: string) => {
    if (!workspace) { return showNoWorkspace(); }
    await configureProject(workspace, resolveProjectName(projectName));
  });

  cmd('lynx.clean', async (projectName?: string) => {
    if (!workspace) { return showNoWorkspace(); }
    await cleanProject(workspace, resolveProjectName(projectName));
  });

  cmd('lynx.menuconfig', (projectName?: string) => {
    if (!workspace) { return showNoWorkspace(); }
    openMenuconfig(workspace, resolveProjectName(projectName), terminalManager);
  });

  // Flash
  cmd('lynx.flashWrite', async (projectName?: string) => {
    if (!workspace) { return showNoWorkspace(); }
    await flashWrite(workspace, resolveProjectName(projectName));
  });

  cmd('lynx.flashErase', async (options?: { projectName?: string; address?: string; size?: string }) => {
    if (!workspace) { return showNoWorkspace(); }
    const address = options?.address || await vscode.window.showInputBox({
      prompt: 'Flash erase start address',
      value: '0x00000000',
      placeHolder: '0x00000000',
    }) || '0x00000000';
    const size = options?.size || await vscode.window.showInputBox({
      prompt: 'Flash erase size',
      value: '64k',
      placeHolder: '64k',
    }) || '64k';
    await flashErase(workspace, options?.projectName || projectsProvider.getActiveProject(), address, size);
  });

  cmd('lynx.flashProtect', async (projectName?: string) => {
    vscode.window.showErrorMessage('Lynx: Flash protect requires BDT tool support');
  });

  cmd('lynx.flash.openPanel', () => {
    vscode.commands.executeCommand('lynx.flashPanel.focus');
  });

  cmd('lynx.flash.selectImage', (item?: FlashImageTreeItem) => {
    if (!item) { return; }
    flashProvider.selectImage(item);
    vscode.window.setStatusBarMessage(`Lynx: selected ${item.image.file} @ ${item.image.address}`, 3000);
  });

  cmd('lynx.flash.image', async (item?: FlashImageTreeItem) => {
    if (!item) { return; }
    await flashConfiguredImage(item.projectKey, item.image);
  });

  cmd('lynx.flash.selectedImage', async () => {
    const selected = flashProvider.getSelectedImage();
    if (!selected) {
      vscode.window.showInformationMessage('Lynx: Select an image in the Flash view first.');
      return;
    }
    await flashConfiguredImage(selected.projectKey, selected.image);
  });

  cmd('lynx.flash.refresh', () => flashProvider.refresh());

  cmd('lynx.flash.openTool', () => {
    if (!workspace) { return showNoWorkspace(); }
    // Sidebar Flash-tree button opens the tool on the OTA tab (the Flash tab
    // is still one click away).
    FlashToolPanel.show(workspace, 'ota');
  });

  // Device
  cmd('lynx.deviceList', async () => {
    if (!workspace) { return showNoWorkspace(); }
    const devices = await listDevices(workspace, projectsProvider.getActiveProject());
    devicesProvider.setDevices(devices);
  });

  cmd('lynx.deviceReset', async (arg?: unknown) => {
    if (!workspace) { return showNoWorkspace(); }
    await resetDevice(workspace, projectsProvider.getActiveProject(), resolveDeviceId(arg));
  });

  cmd('lynx.deviceActivate', async (arg?: unknown) => {
    if (!workspace) { return showNoWorkspace(); }
    await activateDevice(workspace, projectsProvider.getActiveProject(), resolveDeviceId(arg));
  });

  // Project selection
  cmd('lynx.project.open', async (arg?: unknown) => {
    if (!workspace) { return showNoWorkspace(); }
    const projectName = resolveProjectName(arg);
    await vscode.commands.executeCommand('lynx.selectProject', projectName);
    ProjectDetailsPanel.show(context.extensionUri, workspace, projectName);
  });

  cmd('lynx.selectProject', async (projectName?: string) => {
    if (!workspace) { return showNoWorkspace(); }
    if (!projectName) {
      const items = Object.keys(workspace.projects).map(key => ({
        label: key,
        description: workspace!.projects[key].target,
        detail: `${workspace!.projects[key].board} · ${workspace!.projects[key].toolchain}`,
      }));
      const picked = await vscode.window.showQuickPick(items, {
        placeHolder: 'Select a project',
        matchOnDescription: true,
      });
      if (!picked) { return; }
      projectName = picked.label;
    }
    projectsProvider.setActiveProject(projectName);
    flashProvider.setActiveProject(projectName);
    setProjectName(projectName);
    ProjectDetailsPanel.update(workspace, projectName);
    // Persist as defaults.project in lynx.yml/yaml.
    const root = findProjectRoot();
    if (root) {
      try {
        const manifest = findManifest(root);
        if (updateLynxYmlDefaultProject(manifest, projectName)) {
          vscode.window.showInformationMessage(`Lynx: default project set to '${projectName}' in ${path.basename(manifest)}`);
        }
      } catch (err) {
        vscode.window.showWarningMessage(`Lynx: could not persist default project - ${err}`);
      }
    }
  });

  cmd('lynx.selectWorkspace', async () => {
    const folders = await vscode.window.showOpenDialog({
      canSelectFolders: true,
      canSelectFiles: false,
      canSelectMany: false,
      openLabel: 'Select Lynx Workspace',
      title: 'Select folder containing lynx.yml',
    });
    if (!folders || folders.length === 0) { return; }
    const root = findProjectRoot(folders[0].fsPath);
    if (!root) {
      vscode.window.showErrorMessage('No lynx.yml or lynx.yaml found in the selected folder or its parents.');
      return;
    }
    reloadWorkspace();
  });

  cmd('lynx.refreshProjects', () => {
    reloadWorkspace();
  });

  cmd('lynx.showBuildOutput', () => {
    getBuildChannel().show(true);
  });

  // Setup view - documentation + health checks
  cmd('lynx.openSetupDoc', async (arg?: unknown) => {
    let key: DocKey;
    if (arg && typeof arg === 'object' && 'doc' in arg) {
      key = (arg as { doc: DocKey }).doc;
    } else if (typeof arg === 'string' && (arg === 'overview' || arg === 'host-tools' || arg === 'toolchains' || arg === 'settings')) {
      key = arg;
    } else {
      const pick = await vscode.window.showQuickPick(
        [
          { label: 'Overview', key: 'overview' as const },
          { label: 'Host Tools', key: 'host-tools' as const },
          { label: 'Toolchains', key: 'toolchains' as const },
          { label: 'Settings', key: 'settings' as const },
        ],
        { placeHolder: 'Open setup documentation' },
      );
      if (!pick) { return; }
      key = pick.key;
    }
    const uri = vscode.Uri.joinPath(context.extensionUri, 'docs', `${key}.md`);
    await vscode.commands.executeCommand('markdown.showPreview', uri);
  });

  cmd('lynx.openSetupSetting', async (setting?: string) => {
    await vscode.commands.executeCommand('workbench.action.openSettings', setting);
  });

  cmd('lynx.openSettings', async () => {
    await vscode.commands.executeCommand('workbench.action.openSettings', '@ext:telink.Lynx');
  });

  cmd('lynx.refreshSetup', () => {
    setupProvider.refresh();
    SetupOverviewPanel.update(workspace, setupProvider.getToolStatuses());
  });

  cmd('lynx.setup.openOverview', (tab?: SetupPanelTab) => {
    if (!workspace) { return showNoWorkspace(); }
    const selectedTab: SetupPanelTab = tab === 'host-tools' || tab === 'toolchains' ? tab : 'overview';
    SetupOverviewPanel.show(workspace, setupProvider.getToolStatuses(), selectedTab);
  });

  cmd('lynx.setup.selectToolchain', async (toolchainKey?: string) => {
    if (!workspace) { return showNoWorkspace(); }
    if (!toolchainKey || !workspace.toolchains[toolchainKey]) {
      vscode.window.showErrorMessage(`Lynx: Unknown toolchain '${toolchainKey || ''}'`);
      return;
    }
    const root = findProjectRoot();
    if (!root) { return showNoWorkspace(); }
    const manifest = findManifest(root);
    if (updateLynxYmlDefaultToolchain(manifest, toolchainKey)) {
      await reloadWorkspace();
      vscode.window.showInformationMessage(`Lynx: default toolchain set to '${toolchainKey}'`);
    }
  });

  // Host-tool actions: pick an existing path or install through its provider.
  cmd('lynx.setup.selectTool', async (node?: unknown) => {
    const key = (node as SetupNode | undefined)?.toolKey;
    if (!key) { return; }
    const meta = TOOL_META[key];
    if (!meta) { return; }
    const opts: vscode.OpenDialogOptions = meta.pickType === 'file'
      ? { canSelectFiles: true, canSelectFolders: false, canSelectMany: false, title: `Select ${meta.label} executable`, filters: { 'Executable': ['exe'] } }
      : { canSelectFiles: false, canSelectFolders: true, canSelectMany: false, title: `Select ${meta.label} bin folder` };
    const uris = await vscode.window.showOpenDialog(opts);
    if (!uris || uris.length === 0) { return; }
    const picked = uris[0].fsPath;
    // meta.setting is the full key (e.g. "lynx.pythonPath"); getConfiguration('lynx')
    // is already scoped to the lynx namespace, so strip the prefix to avoid
    // writing "lynx.lynx.pythonPath".
    const relKey = meta.setting.startsWith('lynx.') ? meta.setting.slice(5) : meta.setting;
    await vscode.workspace.getConfiguration('lynx').update(relKey, picked, vscode.ConfigurationTarget.Global);
    vscode.window.showInformationMessage(`Lynx: ${meta.setting} = ${picked}`);
    setupProvider.refresh();
    SetupOverviewPanel.update(workspace, setupProvider.getToolStatuses());
  });

  cmd('lynx.setup.installTool', (node?: unknown) => {
    const key = (node as SetupNode | undefined)?.toolKey;
    if (!key) { return; }
    const meta = TOOL_META[key];
    if (!meta) { return; }
    if (meta.pipPackage) {
      const pythonExe = getPythonExe(workspace);
      const { started } = terminalManager.executeCommand(
        'Lynx Setup',
        () => vscode.window.createTerminal({ name: 'Lynx Setup' }),
        pythonExe,
        ['-m', 'pip', 'install', meta.pipPackage],
      );
      if (!started) {
        vscode.window.showInformationMessage('Lynx: a setup command is already running.');
      }
      return;
    }
    if (!meta.wingetId) {
      vscode.window.showInformationMessage(`Lynx: ${meta.label} has no automatic installer. Use "Select Path" to point at an existing install.`);
      return;
    }
    const { terminal } = terminalManager.getOrCreate('Lynx Setup', () =>
      vscode.window.createTerminal({ name: 'Lynx Setup' })
    );
    terminal.show();
    terminal.sendText(`winget install --id ${meta.wingetId} -e --accept-source-agreements --accept-package-agreements`, true);
    if (meta.postInstallNote) {
      vscode.window.showInformationMessage(`Lynx: after install, reload the window then run: ${meta.postInstallNote}`);
    }
  });

  // Sniffer — opens the full editor-area Sniffer panel
  cmd('lynx.sniffer.open', () => {
    SnifferPanel.show(context.extensionUri);
  });
  cmd('lynx.sniffer.start', () => {
    SnifferPanel.show(context.extensionUri);
  });
  cmd('lynx.sniffer.stop', () => {
    SnifferPanel.show(context.extensionUri);
  });
  cmd('lynx.sniffer.export', () => {
    SnifferPanel.show(context.extensionUri);
  });

  // Monitor — opens serial monitor in VSCode terminal
  cmd('lynx.monitor.start', () => {
    startMonitor(terminalManager);
  });
  cmd('lynx.monitor.connectPort', async (port?: string) => {
    if (!port) { return; }
    await vscode.workspace.getConfiguration('lynx.monitor').update(
      'port',
      port,
      vscode.ConfigurationTarget.Global,
    );
    monitorProvider.refresh();
    await startMonitor(terminalManager, { port });
  });
  cmd('lynx.monitor.selectPort', async () => {
    await monitorProvider.selectPort();
  });
  cmd('lynx.monitor.editSetting', async (item?: MonitorTreeItem) => {
    if (item) { await monitorProvider.editSetting(item); }
  });
  cmd('lynx.monitor.refresh', async () => {
    await monitorProvider.refreshPorts();
  });
  const connectSelectedMonitor = async (): Promise<void> => {
    let port = vscode.workspace.getConfiguration('lynx.monitor').get<string>('port', '');
    if (!port) { port = await monitorProvider.selectPort() || ''; }
    if (port) { await startMonitor(terminalManager, { port }); }
  };
  cmd('lynx.monitor.connectSelected', connectSelectedMonitor);

  // ESP-IDF-style active-project pipeline: stop immediately on build/flash
  // failure, and only open Serial Monitor after firmware is deployed.
  cmd('lynx.buildFlashMonitor', async () => {
    if (!workspace) { return showNoWorkspace(); }
    const projectName = projectsProvider.getActiveProject();
    const built = await buildProject(workspace, projectName);
    projectsProvider.refresh();
    if (!built) { return; }
    const flashed = await flashWrite(workspace, projectName);
    if (!flashed) { return; }
    await connectSelectedMonitor();
  });
}

async function flashConfiguredImage(
  projectKey: string,
  image: { file: string; address: string },
): Promise<void> {
  if (!workspace) { return showNoWorkspace(); }
  const cfg = resolveConfig(workspace, projectKey);
  const file = image.file
    ? (path.isAbsolute(image.file) ? image.file : path.join(cfg.fullBuildDir, image.file))
    : undefined;
  await flashWrite(workspace, projectKey, { file, address: image.address });
}

async function reloadWorkspace(): Promise<void> {
  const rootDir = findProjectRoot();
  if (!rootDir) {
    workspace = null;
    projectsProvider.setWorkspace(null);
    setupProvider.setWorkspace(null);
    flashProvider.setWorkspace(null);
    await vscode.commands.executeCommand('setContext', 'lynx:workspaceLoaded', false);
    return;
  }

  try {
    const manifestPath = findManifest(rootDir);
    workspace = loadLynxYml(manifestPath);
    projectsProvider.setWorkspace(workspace);
    setupProvider.setWorkspace(workspace);
    flashProvider.setWorkspace(workspace, projectsProvider.getActiveProject());
    ProjectDetailsPanel.update(workspace, projectsProvider.getActiveProject());
    SetupOverviewPanel.update(workspace, setupProvider.getToolStatuses());
    await vscode.commands.executeCommand('setContext', 'lynx:workspaceLoaded', true);
    vscode.window.showInformationMessage(`Lynx: Reloaded workspace with ${Object.keys(workspace.projects).length} project(s)`);
    pythonConflictWarned = false;
    syncPythonSetting();
  } catch (err) {
    console.error(`[lynx] Failed to reload workspace: ${err}`);
    vscode.window.showErrorMessage(`Lynx: Failed to reload workspace — ${err}`);
  }
}

let pythonConflictWarned = false;

/**
 * Python path resolution (see docs/host-tools.md):
 *   - lynx.yml env.python is authoritative when present.
 *   - lynx.pythonPath setting overrides only when lynx.yml is absent.
 *   - If both are set and differ -> conflict: warn and let the user pick the
 *     winner, overwriting the loser (the setting, or lynx.yml/yaml).
 *   - When lynx.yml is set and the setting is empty, mirror lynx.yml into the
 *     setting for display.
 */
async function syncPythonSetting(): Promise<void> {
  if (!workspace) { return; }
  const ymlRaw = workspace.env.python?.trim();
  const cfg = vscode.workspace.getConfiguration('lynx');
  const settingRaw = cfg.get<string>('pythonPath', '').trim();
  // Normalize slashes (YAML has /, Windows picker gives \).
  const yml = ymlRaw ? ymlRaw.replace(/\\/g, '/') : '';
  const setting = settingRaw ? settingRaw.replace(/\\/g, '/') : '';

  if (yml && setting && setting !== yml) {
    if (pythonConflictWarned) { return; }
    pythonConflictWarned = true;
    const useYml = `Use lynx.yml (${yml})`;
    const useSetting = `Use setting (${setting})`;
    const pick = await vscode.window.showWarningMessage(
      `Lynx: Python path conflict - lynx.yml has "${yml}" but lynx.pythonPath is "${setting}". Which one should be used?`,
      useYml,
      useSetting,
    );
    if (pick === useYml) {
      await cfg.update('pythonPath', yml, vscode.ConfigurationTarget.Global);
    } else if (pick === useSetting) {
      const root = findProjectRoot();
      if (root) {
        const manifest = findManifest(root);
        if (updateLynxYmlEnvPython(manifest, setting)) {
          await reloadWorkspace();
        }
      }
    }
    return;
  }

  // Mirror lynx.yml into the setting when it is empty (rule 2).
  if (yml && !setting) {
    await cfg.update('pythonPath', yml, vscode.ConfigurationTarget.Global);
  }
  // When lynx.yml is absent, the setting (if any) is the override; otherwise
  // getPythonExe() falls back to the system env python. Nothing to write here.
}

function showNoWorkspace(): void {
  vscode.window.showWarningMessage(
    'No lynx.yml found. Open a  workspace or select one via "Lynx: Select Workspace".'
  );
}

async function checkPythonAvailability(): Promise<void> {
  try {
    // Use the SAME resolver the build path uses, so the warning is accurate.
    const pythonExe = getPythonExe(workspace);
    const { spawnSync } = await import('child_process');
    const result = spawnSync(pythonExe, ['-m', 'lynx_sdk.cli', '--version'], {
      shell: isBareCommand(pythonExe) && process.platform === 'win32',
      timeout: 5000,
      encoding: 'utf8',
    });
    if (result.status !== 0) {
      vscode.window.showWarningMessage(
        `Lynx CLI is not installed for Python (${pythonExe}). Menuconfig will be unavailable. Install with: ${pythonExe} -m pip install lynx-sdk`
      );
    }
  } catch {
    // Python not available — menuconfig and kconfig won't work
    vscode.window.showWarningMessage(
      'Lynx: Python 3 with the lynx-sdk package is required for menuconfig.'
    );
  }
}

export function deactivate(): void {
  console.log('[lynx] Deactivating  extension');
  cancelBuild();
  terminalManager?.disposeAll();
  disposables.dispose();
  disposeOutputChannels();
  disposeDiagnosticCollection();
  if (diagnosticsFlushTimer) {
    clearInterval(diagnosticsFlushTimer);
    diagnosticsFlushTimer = null;
  }
}
