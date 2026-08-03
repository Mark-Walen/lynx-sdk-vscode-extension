/**
 * Strip ANSI escape sequences from a string.
 *
 * make/cmake emit color codes (e.g. "\x1b[32m...\x1b[0m") which render as
 * literal "[32m" junk in VSCode output channels. Removing them keeps the
 * build log readable and ensures the GCC diagnostic regex (file:line:col)
 * can match colorized error lines.
 */

// CSI sequences:  \x1b[32m  \x1b[0m  \x1b[1;33m  \x1b[2K  \x1b[?25h  \x1b[H
// OSC sequences:  \x1b]0;title\x07  \x1b]0;title\x1b\\
// Misc:           \x1bM  \x1b7  \x1b8  \x1b(  \x1b)0
const ANSI_RE =
  /\x1B\][^\x07\x1B]*(?:\x07|\x1B\\)|\x1B\[[0-9;?=]*[a-zA-Z]|\x1B[78=>M]|\x1B[\(\)][AB0-2]/g;

export function stripAnsi(s: string): string {
  return s.replace(ANSI_RE, '');
}
