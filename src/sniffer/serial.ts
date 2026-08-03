/**
 * Serial port wrapper for sniffer UART communication.
 * Uses the 'serialport' npm package, mirroring pyserial usage in sniffer.py.
 */

import { SerialPort } from 'serialport';
import {
  START_MAGIC, END_MAGIC, HEADER_SIZE, END_SIZE, MAX_PAYLOAD_LEN,
  ProtocolError, SnifferTimeoutError, buildFrame,
} from './protocol';

// --- Read buffer: prevents data loss when port delivers chunks larger than requested ---
let readBuffer: Buffer = Buffer.alloc(0);

/** Discard any buffered data — call when (re)connecting to a new port. */
export function resetReadBuffer(): void {
  readBuffer = Buffer.alloc(0);
}

function drainBuffer(maxBytes: number): Buffer | null {
  if (readBuffer.length === 0) { return null; }
  const take = Math.min(readBuffer.length, maxBytes);
  const result = readBuffer.subarray(0, take);
  readBuffer = readBuffer.subarray(take);
  return result;
}
function stashExcess(data: Buffer, maxBytes: number): Buffer {
  if (data.length > maxBytes) {
    readBuffer = Buffer.concat([readBuffer, data.subarray(maxBytes)]);
    return data.subarray(0, maxBytes);
  }
  return data;
}

/**
 * Read from serial port with timeout.
 * Consumes from the shared read buffer first; only listens for new data when the buffer is empty.
 * Excess data beyond maxBytes is stashed in the buffer for the next read.
 */
function readWithTimeout(port: SerialPort, maxBytes: number, timeoutMs: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    // Buffer hit — return immediately
    const buffered = drainBuffer(maxBytes);
    if (buffered) {
      resolve(buffered);
      return;
    }

    const timer = setTimeout(() => {
      cleanup();
      resolve(Buffer.alloc(0)); // Empty read on timeout
    }, timeoutMs);

    const onData = (data: Buffer) => {
      cleanup();
      const result = stashExcess(data, maxBytes);
      resolve(result);
    };

    const onError = (err: Error) => {
      cleanup();
      reject(err);
    };

    const cleanup = () => {
      clearTimeout(timer);
      port.removeListener('data', onData);
      port.removeListener('error', onError);
    };

    port.once('data', onData);
    port.once('error', onError);
  });
}

/**
 * Read exactly `size` bytes from the serial port, with timeout.
 */
export async function readExact(port: SerialPort, size: number, timeoutMs: number = 1000): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let remaining = size;
  const deadline = Date.now() + timeoutMs;

  while (remaining > 0) {
    const timeLeft = deadline - Date.now();
    if (timeLeft <= 0) {
      throw new SnifferTimeoutError(`timeout reading ${size} bytes (got ${size - remaining})`);
    }

    const chunk = await readWithTimeout(port, Math.min(remaining, 256), timeLeft);
    if (chunk.length === 0) {
      throw new SnifferTimeoutError(`timeout reading ${size} bytes`);
    }
    chunks.push(chunk);
    remaining -= chunk.length;
  }

  return Buffer.concat(chunks);
}

/**
 * Send a command frame to the sniffer.
 */
export function sendCommand(port: SerialPort, cmd: number, payload: Buffer = Buffer.alloc(0)): Promise<void> {
  const frame = buildFrame(cmd, payload);
  return new Promise((resolve, reject) => {
    port.write(frame, (err) => {
      if (err) { reject(err); }
      else { port.drain((drainErr) => { if (drainErr) { reject(drainErr); } else { resolve(); } }); }
    });
  });
}

/**
 * Read a single frame from the serial port.
 *
 * Scans for START_MAGIC, then reads header + payload + END_MAGIC.
 * Returns { event, payload }.
 * Mirrors Python read_frame() / read_exact() in sniffer.py.
 */
export async function readFrame(port: SerialPort, timeoutMs: number = 1000): Promise<{ event: number; payload: Buffer }> {
  const magic = Buffer.alloc(2);
  magic.writeUInt16LE(START_MAGIC, 0);

  // Scan for start magic
  let found = false;
  const deadline = Date.now() + timeoutMs;
  while (!found) {
    const timeLeft = deadline - Date.now();
    if (timeLeft <= 0) {
      throw new SnifferTimeoutError('timeout waiting for sniffer frame');
    }

    const byte = await readExact(port, 1, timeLeft);
    // Slide the 2-byte window
    magic.copy(magic, 0, 1, 2);
    byte.copy(magic, 1);

    if (magic.readUInt16LE(0) === START_MAGIC) {
      found = true;
    }
  }

  // Read rest of header (cmd + len + crc = 6 bytes)
  const rest = await readExact(port, HEADER_SIZE - 2, 1000);
  const header = Buffer.concat([magic, rest]);
  const event = header.readUInt16LE(2);
  const length = header.readUInt16LE(4);

  if (length > MAX_PAYLOAD_LEN) {
    throw new ProtocolError(`invalid payload length: ${length}`);
  }

  // Read payload
  const payload = length ? await readExact(port, length, 1000) : Buffer.alloc(0);

  // Read end magic
  const endData = await readExact(port, END_SIZE, 1000);
  const endMagic = endData.readUInt16LE(0);
  if (endMagic !== END_MAGIC) {
    throw new ProtocolError(`invalid end magic: 0x${endMagic.toString(16).toUpperCase().padStart(4, '0')}`);
  }

  return { event, payload };
}

/**
 * Wait for a specific event (or set of events) from the sniffer.
 * Mirrors Python wait_for_event().
 */
export async function waitForEvent(
  port: SerialPort,
  expected: Set<number>,
  timeoutSec: number = 1.0
): Promise<{ event: number; payload: Buffer }> {
  const deadline = Date.now() + timeoutSec * 1000;
  let lastError: Error | null = null;

  while (Date.now() < deadline) {
    try {
      const result = await readFrame(port, 500);
      if (expected.has(result.event)) {
        return result;
      }
      // Ignore unexpected events (Python logs a warning)
      console.warn(`[sniffer] Ignoring unexpected event ${result.event.toString(16)}`);
    } catch (err) {
      if (err instanceof SnifferTimeoutError) {
        lastError = err;
        continue;
      }
      if (err instanceof ProtocolError) {
        console.warn(`[sniffer] Ignoring malformed sniffer frame: ${err.message}`);
        lastError = err;
        continue;
      }
      throw err;
    }
  }

  const expectedNames = Array.from(expected).map(e => `0x${e.toString(16)}`).join(', ');
  throw new SnifferTimeoutError(`timeout waiting for ${expectedNames}`);
}

/**
 * List available serial ports.
 */
export async function listSerialPorts(): Promise<{
  path: string;
  manufacturer?: string;
  pnpId?: string;
  serialNumber?: string;
  vendorId?: string;
  productId?: string;
}[]> {
  const ports = await SerialPort.list();
  return (ports as {
    path: string;
    manufacturer?: string;
    pnpId?: string;
    serialNumber?: string;
    vendorId?: string;
    productId?: string;
  }[]).map(p => ({
    path: p.path,
    manufacturer: p.manufacturer,
    pnpId: p.pnpId,
    serialNumber: p.serialNumber,
    vendorId: p.vendorId,
    productId: p.productId,
  }));
}
