# Kconfig and Menuconfig v0.2.3 - Handoff

## CLI parity

The extension now mirrors `scripts/lynx_sdk/core/kconfig.py` and the Lynx
Configuration System Design.

Source input precedence:

```text
kconfig.prj_conf
  > kconfig.default                 (legacy project lynxconfig)
  > <lynx_base>/lynxconfig          (legacy fallback)
```

The selected source file expresses project intent. It is loaded through the
root Kconfig and resolved into:

```text
<full-build-dir>/lynxconfig
<full-build-dir>/kconfig.cmake
<full-build-dir>/lynx/include/generated/autoconf.h
```

The source config is never overwritten during normal build or menuconfig.

## Incremental behavior

Regeneration occurs when:

- generated `lynxconfig` is missing;
- either generated output is missing;
- the selected source fragment is newer than generated `lynxconfig`;
- root Kconfig or generated `lynxconfig` is newer than the generated outputs;
- the caller explicitly forces configuration.

Generated files are only rewritten when their content changes.

## Reusable menuconfig terminal

Menuconfig uses `TerminalManager.executeCommand`. The terminal is retained per
project. Shell execution events mark it busy while the TUI is running and
available after it exits. A later click runs the command again in the same
terminal rather than only focusing it.

The extension delegates menuconfig to the installed CLI from the manifest root:

```text
<configured-python> -m lynx_sdk.cli menuconfig --project <project-key>
```

This keeps manifest resolution, `menuconfig_l`, and build-dir `lynxconfig`
ownership inside Lynx CLI. Install it into the configured interpreter with
`python -m pip install lynx-sdk`.

## Verification

```powershell
pnpm run verify:kconfig
pnpm run compile
pnpm run bundle
pnpm run build:webview
pnpm exec vsce package --no-dependencies
```
