/**
 * Python interpreter resolution.
 *
 * On Windows, a bare command name like `python3` often fails with ENOENT
 * because the official installer registers `python.exe` (and `py.exe`),
 * not `python3`. Worse, Windows "App execution aliases" can stub `python3`
 * to a Microsoft Store redirector that exits 0 with no output - so a naive
 * status===0 probe accepts a non-functional interpreter. This module probes
 * candidates by requiring the real `Python x.y.z` version string in the
 * output, keeps bare names bare (for shell:true spawning), and caches the
 * result. ~ and explicit paths are expanded.
 */

import { spawnSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { expandPath } from '../workspace/parser';
import type { WorkspaceConfig } from '../workspace/types';

let cached: string | null = null;

/** Real Python version string, e.g. "Python 3.11.5". Rejects the Store stub. */
const PYTHON_VERSION_RE = /Python\s+\d+\.\d+/;

/** A bare command name with no path separators - must be spawned via shell on Windows. */
function isBareName(cmd: string): boolean {
  return !cmd.includes('/') && !cmd.includes('\\') && !cmd.includes(path.sep) && !cmd.startsWith('~');
}

/**
 * Expand a candidate into a probe path. Bare names stay bare (shell:true
 * resolves them). Explicit paths/~ are expanded. If the result is an existing
 * *directory* (e.g. the user pointed pythonPath at `E:/env/python` rather than
 * `E:/env/python/python.exe`), append the interpreter name so it still resolves.
 */
function resolveCandidatePath(candidate: string): string {
  if (isBareName(candidate)) { return candidate; }
  let p = expandPath(candidate, process.cwd());
  try {
    if (fs.existsSync(p) && fs.statSync(p).isDirectory()) {
      p = path.join(p, process.platform === 'win32' ? 'python.exe' : 'python');
    }
  } catch {
    // ignore stat errors - fall through with the expanded path
  }
  return p;
}

/**
 * Resolve a working Python interpreter.
 * @param preferred the preferred command/path from lynx.yml env.python or config.
 * @returns an executable string (bare name, or an expanded absolute path).
 */
export function resolvePython(preferred: string): string {
  if (cached) { return cached; }

  const candidates: string[] = [preferred];
  if (process.platform === 'win32') {
    if (preferred !== 'python') { candidates.push('python'); }
    if (preferred !== 'py') { candidates.push('py'); }
  } else {
    if (preferred !== 'python') { candidates.push('python'); }
  }

  for (const candidate of candidates) {
    const probe = resolveCandidatePath(candidate);
    try {
      const result = spawnSync(probe, ['--version'], {
        encoding: 'utf8',
        shell: process.platform === 'win32',
        timeout: 5000,
      });
      const out = `${result.stdout || ''}${result.stderr || ''}`;
      // Require a real version like "Python 3.11.5". This rejects the
      // Windows Store python3 alias stub, whose message ("Python was not
      // found; run without arguments to install from the Microsoft Store")
      // contains the word "Python" but no version number.
      if (PYTHON_VERSION_RE.test(out)) {
        cached = probe;
        return cached;
      }
    } catch {
      // try next candidate
    }
  }

  // Nothing probed successfully - return preferred (resolved/expanded).
  return resolveCandidatePath(preferred);
}

/**
 * Resolve the effective Python interpreter.
 *
 * Precedence:
 *   1. lynx.yml `env.python` (authoritative when present).
 *   2. `lynx.pythonPath` setting (override when lynx.yml is absent).
 *   3. system env python (`python3`/`python`/`py` on PATH).
 *
 * If both lynx.yml and the setting are set and differ, that is a conflict -
 * detected/handled by syncPythonSetting() in extension.ts. Here we simply
 * treat lynx.yml as authoritative when present.
 */
export function getPythonExe(ws?: WorkspaceConfig | null): string {
  const yml = ws?.env.python?.trim();
  if (yml) { return resolvePython(yml); }
  const setting = vscode.workspace.getConfiguration('lynx').get<string>('pythonPath', '').trim();
  return resolvePython(setting || 'python3');
}

/** Whether the resolved command is a bare name (needs shell:true to spawn on Windows). */
export function isBareCommand(cmd: string): boolean {
  return isBareName(cmd);
}

/** Drop the cached interpreter so the next call re-probes (e.g. after a setting change). */
export function resetPythonCache(): void {
  cached = null;
}
