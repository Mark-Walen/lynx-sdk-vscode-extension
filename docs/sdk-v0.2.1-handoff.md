# Lynx SDK Native UI v0.2.1 - Handoff

## Direction

The extension uses native VS Code surfaces wherever they are sufficient.
Editor webviews are reserved for information-dense Project details, Setup
overview, and the existing real Sniffer.

The AI Studio project remains a visual reference only. Its simulated data and
browser-side backends are not used.

## Surface map

| Feature | VS Code surface | Behavior |
|---|---|---|
| Setup | Native tree + editor webview | Overview opens a visual host-tool/toolchain health panel; detailed tool nodes and actions remain native |
| Projects | Native tree + editor webview | Clicking a project selects it and opens its details card; Build/Configure/Clean/Flash remain inline hover actions |
| Devices | Native tree only | Backend-discovered devices use connected styling, rich tooltips, and inline Activate/Reset actions |
| Flash | Native tree only | Projects expand to all configured images; click selects an image and the lightning actions flash exactly that image |
| Monitor | Status bar + terminal | The permanent Monitor status item opens the existing native VS Code serial terminal |
| Sniffer | Sidebar launcher + editor webview | The real v0.2.0 S2/Lynx-Wireless capture UI remains unchanged |

## New implementation files

- `src/views/projectDetailsPanel.ts`
- `src/views/setupOverviewPanel.ts`
- `src/providers/flash.ts`

The previous Flash sidebar webview (`src/views/flashPanel.ts`) is retired.

## Multi-image flashing

The native Flash tree lists every `projects.<name>.flash.images[]` entry from
`lynx.yml`, including its configured address. Relative image paths resolve
against the project's full build directory before invoking the existing flash
backend. Images can be flashed from their inline lightning action or selected
first and flashed from the Flash view title action.

## Verification

```powershell
pnpm run compile
pnpm exec tsc -p src/webviewSniffer/tsconfig.json --noEmit
pnpm run bundle
pnpm run build:webview
pnpm exec vsce package --no-dependencies
```

F5 interaction and hardware operations require manual verification in the
Extension Development Host.
