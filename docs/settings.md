# Extension Settings

All settings live under the **Lynx SDK** section of VSCode Settings, and are
prefixed `lynx.*`. Path settings are **overrides** - when empty (the default),
the extension uses the value from `lynx.yml`.

| Setting | Default | Description |
|---|---|---|
| `lynx.cmakePath` | `""` | Override CMake executable. Empty = `lynx.yml` `cmake.path`, else `cmake` on PATH. |
| `lynx.pythonPath` | `""` | Python interpreter for Kconfig and Lynx CLI. lynx.yml `env.python` is authoritative when present; this setting overrides only when lynx.yml is absent (empty = probe `python3`/`python`/`py` on PATH). Install `lynx-sdk` into this interpreter. If both are set and differ, the extension warns and asks which wins. |
| `lynx.cygwinPath` | `""` | Override the Cygwin bin dir (for `make.exe` on Windows). Empty = `lynx.yml` `env.cygwin`. |
| `lynx.toolchainPath` | `""` | Override the toolchain path. Empty = the path in `lynx.yml` `toolchains.<key>.path`. |
| `lynx.defaultBaudRate` | `115200` | Serial baud rate for the sniffer and monitor. |
| `lynx.monitor.port` | `""` | Last selected monitor port; an empty value prompts from detected ports. |
| `lynx.monitor.baudRate` | `115200` | Monitor-specific serial baud rate. |
| `lynx.monitor.dataBits` | `8` | Data bits: 5, 6, 7, or 8. |
| `lynx.monitor.stopBits` | `1` | Stop bits: 1, 1.5, or 2. |
| `lynx.monitor.parity` | `"none"` | Parity: none, even, odd, mark, or space. |
| `lynx.monitor.flowControl` | `"none"` | None, hardware RTS/CTS, or software XON/XOFF. |
| `lynx.monitor.lineEnding` | `"crlf"` | CRLF, LF, CR, or no bytes when Enter is pressed. |
| `lynx.monitor.localEcho` | `false` | Echo transmitted input in the terminal. |
| `lynx.monitor.timestamp` | `false` | Timestamp received text lines. |
| `lynx.monitor.dtr` | `true` | Assert DTR after opening. |
| `lynx.monitor.rts` | `true` | Assert RTS after opening. |
| `lynx.monitor.lock` | `true` | Request exclusive serial-port access. |
| `lynx.monitor.receiveMode` | `"text"` | Render received bytes as UTF-8 text or hexadecimal. |
| `lynx.buildOnSave` | `false` | Auto-build the active project when a source file is saved (debounced). |
| `lynx.buildDebounceMs` | `800` | Debounce window for build-on-save. |
| `lynx.showBuildOutputOnStart` | `true` | Reveal the *Lynx Build* output channel when a build starts. |

## Precedence

For the path settings, precedence is:

```
VSCode setting (lynx.*)  >  lynx.yml  >  hardcoded fallback
```

So a `lynx.yml` checked into the repo defines the team defaults, and an
individual developer overrides only what they need via VSCode settings
(without editing `lynx.yml`).

## Common overrides

**Python isn't found in the extension host** (the extension host has a narrower
`PATH` than your terminal):

```json
"lynx.pythonPath": "E:\\workspace\\env\\python\\python.exe"
```

**Custom CMake / toolchain location** for this machine:

```json
"lynx.cmakePath": "C:\\bin\\cmake\\bin\\cmake.exe",
"lynx.toolchainPath": "C:\\toolchains\\nds32le-elf-mculib-v5"
```

**Build on save** for a tight edit-build loop:

```json
"lynx.buildOnSave": true,
"lynx.buildDebounceMs": 600
```

Build-on-save triggers only for files under the workspace source dir, skips the
`cmake_builds/` and `out/` directories, and cancels any in-flight build before
starting a new one.

## Opening this doc

Run **Lynx: Open Setup Documentation** from the command palette (or the book
button in the Setup view title) and pick *Settings*. The settings themselves are
edited in the standard VSCode Settings UI under **Lynx SDK**.
