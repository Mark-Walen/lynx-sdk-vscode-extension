import React, { useState } from 'react';
import { Usb, Power, RefreshCw, ChevronDown, ChevronRight, Cpu, Radio, Activity } from 'lucide-react';
import type { PortListEntry, SerialConfig, FwInfo } from '../types';

interface Props {
  ports: PortListEntry[];
  selectedPort: string;
  setSelectedPort: (p: string) => void;
  connected: boolean;
  config: SerialConfig;
  setConfig: React.Dispatch<React.SetStateAction<SerialConfig>>;
  fw: FwInfo | undefined;
  onAutoDetect: () => void;
  onConnect: () => void;
  onDisconnect: () => void;
  onHello: () => void;
  onStats: () => void;
}

const BAUD_RATES = [115200, 230400, 460800, 921600, 1000000, 2000000];

export function ConnectionPanel(props: Props) {
  const { ports, selectedPort, setSelectedPort, connected, config, setConfig, fw } = props;
  const [isDetecting, setIsDetecting] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState(false);

  const handleAutoDetect = async () => {
    setIsDetecting(true);
    props.onAutoDetect();
    // Host is async; reset spinner shortly after.
    setTimeout(() => setIsDetecting(false), 1500);
  };

  return (
    <div className="bg-[#252526] text-[#cccccc] p-3 border-b border-[#3c3c3c] text-xs space-y-3">
      <div className="flex items-center justify-between font-semibold uppercase tracking-wider text-[10px] text-[#858585]">
        <span className="flex items-center gap-1.5 text-cyan-400">
          <Usb className="w-3.5 h-3.5" /> Serial Connection
        </span>
        <span className={`font-mono text-[9px] px-1.5 py-0.2 rounded ${connected ? 'bg-emerald-950 text-emerald-400 border border-emerald-700' : 'bg-zinc-800 text-zinc-400'}`}>
          {connected ? 'CONNECTED' : 'DISCONNECTED'}
        </span>
      </div>

      <button
        onClick={handleAutoDetect}
        disabled={isDetecting}
        className="w-full flex items-center justify-center gap-2 bg-[#3c3c3c] hover:bg-[#4a4a4a] text-white py-1.5 px-3 rounded border border-[#555] font-medium transition-colors disabled:opacity-50 cursor-pointer"
      >
        <RefreshCw className={`w-3.5 h-3.5 ${isDetecting ? 'animate-spin text-cyan-400' : ''}`} />
        <span>{isDetecting ? 'Detecting...' : 'Auto-Detect Sniffer (HELLO)'}</span>
      </button>

      <div className="space-y-2 bg-[#1e1e1e] p-2.5 rounded border border-[#333]">
        <div className="flex items-center justify-between">
          <label className="text-[11px] text-[#9cdcfe]">Port:</label>
          <button
            onClick={() => props.onAutoDetect()}
            className="text-[9px] text-[#858585] hover:text-[#cccccc] flex items-center gap-1 cursor-pointer"
            title="Refresh port list"
          >
            <RefreshCw className="w-3 h-3" /> refresh
          </button>
        </div>
        <select
          value={selectedPort}
          disabled={connected}
          onChange={(e) => setSelectedPort(e.target.value)}
          className="w-full bg-[#252526] border border-[#3c3c3c] rounded p-1.5 text-[#cccccc] focus:outline-none focus:border-[#007acc] font-mono text-[11px]"
        >
          {ports.length === 0 && <option value="">-- no ports --</option>}
          {ports.map((p) => (
            <option key={p.path} value={p.path}>
              {p.path}{p.manufacturer ? ` (${p.manufacturer})` : ''}
            </option>
          ))}
        </select>

        <div className="flex items-center justify-between gap-2 pt-1">
          <label className="text-[11px] text-[#9cdcfe] shrink-0">Baud:</label>
          <select
            value={config.baudRate}
            disabled={connected}
            onChange={(e) => setConfig((prev) => ({ ...prev, baudRate: Number(e.target.value) }))}
            className="w-full bg-[#252526] border border-[#3c3c3c] rounded p-1 text-[#cccccc] focus:outline-none focus:border-[#007acc] font-mono text-[11px]"
          >
            {BAUD_RATES.map((b) => <option key={b} value={b}>{b.toLocaleString()} bps</option>)}
          </select>
        </div>
      </div>

      <div>
        <button
          onClick={() => setShowAdvanced(!showAdvanced)}
          className="flex items-center gap-1 text-[11px] text-[#858585] hover:text-[#cccccc] transition-colors cursor-pointer"
        >
          {showAdvanced ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
          Advanced UART
        </button>
        {showAdvanced && (
          <div className="grid grid-cols-2 gap-2 pt-2 bg-[#1e1e1e] p-2 rounded border border-[#333] mt-1">
            <LabeledSelect label="Data Bits" value={String(config.dataBits)} disabled={connected}
              options={[{ v: '8', l: '8 bits' }, { v: '7', l: '7 bits' }]}
              onChange={(v) => setConfig((p) => ({ ...p, dataBits: Number(v) as 7 | 8 }))} />
            <LabeledSelect label="Stop Bits" value={String(config.stopBits)} disabled={connected}
              options={[{ v: '1', l: '1 bit' }, { v: '2', l: '2 bits' }]}
              onChange={(v) => setConfig((p) => ({ ...p, stopBits: Number(v) as 1 | 2 }))} />
            <LabeledSelect label="Parity" value={config.parity} disabled={connected}
              options={[{ v: 'none', l: 'None' }, { v: 'even', l: 'Even' }, { v: 'odd', l: 'Odd' }]}
              onChange={(v) => setConfig((p) => ({ ...p, parity: v as SerialConfig['parity'] }))} />
            <LabeledSelect label="Flow Ctrl" value={config.flowControl} disabled={connected}
              options={[{ v: 'none', l: 'None' }, { v: 'hardware', l: 'RTS/CTS' }]}
              onChange={(v) => setConfig((p) => ({ ...p, flowControl: v as SerialConfig['flowControl'] }))} />
          </div>
        )}
      </div>

      <div className="pt-1">
        {connected ? (
          <button onClick={props.onDisconnect}
            className="w-full flex items-center justify-center gap-2 bg-rose-700 hover:bg-rose-800 text-white font-medium py-1.5 px-3 rounded transition-colors cursor-pointer">
            <Power className="w-3.5 h-3.5" /> Disconnect
          </button>
        ) : (
          <button onClick={props.onConnect}
            className="w-full flex items-center justify-center gap-2 bg-[#007acc] hover:bg-[#005fb8] text-white font-medium py-1.5 px-3 rounded transition-colors cursor-pointer">
            <Power className="w-3.5 h-3.5" /> Connect
          </button>
        )}
      </div>

      {fw && (
        <div className="bg-[#1e1e1e] p-2 rounded border border-[#333] space-y-1 font-mono text-[10px]">
          <div className="flex items-center gap-1.5 text-cyan-300"><Cpu className="w-3 h-3" /> HELLO_ACK</div>
          <div className="text-[#9cdcfe]">proto={fw.protocol} fw={fw.fwMajor}.{fw.fwMinor} caps=0x{fw.caps.toString(16)}</div>
        </div>
      )}

      <div className="flex gap-2">
        <button onClick={props.onHello} disabled={!connected}
          className="flex-1 flex items-center justify-center gap-1 bg-[#3c3c3c] hover:bg-[#4a4a4a] text-[#cccccc] text-[10px] py-1 rounded border border-[#555] disabled:opacity-40 cursor-pointer">
          <Radio className="w-3 h-3" /> Hello
        </button>
        <button onClick={props.onStats} disabled={!connected}
          className="flex-1 flex items-center justify-center gap-1 bg-[#3c3c3c] hover:bg-[#4a4a4a] text-[#cccccc] text-[10px] py-1 rounded border border-[#555] disabled:opacity-40 cursor-pointer">
          <Activity className="w-3 h-3" /> Stats
        </button>
      </div>
    </div>
  );
}

function LabeledSelect(props: { label: string; value: string; disabled?: boolean; options: { v: string; l: string }[]; onChange: (v: string) => void }) {
  return (
    <div>
      <label className="text-[10px] text-[#858585] block">{props.label}</label>
      <select value={props.value} disabled={props.disabled} onChange={(e) => props.onChange(e.target.value)}
        className="w-full bg-[#252526] border border-[#3c3c3c] rounded p-1 text-white text-[11px]">
        {props.options.map((o) => <option key={o.v} value={o.v}>{o.l}</option>)}
      </select>
    </div>
  );
}
