import * as path from 'path';
import * as fs from 'fs';
import * as vscode from 'vscode';
import { ResolvedConfig, WorkspaceConfig } from '../workspace/types';
import { resolveConfig, applyBuildOverrides } from '../workspace/resolver';
import { generateCmakeArgs, generateBuildArgs, resolveGenerator, isConfigured } from './cmake';
import { generateKconfig, menuconfigCommand } from './kconfig';
import { streamSpawn } from './executor';
import { getBuildChannel } from '../outputChannels';
import { getDiagnosticCollection, clearDiagnostics, addDiagnosticFromLine } from '../diagnostics/gccMatcher';
import { setBuildState } from '../statusBar';
import { TerminalManager } from '../terminal/manager';
import { stripAnsi } from './ansi';

let activeBuildAbort: AbortController | null = null;

/**
 * Cancel any running build.
 */
export async function cancelBuild(): Promise<void> {
  if (activeBuildAbort) {
    activeBuildAbort.abort();
    activeBuildAbort = null;
  }
}

/**
 * Execute a full build: kconfig → cmake configure → cmake build.
 */
export async function buildProject(
  workspace: WorkspaceConfig,
  projectName?: string,
  overrides?: {
    target?: string;
    generator?: string;
    profile?: string;
    defines?: string[];
    forceConfigure?: boolean;
  }
): Promise<boolean> {
  const cfg = resolveConfig(workspace, projectName);
  applyBuildOverrides(cfg, {
    target: overrides?.target,
    generator: overrides?.generator,
    profile: overrides?.profile,
    defines: overrides?.defines,
  });

  const buildDir = cfg.fullBuildDir;
  const generator = resolveGenerator(cfg, overrides?.generator);
  const channel = getBuildChannel();
  const diagnostics = getDiagnosticCollection();

  // Cancel any running build
  await cancelBuild();
  const abortController = new AbortController();
  activeBuildAbort = abortController;

  // Clear before reveal so stale content never flashes before being cleared.
  channel.clear();
  // Show build channel
  if (vscode.workspace.getConfiguration('lynx').get<boolean>('showBuildOutputOnStart', true)) {
    channel.show(true);
  }

  // Clear previous diagnostics
  clearDiagnostics();

  // Set build state
  setBuildState('building');

  const onOutput = (raw: string) => {
    const line = stripAnsi(raw);
    channel.appendLine(line);
    addDiagnosticFromLine(line, cfg.sourceDir);
  };

  try {
    // Step 1: Kconfig
    channel.appendLine(`[lynx] === Kconfig: ${cfg.projectKey} ===`);
    await generateKconfig(cfg, buildDir, overrides?.forceConfigure ?? false, onOutput);

    // Step 2: CMake configure
    const cmakeExe = cfg.workspace.cmake.path
      ? path.resolve(cfg.cmakePath) : 'cmake';
    const needsConfigure = (overrides?.forceConfigure ?? false) || !isConfigured(buildDir);
    if (needsConfigure) {
      channel.appendLine(`[lynx] === CMake Configure: ${cfg.projectKey} ===`);
      channel.appendLine(`[lynx] Generator: ${generator}`);

      const cmakeArgs = generateCmakeArgs(cfg, buildDir, generator);
      channel.appendLine(`[lynx] $ ${cmakeExe} ${cmakeArgs.join(' ')}`);

      const configureResult = await streamSpawn(
        cmakeExe,
        cmakeArgs,
        { cwd: buildDir, extraPath: cfg.cygwinPath || undefined },
        onOutput,
        onOutput,
        abortController.signal
      );

      if (configureResult.cancelled) {
        channel.appendLine('[lynx] Build cancelled');
        setBuildState('idle');
        return false;
      }
      if (configureResult.exitCode !== 0) {
        channel.appendLine(`[lynx] CMake configuration failed (exit code ${configureResult.exitCode})`);
        setBuildState('failed');
        vscode.window.showErrorMessage(`Lynx: CMake configuration failed for ${cfg.projectKey}`);
        return false;
      }
    } else {
      channel.appendLine(`[lynx] CMake already configured, skipping (use --configure to force)`);
    }

    // Step 3: CMake build
    channel.appendLine(`[lynx] === Build: ${cfg.projectKey} (target: ${cfg.resolvedTarget}) ===`);

    const buildArgs = generateBuildArgs(buildDir, cfg.resolvedTarget, generator);
    channel.appendLine(`[lynx] $ ${cmakeExe} ${buildArgs.join(' ')}`);

    const buildResult = await streamSpawn(
      cmakeExe,
      buildArgs,
      { cwd: buildDir, extraPath: cfg.cygwinPath || undefined },
      onOutput,
      onOutput,
      abortController.signal
    );

    if (buildResult.cancelled) {
      channel.appendLine('[lynx] Build cancelled');
      setBuildState('idle');
      return false;
    }
    if (buildResult.exitCode !== 0) {
      channel.appendLine(`[lynx] Build failed (exit code ${buildResult.exitCode})`);
      setBuildState('failed');
      vscode.window.showErrorMessage(`Lynx: Build failed for ${cfg.projectKey}`);
      return false;
    }

    channel.appendLine(`[lynx] Build completed successfully: ${cfg.resolvedTarget}`);
    setBuildState('success');
    vscode.window.showInformationMessage(`Lynx: Build succeeded — ${cfg.projectKey}`);
    return true;
  } catch (err) {
    channel.appendLine(`[lynx] Build error: ${err}`);
    setBuildState('failed');
    vscode.window.showErrorMessage(`Lynx: Build error — ${err}`);
    return false;
  } finally {
    activeBuildAbort = null;
  }
}

/**
 * Configure only (Kconfig + CMake configure, no build).
 */
export async function configureProject(
  workspace: WorkspaceConfig,
  projectName?: string,
  generator?: string
): Promise<void> {
  const cfg = resolveConfig(workspace, projectName);
  const buildDir = cfg.fullBuildDir;
  const gen = resolveGenerator(cfg, generator);
  const channel = getBuildChannel();

  channel.show(true);
  channel.appendLine(`[lynx] === Configure: ${cfg.projectKey} ===`);
  channel.appendLine(`[lynx] Generator: ${gen}`);

  const onOutput = (raw: string) => channel.appendLine(stripAnsi(raw));

  try {
    // Kconfig
    await generateKconfig(cfg, buildDir, true, onOutput);

    // CMake configure
    const cmakeExe = cfg.workspace.cmake.path ? path.resolve(cfg.cmakePath) : 'cmake';
    const cmakeArgs = generateCmakeArgs(cfg, buildDir, gen);
    channel.appendLine(`[lynx] $ ${cmakeExe} ${cmakeArgs.join(' ')}`);

    const result = await streamSpawn(
      cmakeExe, cmakeArgs,
      { cwd: buildDir, extraPath: cfg.cygwinPath || undefined },
      onOutput, onOutput
    );

    if (result.exitCode !== 0) {
      channel.appendLine(`[lynx] Configure failed (exit code ${result.exitCode})`);
      vscode.window.showErrorMessage(`Lynx: Configure failed for ${cfg.projectKey}`);
    } else {
      channel.appendLine('[lynx] Configure completed');
      vscode.window.showInformationMessage(`Lynx: Configure succeeded — ${cfg.projectKey}`);
    }
  } catch (err) {
    channel.appendLine(`[lynx] Configure error: ${err}`);
    vscode.window.showErrorMessage(`Lynx: Configure error — ${err}`);
  }
}

/**
 * Clean the build directory.
 */
export async function cleanProject(
  workspace: WorkspaceConfig,
  projectName?: string
): Promise<void> {
  const cfg = resolveConfig(workspace, projectName);
  const buildDir = cfg.fullBuildDir;

  if (!fs.existsSync(buildDir)) {
    vscode.window.showInformationMessage(`Lynx: Build directory not found for ${cfg.projectKey}`);
    return;
  }

  const answer = await vscode.window.showWarningMessage(
    `Delete build directory for ${cfg.projectKey}?\n${buildDir}`,
    { modal: true },
    'Delete'
  );
  if (answer !== 'Delete') { return; }

  try {
    fs.rmSync(buildDir, { recursive: true, force: true });
    vscode.window.showInformationMessage(`Lynx: Cleaned ${cfg.projectKey}`);
  } catch (err) {
    vscode.window.showErrorMessage(`Lynx: Failed to clean build directory — ${err}`);
  }
}

/**
 * Open menuconfig in a VSCode terminal.
 */
export function openMenuconfig(
  workspace: WorkspaceConfig,
  projectName: string | undefined,
  terminalManager: TerminalManager
): void {
  const cfg = resolveConfig(workspace, projectName);
  const name = `Lynx Menuconfig: ${cfg.projectKey}`;
  const { command, args } = menuconfigCommand(cfg);

    const { started } = terminalManager.executeCommand(name, () =>
      vscode.window.createTerminal({
        name,
        cwd: cfg.workspace.sourceDir,
      }),
      command,
      args,
  );

  // Re-run after a prior menuconfig exits; never type over an active TUI.
  if (!started) {
    vscode.window.showInformationMessage(`Lynx: Menuconfig is already running for ${cfg.projectKey}`);
  }
}
