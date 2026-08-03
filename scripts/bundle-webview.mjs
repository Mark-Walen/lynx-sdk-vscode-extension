/**
 * esbuild + Tailwind v4 build for the Sniffer React webview.
 *
 * Produces:
 *   out/snifferWebview.js  - bundled React app (react + lucide-react inlined)
 *   out/snifferWebview.css - Tailwind-generated stylesheet
 *
 * Usage:
 *   node scripts/bundle-webview.mjs          # one-shot build
 *   node scripts/bundle-webview.mjs --watch  # watch mode (dev)
 */
import * as esbuild from 'esbuild';
import { createRequire } from 'module';
import { spawn, spawnSync } from 'child_process';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';
import { mkdirSync, readFileSync } from 'fs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = resolve(__dirname, '..');
const isWatch = process.argv.includes('--watch');

const outDir = resolve(rootDir, 'out');
mkdirSync(outDir, { recursive: true });

const entryTsx = resolve(rootDir, 'src/webviewSniffer/main.tsx');
const outJs = resolve(outDir, 'snifferWebview.js');
const inCss = resolve(rootDir, 'src/webviewSniffer/index.css');
const outCss = resolve(outDir, 'snifferWebview.css');

// ─── 1. esbuild: TSX → single JS bundle ──────────────────────────────
const buildOpts = {
  entryPoints: [entryTsx],
  bundle: true,
  platform: 'browser',
  target: 'es2022',
  format: 'iife',
  outfile: outJs,
  jsx: 'automatic',
  sourcemap: true,
  minify: !isWatch,
  logLevel: 'info',
  define: { 'process.env.NODE_ENV': isWatch ? '"development"' : '"production"' },
  loader: { '.ts': 'ts', '.tsx': 'tsx' },
};

async function buildJs() {
  if (isWatch) {
    const ctx = await esbuild.context(buildOpts);
    await ctx.watch();
    console.log('[webview] esbuild watching → out/snifferWebview.js');
  } else {
    const r = await esbuild.build(buildOpts);
    if (r.errors.length > 0) {
      console.error(r.errors);
      process.exit(1);
    }
    console.log('[webview] esbuild → out/snifferWebview.js');
  }
}

// ─── 2. Tailwind v4 CLI: index.css → snifferWebview.css ──────────────
function resolveTailwindCli() {
  try {
    const require = createRequire(import.meta.url);
    // package.json is exported; resolve the bin file via the filesystem path
    // (the package "exports" field blocks subpath require.resolve).
    const pkgPath = require.resolve('@tailwindcss/cli/package.json');
    const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
    const bin = typeof pkg.bin === 'string' ? pkg.bin : pkg.bin?.['tailwindcss'];
    if (!bin) { return null; }
    return resolve(dirname(pkgPath), bin);
  } catch {
    return null;
  }
}

function runTailwindSync() {
  const cliPath = resolveTailwindCli();
  const args = ['-i', inCss, '-o', outCss, '--minify'];
  let res;
  if (cliPath) {
    res = spawnSync(process.execPath, [cliPath, ...args], { stdio: 'inherit' });
  } else {
    console.warn('[webview] @tailwindcss/cli not resolvable, falling back to npx');
    res = spawnSync('npx', ['--yes', '@tailwindcss/cli', ...args], { stdio: 'inherit', shell: true });
  }
  if (res.status !== 0) {
    console.error('[webview] tailwind build failed');
    process.exit(res.status ?? 1);
  }
  console.log('[webview] tailwind → out/snifferWebview.css');
}

function runTailwindWatch() {
  const cliPath = resolveTailwindCli();
  const args = ['-i', inCss, '-o', outCss, '--watch'];
  if (cliPath) {
    spawn(process.execPath, [cliPath, ...args], { stdio: 'inherit' });
  } else {
    spawn('npx', ['--yes', '@tailwindcss/cli', ...args], { stdio: 'inherit', shell: true });
  }
  console.log('[webview] tailwind watching → out/snifferWebview.css');
}

async function main() {
  await buildJs();
  if (isWatch) {
    runTailwindWatch();
  } else {
    runTailwindSync();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
