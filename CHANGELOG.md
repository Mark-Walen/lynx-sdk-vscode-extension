# Changelog

## 0.3.1

### Lynx OTA Manager

- Renamed the OTA firmware **type** values to match the firmware contract:
  `module` (0x00), `mcu-control` (0x01), `mcu-driver` (0x02) — formerly
  `ble` / `control` / `driver`. Wire values are unchanged, so this is
  compatible with existing firmware.
- The OTA type select now offers `module`, `mcu-control`, and `mcu-driver`.

## 0.3.0

### Flash / OTA Tool

- Added a **Flash / OTA Tool** editor panel (`lynx.flash.openTool`) with two
  tabs — **Device Flash** and **Lynx OTA Manager**. Launched from the new
  **Open Flash / OTA Tool** button in the Flash sidebar tree, it opens directly
  on the OTA tab.
- **Device Flash** drives the `mcumgr` CLI for MCUboot/SMP images over serial
  or BLE: image list, upload, erase, test, and confirm. The flash backend is
  selectable via `lynx.flash.backend` (`bdt` | `mcumgr`); `lynx.mcumgr.*`
  settings cover the executable path, connection type, serial port/baud, BLE
  peer, timeout, MTU, and the `imgtool` key path.
- `mcumgr` and `imgtool` are now optional host tools: auto-detected (setting →
  PATH) with no warning when missing. A clear error is reported only when an
  operation is actually invoked, and the same applies to a missing serial port
  or BLE peer.
- **Lynx OTA Manager** drives the tested Python CLI
  (`<python> -m lynx_sdk.cli ota upgrade`) over **UART** and **BLE** connection
  tabs, with a generated-command preview and live progress streamed to the Lynx
  OTA output channel.
- The BLE connection tab adds a **scan device table** (Name | MAC | RSSI) with
  address/name search, adv-data and advertising-type filters, an RSSI threshold
  slider, and brand-exclusion pills (Apple / Microsoft / Samsung / Google /
  Bluetooth Mesh / Beacons / …). Expanding a row shows full advertising details
  (device type, advertising type, flags, TX power, appearance, service UUIDs,
  manufacturer data, raw hex).
- Clicking **Target** on a scan row selects that device as the OTA target
  (fills address + name); the selected device is pinned to the top and exempt
  from all filters.

## 0.2.4

### Interactive serial monitor

- Fixed serial opening by using an explicit `SerialPort.open()` lifecycle with
  `autoOpen: false`, actionable errors, and clean disconnect handling.
- Terminal input is now streamed to the device as typed instead of treating
  every keypress as a complete CRLF-terminated line.
- Added basic configuration for baud rate, transmitted line ending, local
  echo, and receive timestamps.
- Added advanced configuration for data/stop bits, parity, RTS/CTS or
  XON/XOFF flow control, DTR/RTS, exclusive locking, and text/hex receive mode.
- Port selection shows USB metadata, remembers the last port, and supports
  manually entered device paths.
- Added a native Monitor sidebar tree with one-click connect, detected ports,
  and directly editable Basic and Advanced configuration groups.
- The monitor status-bar item shows the active port and returns to its launch
  state after disconnect.
- Added persistent Clean, Build, Flash, and Serial status-bar actions. Clean,
  Build, and Flash execute against the active project; individual-image
  flashing remains in the native Flash sidebar.
- The Serial status item shows the selected port and connects it immediately
  with saved settings. The Monitor Ports tree lists all detected ports and
  clearly marks the selected port.
- Added an ESP-IDF-style **Build, Flash and Monitor** status action. It stops
  on build or flash failure and opens Serial Monitor only after deployment
  succeeds.
- Added an Open Lynx Settings shortcut to the Setup overview.
- Added a repository-local `.gitignore` for dependencies, generated output,
  VSIX packages, test downloads, logs, and local-only settings.
- Added a comprehensive project README covering installation, workflows,
  serial configuration, commands, settings, development, and documentation.

## 0.2.3

### CLI v2.1 configuration parity

- Kconfig input resolution now matches the CLI: `prj_conf`, then legacy
  `default`, then legacy `lynx_base/lynxconfig`.
- Source fragments remain source-controlled inputs; the full resolved
  configuration is always generated as `build-dir/lynxconfig`.
- `autoconf.h` and `kconfig.cmake` are generated from the resolved build
  `lynxconfig`, with write-if-changed behavior.
- Incremental checks now include source-config, root Kconfig, generated config,
  and both generated outputs.
- Menuconfig is delegated to the installed Lynx CLI using
  `<configured-python> -m lynx_sdk.cli menuconfig --project <name>`. The CLI
  owns resolver behavior, its vendored frontend, and build-dir `lynxconfig`;
  the reusable VS Code terminal can launch it again after a session exits.
- Added `pnpm run verify:kconfig` for precedence, output, and freshness checks.

## 0.2.2

### Setup workspace

- Rebuilt the Setup editor panel around three persistent tabs matching the
  AI Studio reference: Overview, Host Tools, and Toolchains.
- Overview now presents live environment readiness, active toolchain, target
  hardware, Sniffer readiness, and shortcuts to Sniffer, Flash, and dependency
  checks.
- Host Tools now uses a structured table with real category, detected version,
  binary path, and status data.
- Toolchains now render as workspace-backed cards. Selecting a default
  toolchain persists `defaults.toolchain` in `lynx.yml`.
- Native Setup tree nodes open their corresponding editor tab directly.

## 0.2.1

### Native VS Code SDK experience

- Projects remain in the native sidebar with hover shortcuts; clicking a
  project now selects it and opens an AI Studio-inspired details card.
- Setup remains a native health tree; Overview now opens a visual host-tool
  and toolchain status panel instead of Markdown documentation.
- Devices use a polished native tree with connected styling, rich tooltips,
  and inline activate/reset actions.
- Flash is now a native project/image tree. Every configured flash image is
  selectable and can be flashed individually at its configured address.
- Added a persistent Monitor button to the native VS Code status bar.
- Preserved the complete real S2/Lynx-Wireless Sniffer editor UI.

## 0.2.0

### Sniffer - full editor-panel UI overhaul

The Sniffer is now a rich, tabbed React webview that opens in the editor area
(via `Lynx: Open Sniffer` or the status-bar / sidebar launcher), replacing the
minimal inline-HTML sidebar view. The real S2 binary-protocol backend
(`protocol` / `decoder` / `capture` / `serial` / `export`) is unchanged; the
UI is rebuilt on top of it.

Reference design: `lynx-sniffer-vs-code-extension/` (AI Studio), adapted to the
real Lynx-Wireless protocol model (no simulated 802.11/AT-command layer).

#### New UI
- **Packets tab** - decoder view (adv_type badges, src/dst addr, seq, TTL, RSSI
  color, CRC OK/FAIL, decoded summary) and raw hex/ASCII view; in-table search;
  pause/resume; auto-scroll; clear; split **Packet Inspector** with a decoded
  field tree + offset/bytes/ASCII hex dump (byte hover highlight, copy-as-hex).
- **Spectrum tab** - stat cards, device `EVT_STATS` panel, channel-occupancy
  bars for BLE channels 0..39, and a top-transmitters table.
- **Console tab** - real protocol/command log (commands sent, events received,
  STATS, errors) with an interactive command input mapped to the binary
  protocol (`hello`, `stats`, `set-channel`, `set-map`, `set-filter`,
  `start`, `stop`). Non-AT.
- **Presets tab** - apply real-protocol scan+filter presets.
- **Sidebar panels** - Connection (real port list, baud, advanced UART,
  auto-detect via HELLO, hello/stats), Channel & Scan (single vs channel-map
  ≤5, BLE 0..39 grid, dwell), Device Filter (MAC allow/block ≤4, channel
  allow/block, RSSI range).
- **Status bar** - sniffer indicator (connection, channel, pkt/s, captured).

#### Build pipeline
- New webview build: React + Tailwind v4 + lucide-react, bundled by esbuild to
  `out/snifferWebview.js` + `out/snifferWebview.css` (`pnpm run build:webview`).
- Host bridge redesigned: `src/sniffer/panelProvider.ts` (editor `WebviewPanel`
  + serializer), `src/sniffer/messages.ts`, raw-payload ring for post-capture
  export, host-side PCAPNG/CSV/Log/JSON export.

#### Other
- `capture.ts`: `openPort` honors advanced serial params; new `onRawPacket`
  callback for post-capture export.
- `export.ts`: `writeJsonCapture` for JSON export.
- `statusBar.ts`: sniffer status item.
- Version bump 0.1.0 -> 0.2.0.
