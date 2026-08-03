# Host Tools

The extension drives four host tools. The **Setup** view checks each one and shows
green/red status. This page explains what each is, where it lives, and the
common pitfalls.

## Installing / selecting a tool

In the Setup view, each host-tool row has inline actions (shown on hover):

| Action | Meaning |
|---|---|
| 🔍 **Select Path** | Pick an existing install (file for CMake/Python, folder for Cygwin) and save it to the matching `lynx.*` setting. |
| ☁ **Install via winget** | Run `winget install --id <pkg>` in a *Lynx Setup* terminal. Available for CMake and Python only. |

After selecting a path or finishing a winget install, click ↻ (Refresh) to re-run
the health check. BDT has no winget package - point `lynx.yml` `backends.<key>.executable`
at it (Telink-provided, under `~/.Telink_Tools/BDT/...`).

## 1. CMake

Build system driver. Configured in `lynx.yml`:

```yaml
cmake:
  path: ~/.Telink_Tools/cmake-4.0.2-windows-x86_64/bin/cmake.exe
  default_generator: "Unix Makefiles"
```

- The Setup view checks that `cmake.path` (after `~` expansion) exists.
- If empty, the extension falls back to `cmake` on `PATH`.
- The generator defaults to `Unix Makefiles` (driven through Cygwin `make.exe`).

## 2. Cygwin (make)

On Windows the `Unix Makefiles` generator needs Cygwin's `make.exe`. Configured
in `lynx.yml`:

```yaml
env:
  cygwin: ~/.Telink_Tools/V53x_Windows/cygwin/bin
```

- The extension prepends this directory to `PATH` for cmake/make spawns (as
  `-DCMAKE_MAKE_PROGRAM=<cygwin>/make.exe`).
- **PATH casing**: the extension preserves the original `PATH` env key
  (`Path` on Windows) when prepending, so your full PATH (including Python,
  toolchain, etc.) is never lost.

## 3. Python + Lynx CLI

Python runs one-shot Kconfig generation. The installed `lynx-sdk` package owns
interactive `menuconfig` and includes its Python dependencies.

- Configured via `env.python` in `lynx.yml` and the `lynx.pythonPath` setting.
  Resolution rule:
  1. **lynx.yml `env.python` is authoritative** when present (it's the project
     source of truth, checked into the repo).
  2. When lynx.yml has **no** `env.python`, the `lynx.pythonPath` setting is
     used; if that's empty too, the **system env python** (`python3`/`python`/`py`
     on PATH) is used.
  3. If **both** lynx.yml and `lynx.pythonPath` are set **and differ**, the
     extension warns and asks which one wins. Picking *lynx.yml* overwrites the
     setting; picking *setting* overwrites `env.python` in `lynx.yml`/`lynx.yaml`.
     (When lynx.yml is set and the setting is empty, the setting is auto-mirrored
     to lynx.yml's value for display.)
- The extension probes `python3` -> `python` -> `py` and picks the first that
  prints a real `Python x.y.z` version. This rejects the **Windows Store
  `python3` alias stub** (which prints "Python was not found..." with no
  version). A path that points at a **directory** (e.g. `E:\env\python`) is
  auto-completed with `python.exe`.
- Install Lynx CLI for the resolved interpreter:

  ```powershell
  python -m pip install lynx-sdk
  ```

- To use a specific interpreter, set `env.python` in `lynx.yml` (project-wide) or,
  if lynx.yml has no `env.python`, set `lynx.pythonPath` (machine-local). A path
  to the `.exe` **or** its containing folder both work.

> The extension host process may have a narrower `PATH` than your terminal. If
> `python` works in PowerShell but the build says `'python' is not recognized`,
> point `lynx.pythonPath` at the absolute `.exe` path.

## 4. BDT (Cmd_download_tool.exe)

The Telink download tool for flash/erase/reset/activate. Configured in
`lynx.yml` under `backends`:

```yaml
backends:
  telink_evk:
    type: process
    executable: ~/.Telink_Tools/BDT/BDT/release_v5.9.1/config/Cmd_download_tool.exe
    default_device_id: 1
    capabilities: [write, erase, reset, protect, activate]
```

- The Setup view checks that `executable` (after `~` expansion) exists.
- The vendor tool uses a **positional** interface, not long flags:

  | Op | Command |
  |---|---|
  | list | `all` |
  | activate | `<did> <chip> ac` |
  | reset | `<did> <chip> rst -f` |
  | write | `<did> <chip> wf 0x<addr> -i <file>` |
  | erase | `<did> <chip> wf 0x<addr> -s <size> -e` |
  | protect | `<did> <chip> lf 0x<addr> <kb>` |

  `<did>` is the device id (defaults to `default_device_id: 1`); `<chip>` comes
  from the resolved board (e.g. `TL321X`).

## Troubleshooting

| Symptom | Cause / Fix |
|---|---|
| `spawn python3 ENOENT` | `python3` not on PATH. Let the resolver fall back, or set `lynx.pythonPath` to an absolute `python.exe`. |
| `Kconfig generation failed (exit 1)` | Lynx CLI dependencies are not installed for the resolved interpreter. `python -m pip install lynx-sdk`. |
| `Invalid character escape '\w'` (CMake) | Windows backslash paths reaching CMake. Fixed by forward-slash conversion - ensure you're on a current build. |
| `spawn ~/.Telink_Tools/... ENOENT` | `~` not expanded. Fixed in the backend - ensure `executable` is a real path. |
| Device activate/reset `exit 4612/4613` | Wrong BDT args or device id. The extension now uses the positional interface; click the device in the Devices view to pass the right id. |
