/**
 * esbuild bundle script for VSCode extension packaging.
 *
 * Bundles all extension source + pure-JS dependencies into a single
 * out/extension.js. The only external dependencies are the VSCode API
 * (provided by the host) and native .node binaries from
 * @serialport/bindings-cpp, which are copied to prebuilds/ at the
 * extension root.
 */

import * as esbuild from 'esbuild';
import { cpSync, existsSync, mkdirSync, rmSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = resolve(__dirname, '..');

const srcPrebuilds = resolve(rootDir, 'node_modules/@serialport/bindings-cpp/prebuilds');
const dstPrebuilds = resolve(rootDir, 'prebuilds');

console.log('[bundle] Building extension...');

const result = await esbuild.build({
  entryPoints: [resolve(rootDir, 'src/extension.ts')],
  bundle: true,
  platform: 'node',
  target: 'node20',
  outfile: resolve(rootDir, 'out/extension.js'),
  external: ['vscode'],
  format: 'cjs',
  sourcemap: true,
  minify: false,
  keepNames: true,
  logLevel: 'info',
});

if (result.errors.length > 0) {
  console.error(result.errors);
  process.exit(1);
}

// Copy native .node prebuilds from @serialport/bindings-cpp to extension root.
// When bundled, __dirname of load-bindings.js = out/, so path.join(__dirname, '../')
// resolves to the extension root. node-gyp-build then scans <root>/prebuilds/.
if (existsSync(srcPrebuilds)) {
  // Clean any stale prebuilds first
  if (existsSync(dstPrebuilds)) {
    rmSync(dstPrebuilds, { recursive: true });
  }
  mkdirSync(dstPrebuilds, { recursive: true });
  cpSync(srcPrebuilds, dstPrebuilds, { recursive: true });
  console.log('[bundle] Copied serialport native prebuilds');
} else {
  console.warn('[bundle] WARNING: @serialport/bindings-cpp prebuilds not found');
}

console.log('[bundle] Done');
