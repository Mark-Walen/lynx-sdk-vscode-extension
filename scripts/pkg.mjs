#!/usr/bin/env node
/**
 * Package the Lynx VSCode extension into a .vsix.
 *
 * Usage:  pnpm run pkg
 *
 * Pipeline:
 *   1. Clean stale out/ and prebuilds/  (so nothing stale ships in the VSIX)
 *   2. vsce package --no-dependencies    (runs vscode:prepublish = tsc + esbuild)
 *   3. Report the resulting .vsix path + size
 *
 * --no-dependencies: pnpm's hoisted node_modules is not `npm list`-compatible,
 * so we skip vsce's dependency audit. Runtime deps are bundled by esbuild
 * (see scripts/bundle.mjs) and the native serialport .node binaries are copied
 * to prebuilds/, so no node_modules need to ship in the VSIX.
 */
import { execSync } from 'child_process';
import { existsSync, readdirSync, rmSync, statSync } from 'fs';
import { dirname, resolve } from 'path';
import { fileURLToPath } from 'url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = resolve(root, 'out');
const prebuildsDir = resolve(root, 'prebuilds');

const CYAN = '\x1b[1m\x1b[36m';
const RED = '\x1b[31m';
const GREEN = '\x1b[32m';
const RESET = '\x1b[0m';
const log = (msg) => console.log(`${CYAN}[pkg]${RESET} ${msg}`);

// Put local node_modules/.bin first so `vsce` resolves to the project install
// instead of npx downloading the deprecated `vsce` shim each run.
const binDir = resolve(root, 'node_modules', '.bin');
const sep = process.platform === 'win32' ? ';' : ':';
const env = { ...process.env, PATH: `${binDir}${sep}${process.env.PATH ?? ''}` };

// 1. Clean stale build artifacts.
log('Cleaning out/ and prebuilds/');
for (const dir of [outDir, prebuildsDir]) {
  if (existsSync(dir)) {
    rmSync(dir, { recursive: true, force: true });
  }
}

// 2. Package. vsce runs `vscode:prepublish` (tsc + esbuild bundle) first.
log('Packaging (tsc -> esbuild -> vsce)...');
try {
  execSync('vsce package --no-dependencies', { stdio: 'inherit', cwd: root, env });
} catch {
  console.error(`${RED}[pkg] vsce package failed${RESET}`);
  process.exit(1);
}

// 3. Locate + report the freshly built .vsix (most recently modified).
const vsix = readdirSync(root)
  .filter((f) => f.endsWith('.vsix'))
  .map((f) => ({ f, mtime: statSync(resolve(root, f)).mtimeMs }))
  .sort((a, b) => b.mtime - a.mtime)[0];

if (!vsix) {
  console.error(`${RED}[pkg] No .vsix produced${RESET}`);
  process.exit(1);
}

const vsixPath = resolve(root, vsix.f);
const sizeKb = (statSync(vsixPath).size / 1024).toFixed(1);
console.log(`${GREEN}[pkg] Done:${RESET} ${vsixPath} (${sizeKb} KB)`);
