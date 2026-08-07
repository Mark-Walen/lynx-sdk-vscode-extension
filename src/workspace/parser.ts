import * as fs from 'fs';
import * as path from 'path';
import * as yaml from 'js-yaml';
import * as vscode from 'vscode';
import {
  WorkspaceConfig,
  DefaultsConfig,
  ToolchainEntry,
  WorkspaceCmakeConfig,
  EnvConfig,
  BackendEntry,
  BoardEntry,
  ProjectEntry,
  ProjectCmakeConfig,
  ProjectKconfigConfig,
  ProjectFlashConfig,
  FlashImageConfig,
  FlashActionConfig,
} from './types';

/**
 * Walk up from startDir looking for lynx.yml or lynx.yaml.
 * Same logic as workspace.py:find_project_root().
 */
export function findProjectRoot(startDir?: string): string | undefined {
  let candidate = path.resolve(startDir || vscode.workspace.workspaceFolders?.[0]?.uri.fsPath || process.cwd());
  for (let i = 0; i < 20; i++) {
    if (fs.existsSync(path.join(candidate, 'lynx.yml')) || fs.existsSync(path.join(candidate, 'lynx.yaml'))) {
      return candidate;
    }
    const parent = path.dirname(candidate);
    if (parent === candidate) { break; }
    candidate = parent;
  }
  return undefined;
}

/**
 * Find the manifest file (lynx.yml or lynx.yaml) in the project root.
 */
export function findManifest(root: string): string {
  const yml = path.join(root, 'lynx.yml');
  if (fs.existsSync(yml)) { return yml; }
  const yamlFile = path.join(root, 'lynx.yaml');
  if (fs.existsSync(yamlFile)) { return yamlFile; }
  throw new Error(`lynx.yml or lynx.yaml not found in ${root}`);
}

/**
 * Update the `project:` value under the `defaults:` block of a lynx.yml/yaml
 * manifest. Used to persist the active project selection. Returns true only if
 * the file was actually changed.
 */
export function updateLynxYmlDefaultProject(manifestPath: string, projectKey: string): boolean {
  const text = fs.readFileSync(manifestPath, 'utf8');
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const lines = text.split(/\r?\n/);
  let inDefaults = false;
  let found = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^defaults:\s*$/.test(line)) { inDefaults = true; continue; }
    if (!inDefaults) { continue; }
    if (line.trim() && !line.startsWith(' ') && !line.startsWith('\t') && !line.trim().startsWith('#')) { inDefaults = false; continue; }
    const m = line.match(/^(\s*)project:\s*.*$/);
    if (m) {
      const newVal = `${m[1]}project: ${projectKey}`;
      if (lines[i] === newVal) { return false; }
      lines[i] = newVal;
      found = true;
      break;
    }
  }
  if (!found) { return false; }
  fs.writeFileSync(manifestPath, lines.join(eol), 'utf8');
  return true;
}

/** Update the `toolchain:` value under the manifest's `defaults:` block. */
export function updateLynxYmlDefaultToolchain(manifestPath: string, toolchainKey: string): boolean {
  const text = fs.readFileSync(manifestPath, 'utf8');
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const lines = text.split(/\r?\n/);
  let inDefaults = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^defaults:\s*$/.test(line)) { inDefaults = true; continue; }
    if (!inDefaults) { continue; }
    if (line.trim() && !line.startsWith(' ') && !line.startsWith('\t') && !line.trim().startsWith('#')) {
      break;
    }
    const match = line.match(/^(\s*)toolchain:\s*.*$/);
    if (match) {
      const newValue = `${match[1]}toolchain: ${toolchainKey}`;
      if (lines[i] === newValue) { return false; }
      lines[i] = newValue;
      fs.writeFileSync(manifestPath, lines.join(eol), 'utf8');
      return true;
    }
  }
  return false;
}

/**
 * Update the `python:` value under the `env:` block of a lynx.yml/yaml manifest.
 * Used to resolve a python-path conflict by writing the chosen value back to
 * the project file. Returns true if the line was found and updated.
 */
export function updateLynxYmlEnvPython(manifestPath: string, newValue: string): boolean {
  const text = fs.readFileSync(manifestPath, 'utf8');
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const lines = text.split(/\r?\n/);
  let inEnv = false;
  let found = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^env:\s*$/.test(line)) { inEnv = true; continue; }
    if (!inEnv) { continue; }
    // env block ends at a non-blank, non-comment line that isn't indented
    if (line.trim() && !line.startsWith(' ') && !line.startsWith('\t') && !line.trim().startsWith('#')) { inEnv = false; continue; }
    const m = line.match(/^(\s*)python:\s*.*$/);
    if (m) {
      const v = newValue.replace(/\\/g, '/').replace(/'/g, "''");
      lines[i] = `${m[1]}python: '${v}'`;
      found = true;
      break;
    }
  }
  if (!found) { return false; }
  fs.writeFileSync(manifestPath, lines.join(eol), 'utf8');
  return true;
}

/**
 * Expand a path that may contain ~ or be relative.
 * Mirrors workspace.py:_expand_path().
 */
export function expandPath(p: string, base: string): string {
  if (p.startsWith('~')) {
    const home = process.env.HOME || process.env.USERPROFILE || '';
    p = path.join(home, p.slice(1));
  }
  if (!path.isAbsolute(p)) {
    p = path.resolve(base, p);
  }
  return p;
}

/**
 * Parse a size string like "512k", "1M", "0x10000", "4096".
 */
export function parseSize(s: string): number {
  s = s.trim().toLowerCase();
  if (s.endsWith('k')) { return parseInt(s.slice(0, -1), 10) * 1024; }
  if (s.endsWith('m')) { return parseInt(s.slice(0, -1), 10) * 1024 * 1024; }
  if (s.startsWith('0x')) { return parseInt(s, 16); }
  return parseInt(s, 10);
}

/**
 * Parse a hex address string like "0x00010000".
 */
export function parseAddress(s: string): number {
  s = s.trim().toLowerCase();
  if (s.startsWith('0x')) { return parseInt(s, 16); }
  return parseInt(s, 10);
}

function parseProjectEntry(raw: Record<string, unknown>): ProjectEntry {
  const cmakeRaw = (raw.cmake as Record<string, unknown>) || {};
  const kconfigRaw = (raw.kconfig as Record<string, unknown>) || {};
  const flashRaw = (raw.flash as Record<string, unknown>) || {};

  const flashImages: FlashImageConfig[] = ((flashRaw.images as Array<Record<string, unknown>>) || []).map(img => ({
    file: String(img.file || ''),
    address: String(img.address || ''),
    slot: img.slot != null ? Number(img.slot) : null,
    image: img.image != null ? Number(img.image) : null,
    erase: img.erase !== false,
  }));

  const preFlash: FlashActionConfig[] = ((flashRaw.pre_flash as Array<Record<string, unknown>>) || []).map(act => ({
    type: String(act.type || ''),
    options: (act.options as Record<string, string | number | boolean>) || {},
  }));

  const postFlash: FlashActionConfig[] = ((flashRaw.post_flash as Array<Record<string, unknown>>) || []).map(act => ({
    type: String(act.type || ''),
    options: (act.options as Record<string, string | number | boolean>) || {},
  }));

  return {
    sourceDir: String(raw.source_dir || ''),
    buildDir: String(raw.build_dir || 'cmake_builds'),
    target: String(raw.target || ''),
    board: String(raw.board || ''),
    backend: String(raw.backend || ''),
    toolchain: String(raw.toolchain || ''),
    cmakeJsonName: String(raw.cmake_json_name || ''),
    cmake: {
      defines: (cmakeRaw.defines as Record<string, string | number | boolean>) || {},
    } as ProjectCmakeConfig,
    kconfig: {
      file: String(kconfigRaw.file || ''),
      default: String(kconfigRaw.default || ''),
      prjConf: String(kconfigRaw.prj_conf || ''),
    } as ProjectKconfigConfig,
    flash: {
      strategy: String(flashRaw.strategy || ''),
      images: flashImages,
      preFlash,
      postFlash,
      autoActivate: Boolean(flashRaw.auto_activate),
      autoUnlock: Boolean(flashRaw.auto_unlock),
      autoReset: Boolean(flashRaw.auto_reset),
    } as ProjectFlashConfig,
  };
}

function loadProjectEntries(sourceDir: string, data: Record<string, unknown>): Record<string, ProjectEntry> {
  const projects: Record<string, ProjectEntry> = {};

  // Load project_files first
  const projectFiles = (data.project_files as string[]) || [];
  for (const pf of projectFiles) {
    const pfPath = expandPath(pf, sourceDir);
    if (!fs.existsSync(pfPath)) {
      throw new Error(`Project file not found: ${pfPath}`);
    }
    const fileData = yaml.load(fs.readFileSync(pfPath, 'utf8')) as Record<string, Record<string, unknown>> || {};
    for (const [key, value] of Object.entries(fileData)) {
      if (projects[key]) {
        throw new Error(`Duplicate project '${key}' in project_files`);
      }
      projects[key] = parseProjectEntry(value || {});
    }
  }

  // Load inline projects (merge in, duplicates are fatal)
  const inlineProjects = (data.projects as Record<string, Record<string, unknown>>) || {};
  for (const [key, value] of Object.entries(inlineProjects)) {
    if (projects[key]) {
      throw new Error(`Duplicate project '${key}' in lynx.yml projects`);
    }
    projects[key] = parseProjectEntry(value || {});
  }

  return projects;
}

/**
 * Load and parse lynx.yml into a WorkspaceConfig.
 * Mirrors workspace.py:load_lynx_yml().
 */
export function loadLynxYml(manifestPath: string): WorkspaceConfig {
  const sourceDir = path.dirname(path.resolve(manifestPath));
  const raw = yaml.load(fs.readFileSync(manifestPath, 'utf8')) as Record<string, unknown> || {};

  // Resolve lynx_base
  const lynxBase = process.env.LYNX_BASE || String(raw.lynx_base || '.');

  // Defaults
  const defaultsRaw = (raw.defaults as Record<string, string>) || {};
  const defaults: DefaultsConfig = {
    project: defaultsRaw.project || '',
    backend: defaultsRaw.backend || '',
    toolchain: defaultsRaw.toolchain || '',
  };

  // Toolchains
  const toolchains: Record<string, ToolchainEntry> = {};
  for (const [key, tc] of Object.entries((raw.toolchains as Record<string, Record<string, string>>) || {})) {
    toolchains[key] = {
      name: tc.name || '',
      path: tc.path || '',
      arch: tc.arch || '',
      vendor: tc.vendor || '',
    };
  }

  // CMake config
  const cmakeRaw = (raw.cmake as Record<string, unknown>) || {};
  const cmake: WorkspaceCmakeConfig = {
    path: String(cmakeRaw.path || ''),
    defaultGenerator: String(cmakeRaw.default_generator || ''),
    sharedDefines: (cmakeRaw.shared_defines as Record<string, string | number | boolean>) || {},
  };

  // Env config. python must mirror the YAML truth: leave it '' when not
  // declared so getPythonExe() falls back to the lynx.pythonPath setting (or
  // 'python3'), and syncPythonSetting() never sees an injected default that
  // collides with the setting. (Was `|| 'python3'` - that produced spurious
  // "Python path conflict" warnings for workspaces that omit env.python.)
  const envRaw = (raw.env as Record<string, string>) || {};
  const env: EnvConfig = {
    cygwin: envRaw.cygwin || '',
    python: envRaw.python || '',
  };

  // Backends
  const backends: Record<string, BackendEntry> = {};
  for (const [key, be] of Object.entries((raw.backends as Record<string, Record<string, unknown>>) || {})) {
    backends[key] = {
      type: String(be.type || ''),
      executable: String(be.executable || ''),
      mode: String(be.mode || ''),
      defaultDeviceId: Number(be.default_device_id || 1),
      capabilities: (be.capabilities as string[]) || [],
      transport: String(be.transport || ''),
      tool: String(be.tool || ''),
    };
  }

  // Boards
  const boards: Record<string, BoardEntry> = {};
  for (const [key, bd] of Object.entries((raw.boards as Record<string, Record<string, unknown>>) || {})) {
    boards[key] = {
      chip: String(bd.chip || ''),
      flashStart: String(bd.flash_start || '0x0000'),
      flashSize: String(bd.flash_size || '512k'),
      sectorSize: Number(bd.sector_size || 4096),
      vendor: String(bd.vendor || ''),
    };
  }

  // Projects
  const projects = loadProjectEntries(sourceDir, raw);

  return {
    name: String(raw.name || ''),
    sourceDir,
    lynxBase,
    defaults,
    toolchains,
    cmake,
    env,
    backends,
    boards,
    projects,
    projectFiles: (raw.project_files as string[]) || [],
  };
}
