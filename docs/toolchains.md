# Toolchains

Lynx targets Telink RISC-V MCUs (TL321X primary; also TL322X/TL721X/B91/B92).
Firmware is cross-compiled with the GCC toolchain
`nds32le-elf-mculib-v5` (Andes NDS32, little-endian).

## Configuration

Toolchains are declared in `lynx.yml`:

```yaml
toolchains:
  tl32_gcc_v5:
    name: "TL32 ELF MCULIB V5 GCC12.2"
    path: ~/.Telink_Tools/V53x_Windows/toolchains/nds32le-elf-mculib-v5
    arch: nds32le
    vendor: telink

defaults:
  toolchain: tl32_gcc_v5
```

A project selects one via `toolchain: tl32_gcc_v5` (or inherits `defaults.toolchain`).

## How the extension uses it

At configure time the extension passes (forward-slashed for CMake):

```
-DTOOLCHAIN_NAME=TL32 ELF MCULIB V5 GCC12.2
-DTOOLCHAIN_PATH=C:/Users/.../nds32le-elf-mculib-v5
-DCMAKE_C_COMPILER_FORCED=1
-DCMAKE_CXX_COMPILER_FORCED=1
-DCMAKE_TOOLCHAIN_FILE=cmake/toolchain-nds32le-elf.cmake   (from project cmake.defines)
```

`CMAKE_TOOLCHAIN_FILE` (a project define) points the compiler at
`<toolchain_path>/bin/nds32le-elf-gcc`. The forced-compiler flags let CMake
accept the cross-compiler without a try-compile.

## Setup view

The *Toolchains* node lists every entry from `lynx.yml` `toolchains:` with its
name, arch, and resolved path. Each item is green when the path exists, red when
it doesn't.

## Adding / changing a toolchain

1. Install the toolchain (Telink-provided, under `~/.Telink_Tools/...`).
2. Add an entry under `toolchains:` in `lynx.yml`.
3. Point a project at it with `toolchain: <key>`, or set `defaults.toolchain`.
4. Reload the workspace (`Lynx: Refresh Projects`) - the Setup view re-checks.

## Override

- `LYNX_TOOLCHAIN` env var overrides the selected toolchain key.
- The `lynx.toolchainPath` setting overrides the path from `lynx.yml`.
