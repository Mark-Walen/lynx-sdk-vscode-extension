# Sniffer v0.2.0 - Handoff

Status of the VSCode extension Sniffer overhaul (0.1.0 -> 0.2.0). All paths
below are relative to the `vscode-lynx/` extension root unless noted.

## 1. What was built

The Sniffer is now a rich, tabbed **React webview in the editor area**, ported
from the AI Studio reference design (`lynx-sniffer-vs-code-extension/`) and
adapted to the **real** S2 binary protocol + Lynx-Wireless decoder. The
existing solid backend (`protocol` / `decoder` / `capture` / `serial` /
`export`) is unchanged in behavior; a new webview build pipeline and a
redesigned host↔webview bridge sit on top of it.

Key shift: the old minimal inline-HTML sidebar view is retired. The sidebar
now hosts a compact launcher; the full UI opens as an editor `WebviewPanel`.
The simulated 802.11 / AT-command model from the AI Studio mock is **dropped** -
the UI shows real Lynx-Wireless fields (`adv_type`, src/dst 16-bit addr, `seq`,
`ttl`, `crc`, `pdu`) on BLE channels 0..39.

## 2. Architecture

```
Editor area
  WebviewPanel (lynx.snifferPanel)  ── src/sniffer/panelProvider.ts
    HTML: nonce-CSP, <link> out/snifferWebview.css, <script nonce> out/snifferWebview.js
    React app                         ── src/webviewSniffer/*
      App.tsx (state + host bridge) → panels (Connection/Channel/Filter)
                                   → tabs (Packets+Inspector / Spectrum / Console / Presets)
                                   → StatusBarStrip
        ↕ postMessage (WebviewToHost / HostToWebview)   ── src/sniffer/messages.ts
  SnifferCapture (real S2 protocol)  ── src/sniffer/capture.ts
    protocol.ts · decoder.ts · serial.ts · export.ts

Sidebar
  lynx.sniffer view (webview)        ── src/views/snifferLauncher.ts  (opens the panel)

Status bar
  sniffer indicator                  ── src/statusBar.ts (setSnifferStatus)
```

Build:
- Host: `tsc -p ./` (excludes `src/webviewSniffer`) then `esbuild` ->
  `out/extension.js` (+ serialport native prebuilds copied to `prebuilds/`).
- Webview: `esbuild` (`src/webviewSniffer/main.tsx` -> `out/snifferWebview.js`,
  React + lucide-react inlined, IIFE) + Tailwind v4 CLI
  (`src/webviewSniffer/index.css` -> `out/snifferWebview.css`).

## 3. File map

### New
| Path | Purpose |
|---|---|
| `src/sniffer/panelProvider.ts` | Editor `WebviewPanel` + serializer; owns `SnifferCapture`, raw-payload ring, packet batching, console log forwarding, host-side export, interactive command parser, status-bar updates |
| `src/sniffer/messages.ts` | `WebviewToHost` / `HostToWebview` message types + shared shapes |
| `src/views/snifferLauncher.ts` | Compact sidebar webview launcher (`command:lynx.sniffer.open` link) |
| `scripts/bundle-webview.mjs` | esbuild (TSX->JS) + Tailwind v4 CLI (CSS); resolves the CLI bin directly (no npx) |
| `src/webviewSniffer/main.tsx` | React entry (`createRoot`, `acquireVsCodeApi` cached) |
| `src/webviewSniffer/App.tsx` | Shell: state, host message wiring, action handlers, layout |
| `src/webviewSniffer/types.ts` | Webview-side type defs (mirror host shapes) + `advTypeName` |
| `src/webviewSniffer/vscodeApi.ts` | `postMessage` helper (single `acquireVsCodeApi`) |
| `src/webviewSniffer/index.css` | Tailwind v4 entry + VSCode var base styling |
| `src/webviewSniffer/tsconfig.json` | `jsx: react-jsx`, `moduleResolution: Bundler`, `noEmit` |
| `src/webviewSniffer/utils/format.ts` | RSSI/adv-type colors, hex/ascii/time formatting, clipboard |
| `src/webviewSniffer/utils/presets.ts` | Real-protocol scan+filter presets |
| `src/webviewSniffer/components/ConnectionPanel.tsx` | Port list, baud, advanced UART, auto-detect, hello/stats |
| `src/webviewSniffer/components/ChannelScanPanel.tsx` | Single vs channel-map (≤5), BLE 0..39 grid, dwell, start/stop |
| `src/webviewSniffer/components/FilterPanel.tsx` | Device-side filter (MAC allow/block ≤4, channel allow/block, RSSI) |
| `src/webviewSniffer/components/PacketsTab.tsx` | Decoder + raw modes, search, pause/scroll/clear, export menu |
| `src/webviewSniffer/components/PacketInspector.tsx` | Decoded field tree + offset/bytes/ASCII hex dump, copy hex |
| `src/webviewSniffer/components/SpectrumTab.tsx` | Stat cards, EVT_STATS panel, channel occupancy 0..39, top transmitters |
| `src/webviewSniffer/components/ConsoleTab.tsx` | Protocol log + interactive binary-command input + quick commands |
| `src/webviewSniffer/components/PresetsTab.tsx` | Apply scan+filter presets |
| `src/webviewSniffer/components/StatusBarStrip.tsx` | In-panel status strip |
| `CHANGELOG.md` | 0.2.0 entry |

### Modified
| Path | Change |
|---|---|
| `package.json` | version `0.2.0`; scripts `build:webview`/`watch:webview`, `vscode:prepublish` += build:webview; deps react/react-dom/lucide-react; dev tailwindcss/@tailwindcss/cli/@types/react/@types/react-dom |
| `tsconfig.json` | exclude `src/webviewSniffer` |
| `src/extension.ts` | import `SnifferPanel` + `SnifferLauncherProvider`; register launcher view + panel serializer; sniffer commands -> `SnifferPanel.show` |
| `src/sniffer/capture.ts` | `CaptureCallbacks.onRawPacket` (raw EVT_PCAP_PACKET payload for export); `openPort(path, opts?)` honors baud/dataBits/stopBits/parity/rtscts |
| `src/sniffer/export.ts` | `writeJsonCapture(path, packets)` (type-only `SnifferPacket` import to avoid runtime cycle) |
| `src/statusBar.ts` | `SnifferStatusState` + `setSnifferStatus` + sniffer status bar item |
| `CLAUDE.md` | Updated architecture, build, file map, deps, gotchas |

### Retired
| Path | Note |
|---|---|
| `src/views/snifferPanel.ts` | Deleted (old inline-HTML sidebar WebviewViewProvider) |
| `src/views/snifferWebview/` | Empty dir, left in place (harmless) |

## 4. Host ↔ webview message contract

Defined in `src/sniffer/messages.ts` (host) and mirrored in
`src/webviewSniffer/types.ts` (webview - kept separate because the webview
bundle cannot import host modules that pull in `vscode`/`serialport`).

**Webview -> Host:** `ready | refreshPorts | detectPort | connect{options} |
disconnect | hello | caps | stats | setChannel | setChannelMap | setFilter |
start{options} | stop | exportBuffer{format} | sendCommand{cmd} |
clearHostBuffer`

**Host -> Webview:** `status{state,packetCount,port,connected,fw} |
packetBatch{packets} | stats{stats} | ports{ports,selectedPort} | log{entry} |
error{message}`

Export (`exportBuffer`) is **host-side**: the provider keeps a raw-payload
ring (cap 50000) + a `SnifferPacket` ring (cap 50000). On export it shows a
save dialog and writes via the existing `PcapngWriter`/`CsvWriter`/`LogWriter`
(pcapng/csv/log) or `writeJsonCapture` (json). Client-side export is limited to
copy-packet-as-hex in the inspector.

Interactive console (`sendCommand`) parses a small command language and
dispatches to capture methods: `hello | caps | stats | set-channel <n> |
set-map <ch>,<ch>[,<ch>] [interval=<ms>] | set-filter <k=v …> | start [opts] |
stop | help`. While capturing, only `stop`/`help` are accepted (port owned by
the capture loop).

## 5. Build & run

```powershell
cd vscode-lynx
pnpm install
pnpm run compile        # host tsc (excludes webview)
pnpm run build:webview  # esbuild + Tailwind -> out/snifferWebview.{js,css}
# optional, for packaged single-file host:
pnpm run bundle         # -> out/extension.js + prebuilds/

# dev watches:
pnpm run watch          # host tsc --watch
pnpm run watch:webview  # webview esbuild --watch + tailwind --watch
```

F5 (Extension Development Host) -> open a folder containing `lynx.yml` (or run
`Lynx: Select Workspace`) -> open the Sniffer via:
- `Lynx: Open Sniffer` command,
- the sniffer indicator in the status bar, or
- the "Open Sniffer Panel" button in the Lynx sidebar Sniffer view.

`vscode:prepublish` (run by `vsce package`) = `compile && bundle && build:webview`.

## 6. Key design decisions & constraints

- **React + Tailwind v4** for the webview (user choice). React/lucide are
  bundled into the webview JS; Tailwind generates a separate CSS file. The
  host (`out/extension.js`) does **not** depend on React.
- **No CSS import in `main.tsx`** - esbuild would try to resolve Tailwind's
  `@import "tailwindcss"` at bundle time. CSS is built by the Tailwind CLI and
  loaded via `<link>` in the panel HTML.
- **CSP**: `default-src 'none'; style-src <cspSource> 'unsafe-inline';
  script-src 'nonce-<nonce>'; img-src <cspSource> data:; font-src <cspSource>`.
  `localResourceRoots` = `out/`.
- **Real protocol only** - no simulator/mock. Discovery = serial port list +
  HELLO auto-detect. Filtering is device-side (`SET_FILTER` selectors); the
  Packets tab has a client-side text search only (no duplicate client filter).
- **Port ownership** - during capture the serial port is owned by the capture
  loop; one-shot console commands are rejected except `stop`.
- **Theme** - base surfaces blend via `--vscode-*` CSS vars; accents keep the
  Lynx dark palette. Multi-theme switching is deferred.
- **serialport v12** uses `rtscts` (boolean), not `flowControl`; `list()`
  return type is opaque and cast.

## 7. Verification status

Verified headlessly (this session):
- Host `tsc -p ./` - clean.
- Webview `tsc -p src/webviewSniffer/tsconfig.json` - clean.
- `pnpm run bundle` - `out/extension.js` (host) + serialport prebuilds OK.
- `pnpm run build:webview` - `out/snifferWebview.js` (~204 KB) +
  `out/snifferWebview.css` (~63 KB) produced.

**Not yet verified (needs you):**
- F5 runtime: webview mounts, tabs render, panels react, message bridge works
  end-to-end with a live panel.
- Real-device capture: connect, auto-detect (HELLO), channel/map config,
  start/stop, packet streaming + decode, stats, export to pcapng/csv/log/json.
- Console interactive commands against real firmware.

## 8. Open items / future work

- **`lynx.sniffer.start/stop/export` commands** currently only reveal the
  panel (they don't drive start/stop/export on an open panel). Could be wired
  to post messages into the active webview.
- **Rich PCAPNG context** - `PcapngWriter` currently stores the raw radio
  payload + a decoder `opt_comment`. Per-packet context (channel, RSSI,
  `timestamp_us`, addr, phy, CRC) is not yet written as PCAPNG options/blocks
  (listed as future work in `docs/lynx-cli/Lynx Sniffer CLI and TUI Design.md`).
- **Session-context export** (config + filter + packets + logs as one bundle)
  is not implemented.
- **Custom TS/JS decoders** - only the built-in `lynx-wireless` decoder is
  available in the extension (Python `module:Class` loading is not). A
  decoder-picker UI could be added.
- **Multi-theme switcher** deferred.
- **`SET_OUTPUT_MODE` / `REBOOT`** protocol commands are future work on the
  firmware side.
- **During-capture streaming export** (`start --file`) still works via
  `StartOptions.exportFile`, but the UI Start flow doesn't expose a file
  picker for it yet (only post-capture export via the Export menu).

## 9. Notes

- **Git**: the `vscode-lynx/` tree does not appear in the parent repo's
  `git status` (it is gitignored from `lynx_sdk`). No commits were made;
  staging/committing is yours.
- **Pre-existing broken `lint` script**: `package.json` `lint` =
  `eslint src --ext ts`, but `eslint` is not in devDependencies. Unrelated to
  this work; the host `tsc` compile is the real typecheck.
- **`pnpm approve-builds`** may be needed for `@serialport/bindings-cpp`
  native rebuild on a fresh machine.
- Memory: `no-co-author-trailer` - no `Co-Authored-By` is added to any commit;
  commits are the user's to make.
