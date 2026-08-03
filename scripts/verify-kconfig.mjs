import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import Module from 'node:module';

const originalLoad = Module._load;
Module._load = function load(request, parent, isMain) {
  if (request === 'vscode') {
    return {
      workspace: { getConfiguration: () => ({ get: (_key, fallback) => fallback }) },
      window: {},
    };
  }
  return originalLoad.call(this, request, parent, isMain);
};

const require = createRequire(import.meta.url);
const {
  buildMenuconfigCliArgs,
  buildResolveScript,
  needsKconfigRegeneration,
  resolveKconfigInputs,
} = require('../out/build/kconfig.js');

assert.deepEqual(
  buildMenuconfigCliArgs('kepler'),
  ['-m', 'lynx_sdk.cli', 'menuconfig', '--project', 'kepler'],
);

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'lynx-vscode-kconfig-'));
try {
  const sourceDir = path.join(tempRoot, 'source');
  const buildDir = path.join(tempRoot, 'build');
  const lynxBaseDir = path.join(sourceDir, 'lynx');
  fs.mkdirSync(lynxBaseDir, { recursive: true });
  const kconfig = path.join(lynxBaseDir, 'Kconfig');
  const prjConf = path.join(sourceDir, 'app', 'prj.conf');
  const legacyDefault = path.join(sourceDir, 'app', 'lynxconfig');
  fs.mkdirSync(path.dirname(prjConf), { recursive: true });
  fs.writeFileSync(kconfig, [
    'config FEATURE',
    '    bool "feature"',
    '    default y',
    '',
    'config LABEL',
    '    string "label"',
    '    default "default"',
    '',
  ].join('\n'));
  fs.writeFileSync(prjConf, '# CONFIG_FEATURE is not set\nCONFIG_LABEL="project"\n');
  fs.writeFileSync(legacyDefault, 'CONFIG_FEATURE=y\nCONFIG_LABEL="legacy"\n');

  const cfg = {
    sourceDir,
    lynxBaseDir,
    project: { kconfig: { file: 'lynx/Kconfig', prjConf: 'app/prj.conf', default: 'app/lynxconfig' } },
    board: { chip: 'TL321X' },
  };
  let inputs = resolveKconfigInputs(cfg, buildDir);
  assert.equal(inputs.sourceConfigFile, prjConf);
  assert.equal(inputs.sourceKind, 'prj.conf');

  cfg.project.kconfig.prjConf = '';
  inputs = resolveKconfigInputs(cfg, buildDir);
  assert.equal(inputs.sourceConfigFile, legacyDefault);
  assert.equal(inputs.sourceKind, 'legacy default');

  cfg.project.kconfig.default = '';
  inputs = resolveKconfigInputs(cfg, buildDir);
  assert.equal(inputs.sourceConfigFile, path.join(lynxBaseDir, 'lynxconfig'));
  assert.equal(inputs.sourceKind, 'legacy lynx_base');

  cfg.project.kconfig.prjConf = 'app/prj.conf';
  inputs = resolveKconfigInputs(cfg, buildDir);
  fs.mkdirSync(buildDir, { recursive: true });
  const generatedScript = path.join(buildDir, 'verify.py');
  fs.writeFileSync(generatedScript, buildResolveScript(inputs));
  const python = process.env.LYNX_TEST_PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
  const result = spawnSync(python, [generatedScript], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.match(fs.readFileSync(inputs.generatedConfigFile, 'utf8'), /# CONFIG_FEATURE is not set/);
  assert.match(fs.readFileSync(inputs.generatedConfigFile, 'utf8'), /CONFIG_LABEL="project"/);
  assert.match(fs.readFileSync(inputs.kconfigCmake, 'utf8'), /set\(CONFIG_FEATURE n\)/);
  assert.match(fs.readFileSync(inputs.autoconfHeader, 'utf8'), /#pragma once/);
  assert.equal(needsKconfigRegeneration(inputs, false), false);

  const future = new Date(Date.now() + 2000);
  fs.utimesSync(inputs.kconfigFile, future, future);
  assert.equal(needsKconfigRegeneration(inputs, false), true);
  console.log('Kconfig v2.1 compatibility verification passed');
} finally {
  fs.rmSync(tempRoot, { recursive: true, force: true });
  Module._load = originalLoad;
}
