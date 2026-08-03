# Setup Webview v0.2.2 - Handoff

## UI

`src/views/setupOverviewPanel.ts` implements one retained editor panel with:

- Overview: environment hero, readiness metrics, active toolchain, target
  hardware, Sniffer state, capability cards, and production command shortcuts.
- Host Tools: real tool status table with category, requirement, detected
  version, resolved binary path, and readiness state.
- Toolchains: cards generated from `toolchains` in `lynx.yml`, with the current
  default highlighted.

The native Setup tree remains the primary navigation. Clicking Overview, Host
Tools, or Toolchains opens the matching editor tab.

## Real data only

The panel does not use the AI Studio mock tool list. Current host probes cover
CMake, Cygwin Make, Python plus kconfiglib, and the configured Telink BDT
backend. Toolchain cards come directly from the active workspace.

## Toolchain selection

The `Set Active` action calls `lynx.setup.selectToolchain`, updates
`defaults.toolchain` in the workspace manifest, reloads workspace state, and
refreshes both the native tree and open Setup panel.

## Verification

Host TypeScript, Sniffer webview TypeScript, extension bundling, webview
bundling, and VSIX packaging are required before release. F5 visual inspection
remains the final runtime check.
