// Verify the legacy fix: loadLynxYml() must NOT inject a default into
// env.python when lynx.yml omits it. An injected default ('python3') made
// syncPythonSetting() in extension.ts pop a spurious "Python path conflict"
// warning for every workspace whose lynx.yml leaves env.python unset while
// lynx.pythonPath is configured.
//
// Pattern mirrors verify-kconfig.mjs: mock the `vscode` module, then require
// the compiled out/ modules and assert. Run via: npm run verify:python-path
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import Module from 'node:module';

const originalLoad = Module._load;
Module._load = function load(request, parent, isMain) {
  if (request === 'vscode') {
    return { workspace: {}, window: {} };
  }
  return originalLoad.call(this, request, parent, isMain);
};

const require = createRequire(import.meta.url);
const { loadLynxYml } = require('../out/workspace/parser.js');

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'lynx-vscode-pythonpath-'));
try {
  const writeManifest = (dir, text) => {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'lynx.yml'), text);
    return path.join(dir, 'lynx.yml');
  };

  // 1. env.python absent -> must be '' (previously the injected 'python3')
  const m1 = writeManifest(
    path.join(tempRoot, 'noenv'),
    'name: test\nprojects: {}\n',
  );
  assert.equal(loadLynxYml(m1).env.python, '',
    'env.python must be empty when not declared');

  // 2. env: {} (empty block) -> still ''
  const m2 = writeManifest(
    path.join(tempRoot, 'emptyenv'),
    'name: test\nenv: {}\nprojects: {}\n',
  );
  assert.equal(loadLynxYml(m2).env.python, '',
    'env.python must be empty for an empty env block');

  // 3. declared env.python -> round-trips exactly
  const m3 = writeManifest(
    path.join(tempRoot, 'withenv'),
    "name: test\nenv:\n  python: 'C:/py/python.exe'\nprojects: {}\n",
  );
  assert.equal(loadLynxYml(m3).env.python, 'C:/py/python.exe',
    'declared env.python must be preserved');

  console.log('Python path resolution verification passed');
} finally {
  fs.rmSync(tempRoot, { recursive: true, force: true });
  Module._load = originalLoad;
}
