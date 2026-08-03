import * as path from 'path';
import * as vscode from 'vscode';
import {
  WorkspaceConfig,
  ProjectEntry,
  ToolchainEntry,
  BackendEntry,
  BoardEntry,
  ResolvedConfig,
} from './types';
import { expandPath } from './parser';

/**
 * Resolve a project config — picks toolchain, backend, board from defaults + project.
 * Mirrors workspace.py:resolve().
 */
export function resolveConfig(
  workspace: WorkspaceConfig,
  projectName?: string,
  overrides?: { toolchain?: string; backend?: string; board?: string }
): ResolvedConfig {
  const key = projectName || workspace.defaults.project || Object.keys(workspace.projects)[0];
  if (!key) {
    throw new Error('No project specified and no default configured in lynx.yml');
  }

  const project = workspace.projects[key];
  if (!project) {
    const available = Object.keys(workspace.projects).sort().join(', ');
    throw new Error(`Project '${key}' not found in lynx.yml. Available: ${available}`);
  }

  // Resolve toolchain
  const toolchainKey =
    overrides?.toolchain ||
    process.env.LYNX_TOOLCHAIN ||
    project.toolchain ||
    workspace.defaults.toolchain;
  if (!toolchainKey || !workspace.toolchains[toolchainKey]) {
    throw new Error(`Toolchain '${toolchainKey}' not found in lynx.yml`);
  }
  const toolchain = workspace.toolchains[toolchainKey];

  // Resolve backend
  const backendKey =
    overrides?.backend ||
    process.env.LYNX_BACKEND ||
    project.backend ||
    workspace.defaults.backend;
  if (!backendKey || !workspace.backends[backendKey]) {
    throw new Error(`Backend '${backendKey}' not found in lynx.yml`);
  }
  const backend = workspace.backends[backendKey];

  // Resolve board
  const boardKey = project.board;
  if (!boardKey || !workspace.boards[boardKey]) {
    throw new Error(`Board '${boardKey}' not found in lynx.yml`);
  }
  const board = workspace.boards[boardKey];

  // Compute paths (mirrors ResolvedConfig properties in workspace.py)
  const sourceDir = project.sourceDir
    ? expandPath(project.sourceDir, workspace.sourceDir)
    : workspace.sourceDir;
  const buildDir = expandPath(project.buildDir, workspace.sourceDir);

  const toolchainSlug = toolchain.name.toUpperCase().replace(/ /g, '_').replace(/\./g, '_');
  const nameUpper = key.toUpperCase().replace(/-/g, '_');
  const fullBuildDir = path.join(buildDir, nameUpper, toolchainSlug);

  // VSCode settings override lynx.yml paths (empty setting = use lynx.yml).
  const settings = vscode.workspace.getConfiguration('lynx');
  const cmakeSetting = settings.get<string>('cmakePath', '');
  const cygwinSetting = settings.get<string>('cygwinPath', '');
  const toolchainSetting = settings.get<string>('toolchainPath', '');

  const cmakePath = cmakeSetting
    ? expandPath(cmakeSetting, workspace.sourceDir)
    : (workspace.cmake.path ? expandPath(workspace.cmake.path, workspace.sourceDir) : 'cmake');
  const cygwinPath = cygwinSetting
    ? expandPath(cygwinSetting, workspace.sourceDir)
    : (workspace.env.cygwin ? expandPath(workspace.env.cygwin, workspace.sourceDir) : '');
  const toolchainPath = toolchainSetting
    ? expandPath(toolchainSetting, workspace.sourceDir)
    : expandPath(toolchain.path, workspace.sourceDir);
  const lynxBaseDir = expandPath(workspace.lynxBase, workspace.sourceDir);

  // Merge defines: shared < project < extra
  const mergedDefines: Record<string, string | number | boolean> = {
    ...workspace.cmake.sharedDefines,
    ...project.cmake.defines,
  };

  const resolvedTarget = project.target;

  return {
    project,
    projectKey: key,
    toolchain,
    toolchainKey,
    board,
    backend,
    backendKey,
    workspace,
    sourceDir,
    buildDir,
    fullBuildDir,
    cmakePath,
    cygwinPath,
    toolchainPath,
    lynxBaseDir,
    mergedDefines,
    resolvedTarget,
    cmakeGenerator: '',
    buildTarget: '',
    buildProfile: '',
    skipCmakeJson: true,
    extraDefines: {},
  };
}

/**
 * Apply CLI/env overrides to a ResolvedConfig.
 * Mirrors workspace.py:apply_build_overrides().
 */
export function applyBuildOverrides(
  cfg: ResolvedConfig,
  overrides: {
    target?: string;
    profile?: string;
    defines?: string[];
    skipCmakeJson?: boolean;
    generator?: string;
  }
): void {
  // Env overrides
  if (process.env.LYNX_BUILD_TARGET) {
    cfg.buildTarget = process.env.LYNX_BUILD_TARGET;
  }
  if (process.env.LYNX_BUILD_DIR) {
    cfg.project.buildDir = process.env.LYNX_BUILD_DIR;
  }
  if (process.env.LYNX_BUILD_PROFILE) {
    cfg.buildProfile = process.env.LYNX_BUILD_PROFILE;
  }
  if (process.env.LYNX_CMAKE_GENERATOR) {
    cfg.cmakeGenerator = process.env.LYNX_CMAKE_GENERATOR;
  }
  if (process.env.LYNX_REQUIRE_CMAKE_JSON === '1' || process.env.LYNX_REQUIRE_CMAKE_JSON === 'true') {
    cfg.skipCmakeJson = false;
  }

  // CLI overrides (take precedence)
  if (overrides.target) { cfg.buildTarget = overrides.target; }
  if (overrides.profile) { cfg.buildProfile = overrides.profile; }
  if (overrides.skipCmakeJson !== undefined) { cfg.skipCmakeJson = overrides.skipCmakeJson; }
  if (overrides.generator) { cfg.cmakeGenerator = overrides.generator; }
  if (overrides.defines) {
    for (const d of overrides.defines) {
      const eqIdx = d.indexOf('=');
      if (eqIdx < 0) {
        console.warn(`[lynx] Ignoring invalid --define: ${d} (expected KEY=VALUE)`);
        continue;
      }
      const key = d.slice(0, eqIdx);
      const val = d.slice(eqIdx + 1);
      cfg.extraDefines[key] = val;
    }
  }
}
