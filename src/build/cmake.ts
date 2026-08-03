import * as path from 'path';
import * as fs from 'fs';
import * as os from 'os';
import { ResolvedConfig } from '../workspace/types';

/**
 * Convert backslashes to forward slashes for CMake compatibility.
 * Mirrors cmake.py:_win_path(). CMake parses backslashes in -D values as
 * escape sequences (e.g. "e:\workspace" -> "\w" invalid escape), so all
 * paths handed to CMake must use forward slashes on Windows.
 */
function winPath(value: string): string {
  return value.replace(/\\/g, '/');
}

/**
 * Generate CMake configure arguments.
 * Mirrors cmake.py:generate_cmake_args().
 */
export function generateCmakeArgs(
  cfg: ResolvedConfig,
  buildDir: string,
  generator: string
): string[] {
  const isNinja = generator === 'Ninja';
  const args: string[] = ['-G', generator];

  args.push(`-DPROJECT_NAME=${cfg.project.cmakeJsonName}`);
  args.push(`-DPROJECT_TARGET=${cfg.resolvedTarget}`);
  args.push(`-DTOOLCHAIN_NAME=${cfg.toolchain.name}`);
  args.push(`-DTOOLCHAIN_PATH=${winPath(cfg.toolchainPath)}`);
  args.push('-DCMAKE_C_COMPILER_FORCED=1');
  args.push('-DCMAKE_CXX_COMPILER_FORCED=1');

  if (!isNinja) {
    args.push(`-DCMAKE_MAKE_PROGRAM=${winPath(cfg.cygwinPath)}/make.exe`);
  }

  args.push('-S', winPath(cfg.sourceDir));
  args.push('-B', winPath(buildDir));

  // shared_defines < project defines < CLI --define overrides.
  // Values are forward-slashed (paths) and booleans become ON/OFF, matching
  // the Python backend. CMAKE_TOOLCHAIN_FILE / BOARD are NOT special-cased
  // - they flow through as ordinary merged defines, exactly like Python.
  const allDefines: Record<string, string | number | boolean> = {
    ...cfg.mergedDefines,
    ...cfg.extraDefines,
  };
  for (const [key, val] of Object.entries(allDefines)) {
    const v = typeof val === 'boolean' ? (val ? 'ON' : 'OFF') : winPath(String(val));
    args.push(`-D${key}=${v}`);
  }

  return args;
}

/**
 * Generate CMake build arguments.
 * Mirrors cmake.py:generate_build_args(). Always drives the build through
 * `cmake --build` (even for Ninja), passing `-- -j` for parallelism.
 */
export function generateBuildArgs(buildDir: string, target: string, generator: string): string[] {
  const args = ['--build', winPath(buildDir), '--target', target, '--'];
  if (generator === 'Ninja') {
    args.push('-j', String(os.cpus()?.length || 4));
  } else {
    args.push('-j');
  }
  return args;
}

/**
 * Resolve the CMake generator.
 * Mirrors workspace.py:resolve_generator().
 */
export function resolveGenerator(cfg: ResolvedConfig, cliGenerator?: string): string {
  if (cliGenerator) { return cliGenerator; }
  if (cfg.cmakeGenerator) { return cfg.cmakeGenerator; }
  const wsGen = cfg.workspace.cmake.defaultGenerator;
  if (wsGen) { return wsGen; }
  // Check if ninja is available
  try {
    cp_execSync('ninja', ['--version'], { stdio: 'ignore' });
    return 'Ninja';
  } catch {
    return 'Unix Makefiles';
  }
}

// Node.js spawnSync for quick checks
import * as cp from 'child_process';
function cp_execSync(cmd: string, args: string[], opts: cp.SpawnSyncOptions): void {
  const result = cp.spawnSync(cmd, args, opts);
  if (result.error || result.status !== 0) { throw new Error(); }
}

/**
 * Check if a CMake cache file exists (i.e., already configured).
 */
export function isConfigured(buildDir: string): boolean {
  return fs.existsSync(path.join(buildDir, 'CMakeCache.txt'));
}
