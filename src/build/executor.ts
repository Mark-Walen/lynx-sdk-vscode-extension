import * as cp from 'child_process';
import * as readline from 'readline';
import * as path from 'path';

export interface SpawnResult {
  exitCode: number;
  cancelled: boolean;
}

/**
 * Build a child-process env, optionally prepending `extraPath` to PATH.
 *
 * On Windows the PATH env var is stored as `Path` (PascalCase). Spreading
 * process.env into a plain object copies it as `Path`, but a naive
 * `env.PATH = ...` write would then read the uppercase `PATH` (undefined on
 * the case-sensitive plain object) and DROP the entire original PATH. We
 * locate the existing PATH key (case-insensitive) and prepend to its real
 * value so the original PATH (e.g. the user's python) is preserved.
 */
function buildEnv(options: { env?: NodeJS.ProcessEnv; extraPath?: string }): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, ...options.env };
  if (options.extraPath) {
    const pathKey =
      Object.keys(env).find((k) => k.toLowerCase() === 'path') || 'PATH';
    env[pathKey] = options.extraPath + path.delimiter + (env[pathKey] || '');
  }
  return env;
}

/**
 * Run a command with streaming stdout/stderr, line by line.
 * Returns exit code. Supports AbortSignal for cancellation.
 *
 * Mirrors the Python executor.py:run_streaming() pattern.
 */
export function streamSpawn(
  command: string,
  args: string[],
  options: cp.SpawnOptions & { extraPath?: string },
  onStdout: (line: string) => void,
  onStderr: (line: string) => void,
  signal?: AbortSignal
): Promise<SpawnResult> {
  return new Promise((resolve, reject) => {
    const env = buildEnv(options);

    const child = cp.spawn(command, args, {
      ...options,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let cancelled = false;

    const onAbort = () => {
      cancelled = true;
      child.kill('SIGTERM');
      // Force kill after 5s if still alive
      setTimeout(() => {
        if (child.exitCode === null) {
          try { child.kill('SIGKILL'); } catch {}
        }
      }, 5000);
    };

    if (signal) {
      if (signal.aborted) {
        onAbort();
        return;
      }
      signal.addEventListener('abort', onAbort, { once: true });
    }

    // Line-buffered stdout
    if (child.stdout) {
      const rl = readline.createInterface({ input: child.stdout, crlfDelay: Infinity });
      rl.on('line', (line: string) => onStdout(line));
    }

    // Line-buffered stderr
    if (child.stderr) {
      const rl = readline.createInterface({ input: child.stderr, crlfDelay: Infinity });
      rl.on('line', (line: string) => onStderr(line));
    }

    child.on('error', (err: NodeJS.ErrnoException) => {
      if (signal) { signal.removeEventListener('abort', onAbort); }
      reject(err);
    });

    child.on('close', (code: number | null) => {
      if (signal) { signal.removeEventListener('abort', onAbort); }
      resolve({ exitCode: code ?? -1, cancelled });
    });
  });
}

/**
 * Run a command and capture all output. Returns stdout as string.
 * For quick one-shot operations (kconfig, device list, etc.).
 */
export function runCapture(
  command: string,
  args: string[],
  options: cp.SpawnOptions & { extraPath?: string }
): Promise<{ exitCode: number; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const env = buildEnv(options);

    const child = cp.spawn(command, args, {
      ...options,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let stdout = '';
    let stderr = '';

    if (child.stdout) {
      child.stdout.on('data', (chunk: Buffer) => { stdout += chunk.toString(); });
    }
    if (child.stderr) {
      child.stderr.on('data', (chunk: Buffer) => { stderr += chunk.toString(); });
    }

    child.on('error', reject);
    child.on('close', (code: number | null) => {
      resolve({ exitCode: code ?? -1, stdout, stderr });
    });
  });
}
