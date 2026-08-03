import React from 'react';
import { Radio, Clock, Play, Square, RotateCw } from 'lucide-react';
import type { ScanConfig } from '../types';

const ALL_CHANNELS = Array.from({ length: 40 }, (_, i) => i); // 0..39 (BLE)
const MAX_MAP = 5;

interface Props {
  scanConfig: ScanConfig;
  setScanConfig: React.Dispatch<React.SetStateAction<ScanConfig>>;
  sniffing: boolean;
  currentChannel?: number;
  onSetChannel: (ch: number) => void;
  onSetMap: (chs: number[], ms: number) => void;
  onStart: () => void;
  onStop: () => void;
}

export function ChannelScanPanel(props: Props) {
  const { scanConfig, setScanConfig, sniffing, currentChannel } = props;

  const toggleChannel = (ch: number) => {
    setScanConfig((prev) => {
      const exists = prev.channelMap.includes(ch);
      let next: number[];
      if (exists) {
        next = prev.channelMap.filter((c) => c !== ch);
      } else {
        if (prev.channelMap.length >= MAX_MAP) { return prev; } // cap at MAX_MAP
        next = [...prev.channelMap, ch].sort((a, b) => a - b);
      }
      return { ...prev, channelMap: next.length > 0 ? next : [ch] };
    });
  };

  const applyPreset = (map: number[]) => {
    setScanConfig((prev) => ({ ...prev, scanMode: 'channel_map', channelMap: map }));
  };

  return (
    <div className="bg-[#252526] text-[#cccccc] p-3 border-b border-[#3c3c3c] text-xs space-y-3">
      <div className="flex items-center justify-between font-semibold uppercase tracking-wider text-[10px] text-[#858585]">
        <span className="flex items-center gap-1.5 text-amber-400">
          <Radio className="w-3.5 h-3.5" /> Channel & Scan
        </span>
        <span className="font-mono text-[9px] text-[#007acc]">BLE 0-39</span>
      </div>

      {/* Scan mode toggle */}
      <div className="grid grid-cols-2 gap-1 bg-[#1e1e1e] p-1 rounded border border-[#333]">
        <ModeBtn active={scanConfig.scanMode === 'single'} onClick={() => setScanConfig((p) => ({ ...p, scanMode: 'single' }))}>Single</ModeBtn>
        <ModeBtn active={scanConfig.scanMode === 'channel_map'} onClick={() => setScanConfig((p) => ({ ...p, scanMode: 'channel_map' }))}>Channel Map</ModeBtn>
      </div>

      {scanConfig.scanMode === 'single' ? (
        <div className="bg-[#1e1e1e] p-2.5 rounded border border-[#333] space-y-2">
          <label className="text-[11px] text-[#9cdcfe] block">Target Channel (0..39):</label>
          <input type="number" min={0} max={39} value={scanConfig.singleChannel}
            onChange={(e) => setScanConfig((p) => ({ ...p, singleChannel: Math.max(0, Math.min(39, Number(e.target.value))) }))}
            className="w-full bg-[#252526] border border-[#3c3c3c] rounded p-1.5 text-white font-mono text-xs focus:outline-none focus:border-[#007acc]" />
        </div>
      ) : (
        <div className="bg-[#1e1e1e] p-2.5 rounded border border-[#333] space-y-3">
          <div className="flex items-center justify-between">
            <label className="text-[11px] text-[#9cdcfe]">Map (max {MAX_MAP}):</label>
            <span className="text-[10px] text-[#858585] font-mono">{scanConfig.channelMap.length}/{MAX_MAP}</span>
          </div>

          <div className="flex flex-wrap gap-1">
            <PresetBtn onClick={() => applyPreset([37, 38, 39])} className="text-emerald-300">BLE Adv</PresetBtn>
            <PresetBtn onClick={() => applyPreset([10, 22, 34, 38])} className="text-amber-300">Lynx Map</PresetBtn>
            <PresetBtn onClick={() => applyPreset([0, 1, 2, 3, 4])} className="text-cyan-300">Low</PresetBtn>
          </div>

          <div className="grid grid-cols-8 gap-1">
            {ALL_CHANNELS.map((ch) => {
              const selected = scanConfig.channelMap.includes(ch);
              const isActive = currentChannel === ch;
              return (
                <button key={ch} onClick={() => toggleChannel(ch)}
                  className={`p-1 rounded font-mono text-[9px] border transition-all cursor-pointer relative ${
                    isActive
                      ? 'bg-amber-600 text-white font-bold border-amber-300'
                      : selected
                      ? 'bg-[#007acc] text-white border-[#005fb8]'
                      : 'bg-[#252526] text-[#858585] border-[#333] hover:bg-[#333]'
                  }`}>
                  {ch}
                </button>
              );
            })}
          </div>

          <div className="pt-2 border-t border-[#333] space-y-1.5">
            <div className="flex items-center justify-between text-[11px]">
              <span className="flex items-center gap-1 text-[#9cdcfe]"><Clock className="w-3 h-3 text-amber-400" /> Dwell:</span>
              <span className="font-mono text-cyan-300 font-bold">{scanConfig.intervalMs} ms</span>
            </div>
            <input type="range" min={100} max={10000} step={100} value={scanConfig.intervalMs}
              onChange={(e) => setScanConfig((p) => ({ ...p, intervalMs: Number(e.target.value) }))}
              className="w-full accent-[#007acc] cursor-pointer" />
            <div className="flex justify-between text-[9px] text-[#858585] font-mono">
              <span>100 ms</span><span>5000</span><span>10000 ms</span>
            </div>
          </div>
        </div>
      )}

      {/* Active channel indicator (from device STATS) */}
      <div className="bg-[#1e1e1e] p-2 rounded border border-[#333] flex items-center justify-between text-[10px]">
        <span className="text-[#858585] flex items-center gap-1">
          <RotateCw className={`w-3 h-3 ${sniffing ? 'animate-spin text-emerald-400' : ''}`} /> Listening:
        </span>
        <span className="font-mono font-bold text-amber-400">CH {currentChannel ?? '--'}</span>
      </div>

      {/* Configure + capture controls */}
      <div className="grid grid-cols-2 gap-2">
        {scanConfig.scanMode === 'single' ? (
          <button onClick={() => props.onSetChannel(scanConfig.singleChannel)} disabled={sniffing}
            className="bg-[#3c3c3c] hover:bg-[#4a4a4a] text-[#cccccc] text-[10px] py-1 rounded border border-[#555] disabled:opacity-40 cursor-pointer">Set Channel</button>
        ) : (
          <button onClick={() => props.onSetMap(scanConfig.channelMap, scanConfig.intervalMs)} disabled={sniffing}
            className="bg-[#3c3c3c] hover:bg-[#4a4a4a] text-[#cccccc] text-[10px] py-1 rounded border border-[#555] disabled:opacity-40 cursor-pointer">Set Map</button>
        )}
        {sniffing ? (
          <button onClick={props.onStop}
            className="flex items-center justify-center gap-1 bg-rose-700 hover:bg-rose-800 text-white text-[10px] py-1 rounded cursor-pointer">
            <Square className="w-3 h-3 fill-current" /> Stop
          </button>
        ) : (
          <button onClick={props.onStart}
            className="flex items-center justify-center gap-1 bg-emerald-700 hover:bg-emerald-800 text-white text-[10px] py-1 rounded cursor-pointer">
            <Play className="w-3 h-3 fill-current" /> Start
          </button>
        )}
      </div>
    </div>
  );
}

function ModeBtn(props: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button onClick={props.onClick}
      className={`py-1.5 px-2 text-[11px] font-medium rounded transition-colors cursor-pointer text-center ${props.active ? 'bg-[#007acc] text-white' : 'text-[#858585] hover:text-[#cccccc]'}`}>
      {props.children}
    </button>
  );
}

function PresetBtn(props: { onClick: () => void; className?: string; children: React.ReactNode }) {
  return (
    <button onClick={props.onClick}
      className={`text-[9px] bg-[#333] hover:bg-[#444] px-1.5 py-0.5 rounded border border-[#444] cursor-pointer ${props.className ?? ''}`}>
      {props.children}
    </button>
  );
}
