import assert from 'node:assert/strict';
import { EventEmitter as NodeEventEmitter } from 'node:events';
import { createRequire } from 'node:module';
import Module from 'node:module';

class VscodeEventEmitter {
  listeners = [];
  event = (listener) => {
    this.listeners.push(listener);
    return { dispose: () => {} };
  };
  fire(value) {
    for (const listener of this.listeners) { listener(value); }
  }
}

const originalLoad = Module._load;
Module._load = function load(request, parent, isMain) {
  if (request === 'vscode') {
    return {
      EventEmitter: VscodeEventEmitter,
      window: { showErrorMessage: () => {} },
    };
  }
  return originalLoad.call(this, request, parent, isMain);
};

try {
  const require = createRequire(import.meta.url);
  const {
    buildSerialOpenOptions,
    MonitorPseudoterminal,
    translateTerminalInput,
  } = require('../out/monitor/commands.js');

  const base = {
    port: 'COM7',
    baudRate: 230400,
    dataBits: 7,
    stopBits: 2,
    parity: 'even',
    flowControl: 'hardware',
    lineEnding: 'crlf',
    localEcho: false,
    timestamp: false,
    dtr: true,
    rts: false,
    lock: true,
    receiveMode: 'text',
  };
  const open = buildSerialOpenOptions(base);
  assert.equal(open.path, 'COM7');
  assert.equal(open.baudRate, 230400);
  assert.equal(open.autoOpen, false);
  assert.equal(open.dataBits, 7);
  assert.equal(open.stopBits, 2);
  assert.equal(open.parity, 'even');
  assert.equal(open.rtscts, true);
  assert.equal(open.xon, false);
  assert.equal(open.xoff, false);

  const software = buildSerialOpenOptions({ ...base, flowControl: 'software' });
  assert.equal(software.rtscts, false);
  assert.equal(software.xon, true);
  assert.equal(software.xoff, true);

  assert.equal(translateTerminalInput('help\r', 'crlf').toString(), 'help\r\n');
  assert.equal(translateTerminalInput('a\r\nb\n', 'lf').toString(), 'a\nb\n');
  assert.equal(translateTerminalInput('reset\r', 'cr').toString(), 'reset\r');
  assert.equal(translateTerminalInput('raw\r', 'none').toString(), 'raw');
  assert.equal(translateTerminalInput('abc', 'crlf').toString(), 'abc');

  class FakeSerialPort extends NodeEventEmitter {
    isOpen = false;
    writes = [];
    opened = false;
    open(callback) {
      this.opened = true;
      this.isOpen = true;
      callback(null);
    }
    set(_options, callback) { callback(null); }
    write(data, callback) {
      this.writes.push(Buffer.from(data));
      callback(null);
    }
    close(callback) {
      this.isOpen = false;
      callback?.(null);
      this.emit('close');
    }
  }

  const fakePort = new FakeSerialPort();
  const output = [];
  let closeCode;
  const pty = new MonitorPseudoterminal(base, () => fakePort);
  pty.onDidWrite((text) => output.push(text));
  pty.onDidClose((code) => { closeCode = code; });
  pty.open();
  assert.equal(fakePort.opened, true);
  pty.handleInput('AT\r');
  assert.equal(Buffer.concat(fakePort.writes).toString(), 'AT\r\n');
  fakePort.emit('data', Buffer.from('OK\r\n'));
  assert.match(output.join(''), /OK\r\n/);
  pty.handleInput('\x1d');
  assert.equal(closeCode, 0);

  console.log('Serial monitor configuration and TX verification passed');
} finally {
  Module._load = originalLoad;
}
