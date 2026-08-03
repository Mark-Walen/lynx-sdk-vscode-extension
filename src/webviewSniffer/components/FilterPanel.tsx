import React, { useState } from 'react';
import { Filter, Plus, X, ShieldCheck, ShieldAlert, Wifi } from 'lucide-react';
import type { FilterConfig } from '../types';

const MAX_MACS = 4;

interface Props {
  filterConfig: FilterConfig;
  setFilterConfig: React.Dispatch<React.SetStateAction<FilterConfig>>;
  connected: boolean;
  onApply: (f: FilterConfig) => void;
}

export function FilterPanel(props: Props) {
  const { filterConfig, setFilterConfig, connected } = props;
  const [newAllow, setNewAllow] = useState('');
  const [newBlock, setNewBlock] = useState('');

  const allowMac = filterConfig.allowMac ?? [];
  const blockMac = filterConfig.blockMac ?? [];

  const addMac = (which: 'allow' | 'block', val: string) => {
    const v = val.trim().toUpperCase();
    if (!v) { return; }
    setFilterConfig((prev) => {
      const cur = which === 'allow' ? (prev.allowMac ?? []) : (prev.blockMac ?? []);
      if (cur.length >= MAX_MACS || cur.includes(v)) { return prev; }
      return which === 'allow' ? { ...prev, allowMac: [...cur, v] } : { ...prev, blockMac: [...cur, v] };
    });
    if (which === 'allow') { setNewAllow(''); } else { setNewBlock(''); }
  };

  const removeMac = (which: 'allow' | 'block', mac: string) => {
    setFilterConfig((prev) =>
      which === 'allow'
        ? { ...prev, allowMac: (prev.allowMac ?? []).filter((m) => m !== mac) }
        : { ...prev, blockMac: (prev.blockMac ?? []).filter((m) => m !== mac) }
    );
  };

  return (
    <div className="bg-[#252526] text-[#cccccc] p-3 border-b border-[#3c3c3c] text-xs space-y-3">
      <div className="flex items-center justify-between font-semibold uppercase tracking-wider text-[10px] text-[#858585]">
        <span className="flex items-center gap-1.5 text-cyan-400">
          <Filter className="w-3.5 h-3.5" /> Device Filter
        </span>
        <span className="font-mono text-[9px] text-[#858585]">server-side</span>
      </div>

      {/* MAC whitelist */}
      <div className="bg-[#1e1e1e] p-2.5 rounded border border-[#333] space-y-2">
        <label className="text-[11px] font-semibold text-[#9cdcfe] flex items-center gap-1">
          <ShieldCheck className="w-3 h-3 text-emerald-400" /> MAC Allow ({allowMac.length}/{MAX_MACS})
        </label>
        <div className="flex items-center gap-1">
          <input type="text" placeholder="AA:BB:CC:DD:EE:FF" value={newAllow}
            onChange={(e) => setNewAllow(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && addMac('allow', newAllow)}
            className="w-full bg-[#252526] border border-[#3c3c3c] rounded p-1 text-white text-[11px] font-mono focus:outline-none" />
          <button onClick={() => addMac('allow', newAllow)} disabled={allowMac.length >= MAX_MACS}
            className="bg-emerald-700 hover:bg-emerald-600 text-white p-1 rounded cursor-pointer shrink-0 disabled:opacity-40">
            <Plus className="w-3.5 h-3.5" />
          </button>
        </div>
        <ChipList macs={allowMac} color="emerald" onRemove={(m) => removeMac('allow', m)} />
      </div>

      {/* MAC blacklist */}
      <div className="bg-[#1e1e1e] p-2.5 rounded border border-[#333] space-y-2">
        <label className="text-[11px] font-semibold text-[#9cdcfe] flex items-center gap-1">
          <ShieldAlert className="w-3 h-3 text-rose-400" /> MAC Block ({blockMac.length}/{MAX_MACS})
        </label>
        <div className="flex items-center gap-1">
          <input type="text" placeholder="MAC to exclude" value={newBlock}
            onChange={(e) => setNewBlock(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && addMac('block', newBlock)}
            className="w-full bg-[#252526] border border-[#3c3c3c] rounded p-1 text-white text-[11px] font-mono focus:outline-none" />
          <button onClick={() => addMac('block', newBlock)} disabled={blockMac.length >= MAX_MACS}
            className="bg-rose-700 hover:bg-rose-600 text-white p-1 rounded cursor-pointer shrink-0 disabled:opacity-40">
            <Plus className="w-3.5 h-3.5" />
          </button>
        </div>
        <ChipList macs={blockMac} color="rose" onRemove={(m) => removeMac('block', m)} />
      </div>

      {/* Channel allow / block */}
      <div className="bg-[#1e1e1e] p-2.5 rounded border border-[#333] space-y-2">
        <label className="text-[11px] font-semibold text-[#9cdcfe] block">Channels (comma-separated, 0..39)</label>
        <input type="text" placeholder="allow: e.g. 10,22" value={filterConfig.allowChannel ?? ''}
          onChange={(e) => setFilterConfig((p) => ({ ...p, allowChannel: e.target.value || undefined }))}
          className="w-full bg-[#252526] border border-[#3c3c3c] rounded p-1 text-white text-[11px] font-mono focus:outline-none" />
        <input type="text" placeholder="block: e.g. 38" value={filterConfig.blockChannel ?? ''}
          onChange={(e) => setFilterConfig((p) => ({ ...p, blockChannel: e.target.value || undefined }))}
          className="w-full bg-[#252526] border border-[#3c3c3c] rounded p-1 text-white text-[11px] font-mono focus:outline-none" />
      </div>

      {/* RSSI range */}
      <div className="bg-[#1e1e1e] p-2.5 rounded border border-[#333] space-y-2">
        <label className="text-[11px] font-semibold text-[#9cdcfe] flex items-center gap-1">
          <Wifi className="w-3 h-3 text-cyan-400" /> RSSI Range
        </label>
        <div className="flex items-center gap-2 text-[10px] font-mono">
          <input type="number" min={-127} max={127} value={filterConfig.minRssi ?? -127}
            onChange={(e) => setFilterConfig((p) => ({ ...p, minRssi: Number(e.target.value) }))}
            className="w-full bg-[#252526] border border-[#3c3c3c] rounded p-1 text-white text-center" />
          <span className="text-[#858585]">..</span>
          <input type="number" min={-127} max={127} value={filterConfig.maxRssi ?? 127}
            onChange={(e) => setFilterConfig((p) => ({ ...p, maxRssi: Number(e.target.value) }))}
            className="w-full bg-[#252526] border border-[#3c3c3c] rounded p-1 text-white text-center" />
          <span className="text-[#858585]">dBm</span>
        </div>
      </div>

      <button onClick={() => props.onApply(filterConfig)} disabled={!connected}
        className="w-full bg-[#007acc] hover:bg-[#005fb8] text-white text-[11px] font-medium py-1.5 rounded transition-colors disabled:opacity-40 cursor-pointer">
        Apply Filter
      </button>
    </div>
  );
}

function ChipList(props: { macs: string[]; color: 'emerald' | 'rose'; onRemove: (m: string) => void }) {
  if (props.macs.length === 0) { return null; }
  const cls = props.color === 'emerald'
    ? 'bg-emerald-950 text-emerald-300 border-emerald-700'
    : 'bg-rose-950 text-rose-300 border-rose-700';
  return (
    <div className="flex flex-wrap gap-1 pt-1">
      {props.macs.map((mac) => (
        <span key={mac} className={`text-[9px] font-mono px-1.5 py-0.5 rounded border flex items-center gap-1 ${cls}`}>
          {mac}
          <X className="w-3 h-3 cursor-pointer hover:text-white" onClick={() => props.onRemove(mac)} />
        </span>
      ))}
    </div>
  );
}
