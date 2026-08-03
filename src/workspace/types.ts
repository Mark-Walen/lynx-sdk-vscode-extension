// Mirrors Python dataclasses in scripts/lynx_sdk/core/workspace.py

export interface DefaultsConfig {
  project: string;
  backend: string;
  toolchain: string;
}

export interface ToolchainEntry {
  name: string;
  path: string;
  arch: string;
  vendor: string;
}

export interface WorkspaceCmakeConfig {
  path: string;
  defaultGenerator: string;
  sharedDefines: Record<string, string | number | boolean>;
}

export interface EnvConfig {
  cygwin: string;
  python: string;
}

export interface BackendEntry {
  type: string;
  executable: string;
  mode: string;
  defaultDeviceId: number;
  capabilities: string[];
  transport?: string;
  tool?: string;
}

export interface BoardEntry {
  chip: string;
  flashStart: string;
  flashSize: string;
  sectorSize: number;
  vendor: string;
}

export interface ProjectKconfigConfig {
  file: string;
  default: string;
  prjConf: string;
}

export interface ProjectCmakeConfig {
  defines: Record<string, string | number | boolean>;
}

export interface FlashImageConfig {
  file: string;
  address: string;
  slot: number | null;
  image: number | null;
  erase: boolean;
}

export interface FlashActionConfig {
  type: string;  // activate, unlock, reset, verify, confirm
  options: Record<string, string | number | boolean>;
}

export interface ProjectFlashConfig {
  strategy: string;  // raw or image
  images: FlashImageConfig[];
  preFlash: FlashActionConfig[];
  postFlash: FlashActionConfig[];
  autoActivate: boolean;
  autoUnlock: boolean;
  autoReset: boolean;
}

export interface ProjectEntry {
  sourceDir: string;
  buildDir: string;
  target: string;
  board: string;
  backend: string;
  toolchain: string;
  cmakeJsonName: string;
  cmake: ProjectCmakeConfig;
  kconfig: ProjectKconfigConfig;
  flash: ProjectFlashConfig;
}

export interface WorkspaceConfig {
  name: string;
  sourceDir: string;
  lynxBase: string;
  defaults: DefaultsConfig;
  toolchains: Record<string, ToolchainEntry>;
  cmake: WorkspaceCmakeConfig;
  env: EnvConfig;
  backends: Record<string, BackendEntry>;
  boards: Record<string, BoardEntry>;
  projects: Record<string, ProjectEntry>;
  projectFiles: string[];
}

// Resolved config — all indirection resolved
export interface ResolvedConfig {
  project: ProjectEntry;
  projectKey: string;
  toolchain: ToolchainEntry;
  toolchainKey: string;
  board: BoardEntry;
  backend: BackendEntry;
  backendKey: string;
  workspace: WorkspaceConfig;

  // Computed paths
  sourceDir: string;
  buildDir: string;
  fullBuildDir: string;
  cmakePath: string;
  cygwinPath: string;
  toolchainPath: string;
  lynxBaseDir: string;

  // Merged defines
  mergedDefines: Record<string, string | number | boolean>;
  resolvedTarget: string;

  // Build overrides
  cmakeGenerator: string;
  buildTarget: string;
  buildProfile: string;
  skipCmakeJson: boolean;
  extraDefines: Record<string, string | number | boolean>;
}
