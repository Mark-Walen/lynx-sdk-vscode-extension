import * as path from 'path';
import * as fs from 'fs';
import { ResolvedConfig } from '../workspace/types';
import { runCapture } from './executor';
import { isBareCommand, getPythonExe } from './python';

export interface KconfigInputs {
  kconfigFile: string;
  sourceConfigFile: string;
  sourceKind: 'prj.conf' | 'legacy default' | 'legacy lynx_base';
  generatedConfigFile: string;
  autoconfHeader: string;
  kconfigCmake: string;
  srctree: string;
  keplerBoard: string;
}

/**
 * Resolve Kconfig paths exactly like lynx CLI v2.1:
 *   prj_conf > default (legacy) > lynx_base/lynxconfig (legacy fallback)
 * The resolved full configuration is always build-dir/lynxconfig.
 */
export function resolveKconfigInputs(cfg: ResolvedConfig, buildDir: string): KconfigInputs {
  const kconfigFile = cfg.project.kconfig.file
    ? path.resolve(cfg.sourceDir, cfg.project.kconfig.file)
    : path.resolve(cfg.lynxBaseDir, 'Kconfig');

  let sourceConfigFile: string;
  let sourceKind: KconfigInputs['sourceKind'];
  if (cfg.project.kconfig.prjConf) {
    sourceConfigFile = path.resolve(cfg.sourceDir, cfg.project.kconfig.prjConf);
    sourceKind = 'prj.conf';
  } else if (cfg.project.kconfig.default) {
    sourceConfigFile = path.resolve(cfg.sourceDir, cfg.project.kconfig.default);
    sourceKind = 'legacy default';
  } else {
    sourceConfigFile = path.resolve(cfg.lynxBaseDir, 'lynxconfig');
    sourceKind = 'legacy lynx_base';
  }

  return {
    kconfigFile,
    sourceConfigFile,
    sourceKind,
    generatedConfigFile: path.join(buildDir, 'lynxconfig'),
    autoconfHeader: path.join(buildDir, 'lynx', 'include', 'generated', 'autoconf.h'),
    kconfigCmake: path.join(buildDir, 'kconfig.cmake'),
    srctree: path.resolve(path.dirname(kconfigFile)),
    keplerBoard: `${cfg.board.chip.toLowerCase()}_evk`,
  };
}

export function needsKconfigRegeneration(inputs: KconfigInputs, force = false): boolean {
  if (force) { return true; }
  const { generatedConfigFile, autoconfHeader, kconfigCmake, sourceConfigFile, kconfigFile } = inputs;
  if (!fs.existsSync(generatedConfigFile) || !fs.existsSync(autoconfHeader) || !fs.existsSync(kconfigCmake)) {
    return true;
  }
  if (fs.existsSync(sourceConfigFile)
      && fs.statSync(sourceConfigFile).mtimeMs > fs.statSync(generatedConfigFile).mtimeMs) {
    return true;
  }
  const outputMtime = Math.min(
    fs.statSync(autoconfHeader).mtimeMs,
    fs.statSync(kconfigCmake).mtimeMs,
  );
  return [kconfigFile, generatedConfigFile].some(
    (file) => fs.existsSync(file) && fs.statSync(file).mtimeMs > outputMtime,
  );
}

/**
 * Resolve the project intent into build-dir/lynxconfig, then generate
 * kconfig.cmake and autoconf.h from that resolved configuration.
 */
export async function generateKconfig(
  cfg: ResolvedConfig,
  buildDir: string,
  force: boolean = false,
  onOutput?: (line: string) => void
): Promise<void> {
  const inputs = resolveKconfigInputs(cfg, buildDir);

  if (!fs.existsSync(inputs.kconfigFile)) {
    onOutput?.(`[lynx] Kconfig file not found, skipping: ${inputs.kconfigFile}`);
    return;
  }
  if (!fs.existsSync(inputs.sourceConfigFile)) {
    onOutput?.(`[lynx] Source config not found, skipping: ${inputs.sourceConfigFile}`);
    return;
  }
  if (!needsKconfigRegeneration(inputs, force)) {
    onOutput?.('[lynx] Kconfig outputs up-to-date, skipping resolve');
    return;
  }

  fs.mkdirSync(buildDir, { recursive: true });
  const pythonExe = getPythonExe(cfg.workspace);
  const script = buildResolveScript(inputs);

  onOutput?.(`[lynx] Resolving Kconfig: ${path.basename(inputs.kconfigFile)}`);
  onOutput?.(`[lynx]   source (${inputs.sourceKind}): ${inputs.sourceConfigFile}`);
  onOutput?.(`[lynx]   generated: ${inputs.generatedConfigFile}`);

  const tempScript = path.join(buildDir, '_kconfig_gen.py');
  fs.writeFileSync(tempScript, script, 'utf8');
  try {
    const result = await runCapture(pythonExe, [tempScript], {
      cwd: cfg.sourceDir,
      extraPath: cfg.cygwinPath || undefined,
      shell: isBareCommand(pythonExe) && process.platform === 'win32',
    });
    for (const line of result.stdout.split('\n')) {
      if (line.trim()) { onOutput?.(line); }
    }
    for (const line of result.stderr.split('\n')) {
      if (line.trim()) { onOutput?.(`[kconfig] ${line}`); }
    }
    if (result.exitCode !== 0) {
      throw new Error(`Kconfig generation failed with exit code ${result.exitCode}`);
    }
  } finally {
    try { fs.unlinkSync(tempScript); } catch {}
  }
}

export function buildResolveScript(inputs: KconfigInputs): string {
  const cfgJson = JSON.stringify({
    kconfig: inputs.kconfigFile,
    source_config: inputs.sourceConfigFile,
    lynxconfig: inputs.generatedConfigFile,
    autoconf: inputs.autoconfHeader,
    kconfig_cmake: inputs.kconfigCmake,
    srctree: inputs.srctree,
    kepler_board: inputs.keplerBoard,
  });

  return `import os, sys, json, tempfile
from pathlib import Path
try:
    import kconfiglib
except ImportError:
    print("Error: kconfiglib is not installed. Install with: pip install kconfiglib", file=sys.stderr)
    sys.exit(1)

CFG = json.loads(r"""${cfgJson}""")
os.environ.setdefault("srctree", CFG["srctree"])
os.environ["KEPLER_BOARD"] = CFG["kepler_board"]

def write_if_changed(filename, content):
    p = Path(filename)
    if p.exists() and p.read_text(encoding="utf-8") == content:
        return False
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(content, encoding="utf-8")
    return True

def render_config(kconf):
    fd, tmp = tempfile.mkstemp(suffix=".conf")
    os.close(fd)
    try:
        kconf.write_config(tmp)
        return Path(tmp).read_text(encoding="utf-8")
    finally:
        os.unlink(tmp)

kconf = kconfiglib.Kconfig(CFG["kconfig"])
gc = Path(CFG["lynxconfig"])
sc = Path(CFG["source_config"])
if gc.exists() and (not sc.exists() or gc.stat().st_mtime >= sc.stat().st_mtime):
    kconf.load_config(str(gc))
else:
    kconf.load_config(str(sc))

generated_changed = write_if_changed(gc, render_config(kconf))
print("lynxconfig -> " + str(gc) + (" (updated)" if generated_changed else " (unchanged)"))

fd, tmp = tempfile.mkstemp(suffix=".h")
os.close(fd)
try:
    kconf.write_autoconf(tmp)
    autoconf = Path(tmp).read_text(encoding="utf-8")
finally:
    os.unlink(tmp)
if "#pragma once" not in autoconf:
    autoconf = "#pragma once\\n\\n" + autoconf

def cmake_escape(value):
    return '"' + value.replace("\\\\", "\\\\\\\\").replace('"', '\\\\"').replace(";", "\\\\;").replace("$", "\\\\$") + '"'

lines = ["# Auto-generated by lynx; do not edit.\\n"]
for sym in kconf.unique_defined_syms:
    if not sym.name:
        continue
    if sym.type in (kconfiglib.BOOL, kconfiglib.TRISTATE):
        value = sym.str_value
    elif sym.type == kconfiglib.STRING:
        value = cmake_escape(sym.str_value or "")
    else:
        value = sym.str_value
    lines.append("set(CONFIG_" + sym.name + " " + value + ")\\n")

autoconf_changed = write_if_changed(CFG["autoconf"], autoconf)
cmake_changed = write_if_changed(CFG["kconfig_cmake"], "".join(lines))
print("autoconf.h -> " + CFG["autoconf"] + (" (updated)" if autoconf_changed else " (unchanged)"))
print("kconfig.cmake -> " + CFG["kconfig_cmake"] + (" (updated)" if cmake_changed else " (unchanged)"))
`;
}

/**
 * Delegate interactive configuration to the installed Lynx CLI. Invoking the
 * package with the configured Python is more reliable than looking for the
 * pip-generated `lynx` wrapper on PATH, especially on Windows.
 */
export function buildMenuconfigCliArgs(projectKey: string): string[] {
  return ['-m', 'lynx_sdk.cli', 'menuconfig', '--project', projectKey];
}

export function menuconfigCommand(cfg: ResolvedConfig): { command: string; args: string[] } {
  return {
    command: getPythonExe(cfg.workspace),
    args: buildMenuconfigCliArgs(cfg.projectKey),
  };
}
