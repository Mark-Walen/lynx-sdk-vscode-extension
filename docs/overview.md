# Lynx SDK Extension — Overview

The Lynx SDK VSCode extension wraps the Lynx SDK build / flash / sniffer / monitor
workflow for Telink RISC-V BLE Mesh development. It has **no Python server** and
**no persistent daemon** — it spawns `cmake`, `make`, the Telink BDT tool,
one-shot Kconfig generation, and Lynx CLI for interactive menuconfig.

## What it provides

| Area | Where | What |
|---|---|---|
| **Projects** | Sidebar view | Build, configure, clean, menuconfig per `lynx.yml` project |
| **Devices** | Sidebar view | List / activate / reset connected debuggers via BDT |
| **Flash** | Sidebar view | Write / erase firmware, image-plan preview |
| **Sniffer** | Sidebar view | Live BLE Mesh capture, PCAPNG/CSV/Log export |
| **Monitor** | Status bar / terminal | Configurable bidirectional UART terminal with text and hex receive modes |
| **Setup** | Sidebar view (this one) | Host-tool / toolchain status at a glance |

Clean, Build, active-project Flash, and the selected Serial port have
persistent status-bar actions. A combined **Build, Flash and Monitor** action
runs those steps in sequence and stops on failure. The Setup overview provides
a direct shortcut to the extension's VS Code settings.

## Getting started

1. **Open** a folder containing `lynx.yml` (the SDK root). The extension
   auto-activates on `workspaceContains:lynx.yml`.
2. **Check the Setup view** — expand *Host Tools* and *Toolchains* and make sure
   everything is green. Red items link to the relevant docs/settings.
3. **Select a project** from the status bar or the Projects view.
4. **Build** with the ▶ button, **Flash** from the Flash panel, **Monitor** via
   the command palette (`Lynx: Start Monitor`).

## How it finds things

The extension reads `lynx.yml` at the workspace root for: toolchains, backends,
boards, CMake config, env (cygwin/python), and projects. Paths in `lynx.yml` may
use `~` (home) and relative paths — they are expanded against the workspace root.

VSCode settings (`lynx.*`) can override a few things, notably `lynx.pythonPath`.

See [Host Tools](host-tools.md) and [Toolchains](toolchains.md) for prerequisites.
