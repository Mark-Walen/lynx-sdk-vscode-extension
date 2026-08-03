# CLAUDE.md - Lynx SDK VSCode Extension

## Overview

Pure TypeScript VSCode extension wrapping the Lynx SDK build/flash/sniffer/monitor workflow. Python runs one-shot Kconfig generation and the installed Lynx CLI owns interactive menuconfig. No persistent server - direct `child_process.spawn`.

## Architecture

```
extension.ts (activate) -> parses lynx.yml (js-yaml) -> registers:
  - TreeDataProviders: Projects, Devices, Setup
  - WebviewViewProvider: Sniffer launcher (inline HTML)
  - WebviewPanels: Project details, Setup overview (inline HTML), Sniffer (React)
  - Commands: build, configure, clean, menuconfig, flash, device, sniffer, monitor
  - StatusBar: project selector, build state, device indicator, sniffer indicator
  - OutputChannels: "Lynx Build", "Lynx", "Lynx Sniffer"
  - Diagnostics: GCC regex -> Problems pane (200ms debounced batch flush)
```

## Key design decisions

- **No Python server.** Extension spawns cmake/make/BDT tool directly. Sniffer uses `serialport` npm. Monitor uses VSCode Pseudoterminal API.
- **Kconfig follows CLI v2.1.** Source input precedence is `prj_conf > default (legacy) > lynx_base/lynxconfig (legacy)`. The full resolved config is always `build-dir/lynxconfig`; only it feeds `autoconf.h` and `kconfig.cmake`. Outputs use write-if-changed semantics and Kconfig/source/generated mtimes drive incremental regeneration.
- **Menuconfig belongs to Lynx CLI.** The extension runs `<configured-python> -m lynx_sdk.cli menuconfig --project <key>` from the manifest root. `TerminalManager.executeCommand()` reuses the terminal after a session exits and does not overwrite an active TUI.
- **Monitor is a real bidirectional PTY.** `src/monitor/commands.ts` explicitly opens `serialport` with basic/advanced framing and flow-control options. Terminal input is streamed to the device; Ctrl+] disconnects and Ctrl+L clears locally.
- **Monitor configuration is native UI.** `src/providers/monitor.ts` exposes connection, detected ports, and editable basic/advanced `lynx.monitor.*` values in the sidebar. Persistent status actions build/flash the active project and open Serial Monitor; Setup overview links directly to `@ext:telink.Lynx` settings.
- **Combined deploy workflow is failure-aware.** `lynx.buildFlashMonitor` awaits active-project build and flash success before opening Serial Monitor, matching the ESP-IDF one-click workflow.
- **Prefer native VS Code UI.** Setup, Projects, Devices, and Flash are TreeDataProviders; Monitor is a status-bar command that opens a Pseudoterminal. Project details and Setup overview use focused editor webviews. Only the Sniffer uses the React/Tailwind bundle.
- **Setup panel (0.2.2)** has Overview / Host Tools / Toolchains tabs in one retained editor panel. It displays only real workspace/tool probe data. `Set Active` updates `defaults.toolchain` in `lynx.yml`; native Setup tree roots navigate to the matching tab.
- **Sniffer backend is real-protocol only.** `src/sniffer/{protocol,decoder,capture,serial,export}.ts` speak the S2 binary protocol + Lynx-Wireless decoder (no simulated/AT-command layer). All serial/protocol work is host-side; the webview is presentation.
- **Sniffer protocol ported** from Python `struct.pack/unpack` to Node `Buffer.readUInt16LE/readBigUInt64LE`.
- **serialport npm** has no `PortInfo` export in v12. Cast `SerialPort.list()` result as `{ path: string; manufacturer?: string }[]`. v12 uses `rtscts` (boolean), not `flowControl`.

## Compile & debug

```powershell
cd vscode-lynx
pnpm install
pnpm run compile        # tsc -p ./ (host only; webview excluded from host tsconfig)
pnpm run build:webview  # esbuild + Tailwind -> out/snifferWebview.{js,css}
pnpm run bundle         # esbuild -> out/extension.js (host) + serialport prebuilds
# dev watches:
pnpm run watch          # host tsc --watch
pnpm run watch:webview  # webview esbuild --watch + tailwind --watch
```

F5 -> Extension Development Host -> Open Folder with `lynx.yml` -> see Lynx icon in activity bar. Click a project for its editor details, Setup > Overview for setup health, or open the real Sniffer from its sidebar launcher.

## File structure

| Module | Source | Purpose |
|---|---|---|
| Activation | `src/extension.ts` | activate/deactivate, all command registration |
| Workspace | `src/workspace/*` | js-yaml loader, types, resolver (mirrors Python workspace.py) |
| Build | `src/build/*` | executor (streaming spawn), cmake args, kconfig subprocess, commands |
| Flash | `src/flash/*` | Telink BDT backend, flashWrite/flashErase commands |
| Device | `src/device/commands.ts` | listDevices/resetDevice/activateDevice via BDT |
| Sniffer host | `src/sniffer/*` | binary protocol, decoder, serial wrapper, capture engine, export (PCAPNG/CSV/Log/JSON), editor-panel provider, messages |
| Sniffer webview | `src/webviewSniffer/*` | Real React + Tailwind capture panels/tabs |
| Project/Setup panels | `src/views/{projectDetailsPanel,setupOverviewPanel}.ts` | Focused inline-HTML editor cards |
| Flash tree | `src/providers/flash.ts` | Native multi-image flash selection and actions |
| Monitor | `src/monitor/commands.ts` | Pseudoterminal + serialport |
| UI views | `src/views/*` | Sniffer launcher plus focused Project/Setup editor panels |
| Diagnostics | `src/diagnostics/gccMatcher.ts` | GCC regex -> vscode.DiagnosticCollection |
| Status bar | `src/statusBar.ts` | Project name, build state, device, sniffer indicator |
| Webview build | `scripts/bundle-webview.mjs` | esbuild (TSX->JS) + Tailwind v4 CLI (CSS) |
| VSCode config | `package.json` | All commands, views, menus, settings, problemMatcher, taskDefinition |

## Package dependencies

- `js-yaml` - lynx.yml parsing
- `serialport` - sniffer UART + monitor serial
- `react`, `react-dom`, `lucide-react` - sniffer webview UI (bundled into the webview, not the host)
- dev: `tailwindcss` + `@tailwindcss/cli` (webview CSS), `esbuild` (host + webview bundles)
- No Python packages needed.

## Gotchas

- `pnpm approve-builds` may be needed for `@serialport/bindings-cpp` native build
- Extension activates on `workspaceContains:lynx.yml` or `onCommand:lynx.selectWorkspace`
- Command palette entries gated by `lynx:workspaceLoaded` context key
- Build cancel uses AbortController -> SIGTERM -> SIGKILL after 5s
- Serialport `list()` return type is opaque - cast to `{ path: string; manufacturer?: string }[]`
- Host `tsconfig.json` uses `strict: true`, `module: Node16`, `target: ES2022` and **excludes** `src/webviewSniffer` (it has its own `tsconfig.json` with `jsx: react-jsx`, `moduleResolution: Bundler`).
- The webview loads `out/snifferWebview.js` via a nonce-gated `<script>` and `out/snifferWebview.css` via `<link>`; `localResourceRoots` is `out/`. Do **not** `import './index.css'` in `main.tsx` - esbuild would try to resolve Tailwind's `@import "tailwindcss"` at bundle time. The CSS is built separately by the Tailwind CLI.
- `pnpm run build:webview` must run before packaging/publishing (`vscode:prepublish` does compile + bundle + build:webview).
- During capture the sniffer owns the serial port; console commands other than `stop` are rejected while capturing.
