# Lynx SDK for Visual Studio Code

<p align="center">
  <img src="media/icon.png" width="96" alt="Lynx SDK icon">
</p>

Build, configure, flash, monitor, and inspect Telink embedded wireless
projects directly in Visual Studio Code.

The extension is designed around a `lynx.yml` workspace and combines native
VS Code trees, status-bar workflows, focused editor panels, and a real
bidirectional serial terminal.

## Highlights

- **Projects** — select the active project, inspect resolved project details,
  build, configure, clean, flash, and open menuconfig.
- **Kconfig** — resolves project configuration into the build directory and
  generates `lynxconfig`, `autoconf.h`, and `kconfig.cmake`.
- **Flash** — flash the active project or select individual configured images
  from the native Flash tree.
- **Devices** — discover, activate, and reset connected target devices.
- **Serial Monitor** — bidirectional terminal communication with basic and
  advanced UART configuration.
- **Sniffer** — real S2 protocol capture with packet inspection and export.
- **Setup** — environment health, host tools, toolchains, and direct access to
  Lynx extension settings.

## Status-bar workflows

The persistent status bar keeps the common embedded workflow one click away:

- **Clean** — clean the active project's build directory.
- **Build** — build the active project.
- **Flash** — flash the active project.
- **Build, Flash and Monitor** — run the ESP-IDF-style deployment pipeline and
  stop immediately if build or flash fails.
- **Serial Port** — displays the selected port and connects it directly using
  the saved monitor configuration.

The active project selector is also shown in the status bar.

## Requirements

- Visual Studio Code 1.85 or newer.
- A Lynx SDK workspace containing `lynx.yml` or `lynx.yaml`.
- The CMake, toolchain, backend, and Python paths declared by the workspace.
- The Lynx Python CLI for menuconfig:

  ```powershell
  python -m pip install lynx-sdk
  ```

During Lynx CLI development, install the local package instead:

```powershell
python -m pip install -e ..\scripts
```

## Install the extension

Install the packaged VSIX from the Command Palette:

1. Run **Extensions: Install from VSIX...**.
2. Select `vscode-lynx-0.2.4.vsix`.
3. Reload Visual Studio Code when prompted.

For command-line installation:

```powershell
code --install-extension vscode-lynx-0.2.4.vsix
```

## Getting started

1. Open the directory containing `lynx.yml`.
2. Open the **Lynx SDK** Activity Bar view.
3. Use **Setup → Overview** to verify host tools and toolchains.
4. Select the active project from the Projects tree or status bar.
5. Click **Build**, **Flash**, or the combined deployment action.

The extension watches the Lynx manifest and refreshes project data when it
changes.

## Serial Monitor

The native Monitor sidebar contains:

- **Open Serial Monitor** — connect the selected port.
- **Selected Port** — choose a detected port or enter a device path manually.
- **Basic Configuration** — baud rate, line ending, local echo, and receive
  timestamps.
- **Advanced Configuration** — data bits, stop bits, parity, flow control,
  DTR, RTS, exclusive locking, and text/hex receive display.
- **Ports** — all detected ports with USB metadata. The selected port is sorted
  first and marked with a green check.

Inside the terminal:

- Type normally to transmit data to the device.
- Press **Ctrl+]** to disconnect.
- Press **Ctrl+L** to clear the local terminal.
- **Ctrl+C** and other control input are sent to the device.

Monitor selections are saved as global `lynx.monitor.*` settings because
serial hardware is machine-specific.

## Menuconfig and generated configuration

Menuconfig is delegated to the installed Lynx CLI:

```text
<configured-python> -m lynx_sdk.cli menuconfig --project <project-key>
```

The CLI owns interactive manifest resolution and saves the complete generated
configuration to the project's build directory. Source configuration fragments
remain project inputs and are not overwritten during normal operation.

## Useful commands

Open the Command Palette and search for **Lynx**:

| Command | Purpose |
|---|---|
| `Lynx: Build Project` | Build the active or selected project |
| `Lynx: Configure Project` | Run project configuration |
| `Lynx: Clean Build` | Remove active-project build output |
| `Lynx: Menuconfig` | Open interactive Kconfig configuration |
| `Lynx: Flash Write` | Flash the active project |
| `Lynx: Build, Flash and Monitor` | Build, deploy, then connect serial |
| `Lynx: Start Monitor` | Select/configure and open the serial terminal |
| `Lynx: Open Sniffer` | Open the packet sniffer |
| `Lynx: Open Lynx Settings` | Open extension-filtered VS Code settings |

## Extension settings

Run **Lynx: Open Lynx Settings** or use the shortcut in Setup Overview.
Important groups include:

- `lynx.pythonPath`, `lynx.cmakePath`, `lynx.cygwinPath`, and
  `lynx.toolchainPath`.
- `lynx.buildOnSave`, `lynx.buildDebounceMs`, and
  `lynx.showBuildOutputOnStart`.
- `lynx.monitor.*` for serial port, baud, framing, flow control, modem lines,
  display mode, timestamps, and local echo.

See [Extension Settings](docs/settings.md) for the complete reference.

## Development

```powershell
pnpm install
pnpm run compile
pnpm run verify:kconfig
pnpm run verify:monitor
pnpm run bundle
pnpm run build:webview
pnpm exec vsce package --no-dependencies
```

Press **F5** in VS Code to launch an Extension Development Host using the
included `.vscode/launch.json` configuration.

## Documentation

- [Extension overview](docs/overview.md)
- [Host tools](docs/host-tools.md)
- [Settings reference](docs/settings.md)
- [Kconfig v0.2.3 handoff](docs/kconfig-v0.2.3-handoff.md)
- [Serial Monitor v0.2.4 handoff](docs/monitor-v0.2.4-handoff.md)
- [Sniffer v0.2.0 handoff](docs/sniffer-v0.2.0-handoff.md)
- [Setup v0.2.2 handoff](docs/setup-v0.2.2-handoff.md)

## License

Apache License 2.0. See [LICENSE](LICENSE).
