# Serial Monitor v0.2.4 - Handoff

## Entry point

Click **Monitor** in the VS Code status bar or run **Lynx: Start Monitor**.
Choose a detected port or enter a device path manually, then:

- **Connect** uses the saved configuration;
- **Basic configuration** selects baud, Enter line ending, local echo, and
  receive timestamps;
- **Advanced configuration** additionally selects framing, flow control,
  DTR/RTS, exclusive locking, and text/hex receive display.

Selections are persisted as global `lynx.monitor.*` settings because serial
hardware is machine-specific.

The native **Monitor** sidebar exposes the same model:

- **Open Serial Monitor** connects the selected port with saved settings;
- **Selected Port** chooses a detected or manually entered port;
- **Basic Configuration** edits baud, line ending, echo, and timestamps;
- **Advanced Configuration** edits framing, flow control, modem lines,
  locking, and receive display;
- **Detected Ports** shows USB metadata and connects a port on click.

The view-title refresh button scans ports again.

The status bar displays the saved port. Clicking it connects that port
directly with the saved configuration; when no port is saved, it asks for one
once and then connects. In the tree, the selected port is sorted first and
marked with a green check. A manually configured but currently unavailable
port remains visible as `not detected`.

## Communication

The PTY explicitly creates the port with `autoOpen: false`, installs data,
error, and close listeners, and then calls `open()`. Once connected, terminal
input is transmitted as typed. Enter is translated according to
`lynx.monitor.lineEnding`.

- Ctrl+] disconnects.
- Ctrl+L clears the local terminal.
- Ctrl+C and other input are sent to the device.
- Text receive mode streams UTF-8 and normalizes device line endings for the
  VS Code terminal.
- Hex receive mode renders each received chunk as hexadecimal bytes.

## Verification

```powershell
pnpm run verify:monitor
pnpm run compile
pnpm run bundle
pnpm exec vsce package --no-dependencies
```
