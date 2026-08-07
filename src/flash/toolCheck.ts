import { spawnSync } from 'child_process';
import * as vscode from 'vscode';

/**
 * MCUboot host-tool presence checks.
 *
 * `mcumgr` (SMP client) and `imgtool` (image signing tool) are external tools.
 * The Flash tool surfaces their status up front so a missing binary produces
 * a clear "set lynx.mcumgr.path / lynx.mcumgr.imgtoolPath" hint instead of a
 * raw ENOENT from a spawn. Mirrors the `checkPythonAvailability()` probe
 * pattern in extension.ts.
 */

export interface ToolPresence {
  found: boolean;
  /** The effective executable probed (the setting value, or the bare name). */
  path: string;
  /** Hint text shown when the tool is missing. */
  hint: string;
}

function isBareName(cmd: string): boolean {
  return !cmd.includes('/') && !cmd.includes('\\') && !cmd.startsWith('~');
}

/** Probe one executable: found iff spawn does not ENOENT / exit with 9009. */
function probeTool(exe: string): { found: boolean; path: string } {
  try {
    const direct = spawnSync(exe, ['--help'], {
      encoding: 'utf8',
      windowsHide: true,
      timeout: 8000,
    });
    if (!direct.error && direct.status !== null && direct.status !== 9009) {
      return { found: true, path: exe };
    }
  } catch {
    // fall through to the PATH search below
  }

  // Bare names may be .cmd/.bat shims only resolvable through the shell
  // search. Use `where`/`which` to confirm PATH presence and recover the
  // real path for display.
  if (isBareName(exe)) {
    const search = process.platform === 'win32' ? 'where' : 'which';
    const which = spawnSync(search, [exe], {
      encoding: 'utf8',
      windowsHide: true,
      timeout: 8000,
    });
    if (!which.error && which.status === 0) {
      const line = (which.stdout || '').trim().split(/\r?\n/)[0];
      if (line) { return { found: true, path: line }; }
    }
  }
  return { found: false, path: exe };
}

export function checkMcumgr(): ToolPresence {
  const setting = vscode.workspace.getConfiguration('lynx.mcumgr').get<string>('path', '').trim();
  const exe = setting || 'mcumgr';
  const { found, path } = probeTool(exe);
  return {
    found,
    path,
    hint: setting
      ? `lynx.mcumgr.path "${setting}" not found on disk`
      : 'mcumgr not found on PATH - install it or set lynx.mcumgr.path',
  };
}

export function checkImgtool(): ToolPresence {
  const setting = vscode.workspace.getConfiguration('lynx.mcumgr').get<string>('imgtoolPath', '').trim();
  const exe = setting || 'imgtool';
  const { found, path } = probeTool(exe);
  return {
    found,
    path,
    hint: setting
      ? `lynx.mcumgr.imgtoolPath "${setting}" not found on disk`
      : 'imgtool not found on PATH - install it or set lynx.mcumgr.imgtoolPath',
  };
}

/** Both MCUboot host tools, for the Flash tool status row / setup health check. */
export function checkMcubootTools(): ToolPresence[] {
  return [checkMcumgr(), checkImgtool()];
}
