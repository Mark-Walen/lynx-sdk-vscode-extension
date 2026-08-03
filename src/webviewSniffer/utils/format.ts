/** Formatting + coloring helpers for packet rendering. */

/** RSSI -> tailwind text color class (greener = stronger). */
export function rssiColor(rssi: number): string {
  if (rssi > -60) { return 'text-emerald-400'; }
  if (rssi > -80) { return 'text-amber-400'; }
  return 'text-rose-400';
}

/** adv_type -> badge color class. */
export function advTypeBadgeColor(name: string, crcOk: boolean): string {
  if (!crcOk) { return 'bg-rose-950 text-rose-300 border-rose-800'; }
  if (name.startsWith('LYNX_CI')) { return 'bg-emerald-950 text-emerald-300 border-emerald-800'; }
  if (name.startsWith('PROVISION')) { return 'bg-purple-950 text-purple-300 border-purple-800'; }
  if (name === 'CONTROL' || name === 'CONTROL_ACK') { return 'bg-blue-950 text-blue-300 border-blue-800'; }
  if (name === 'SEQ_SYNC' || name === 'SYNC_SLOT') { return 'bg-cyan-950 text-cyan-300 border-cyan-800'; }
  if (name === 'DATA_TEST') { return 'bg-amber-950 text-amber-300 border-amber-800'; }
  return 'bg-zinc-800 text-zinc-300 border-zinc-700';
}

/** Format a timestamp (epoch ms) as HH:MM:SS.mmm. */
export function formatTime(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number, l = 2) => n.toString().padStart(l, '0');
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`;
}

/** Format device timestamp (us) as a compact relative string. */
export function formatTimestampUs(us: number): string {
  if (us >= 1e9) { return `${(us / 1e9).toFixed(2)}s`; }
  if (us >= 1e6) { return `${(us / 1e6).toFixed(2)}ms`; }
  if (us >= 1e3) { return `${(us / 1e3).toFixed(2)}us`; }
  return `${us}us`;
}

/** Split a hex string ("a4f201" or "a4 f2 01") into a byte array of hex pairs. */
export function hexToBytes(hex: string): string[] {
  return hex.replace(/[^0-9a-fA-F]/g, '').match(/.{1,2}/g) ?? [];
}

/** ASCII rendering of a hex byte pair (printable range, else dot). */
export function byteToAscii(byteHex: string): string {
  const v = parseInt(byteHex, 16);
  return v >= 32 && v <= 126 ? String.fromCharCode(v) : '.';
}

/** Copy text to the clipboard (webview runs in a browser context). */
export async function copyToClipboard(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    // Fallback for non-secure contexts
    const ta = document.createElement('textarea');
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    document.body.removeChild(ta);
  }
}
