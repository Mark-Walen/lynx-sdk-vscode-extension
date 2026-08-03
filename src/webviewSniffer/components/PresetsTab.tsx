import React from 'react';
import { Bookmark, ArrowRight, Radio, Wifi, Sparkles, ShieldAlert } from 'lucide-react';
import type { ScanConfig, FilterConfig } from '../types';
import { PRESETS } from '../utils/presets';

interface Props {
  onApplyPreset: (scan: Partial<ScanConfig>, filter: Partial<FilterConfig>) => void;
}

const ICONS = [Radio, Wifi, Sparkles, ShieldAlert];

export function PresetsTab(props: Props) {
  return (
    <div className="flex-1 bg-[#1e1e1e] text-[#cccccc] p-6 overflow-y-auto space-y-6">
      <div className="border-b border-[#3c3c3c] pb-3">
        <h2 className="text-base font-bold text-white flex items-center gap-2">
          <Bookmark className="w-5 h-5 text-[#007acc]" /> Sniffer Presets
        </h2>
        <p className="text-xs text-[#858585] mt-1">
          Apply a pre-configured channel-map strategy and filter set. Presets use the real BLE 0..39 channel space and Lynx-Wireless decoder.
        </p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {PRESETS.map((p, idx) => {
          const Icon = ICONS[idx % ICONS.length];
          return (
            <div key={p.name}
              className="bg-[#252526] hover:bg-[#2a2d2e] p-4 rounded border border-[#3c3c3c] hover:border-[#007acc] transition-all flex flex-col justify-between space-y-3 group">
              <div className="space-y-2">
                <div className="flex items-center gap-2">
                  <Icon className={`w-5 h-5 ${p.color}`} />
                  <h3 className="font-semibold text-xs text-white">{p.name}</h3>
                </div>
                <p className="text-[11px] text-[#858585] leading-relaxed">{p.desc}</p>
                <div className="font-mono text-[10px] text-[#9cdcfe] bg-[#1e1e1e] p-2 rounded border border-[#333]">
                  {p.scan.scanMode === 'single'
                    ? `single ch${p.scan.singleChannel}`
                    : `map [${p.scan.channelMap?.join(',')}] @${p.scan.intervalMs}ms`}
                  {p.filter.minRssi !== undefined && `  rssi>=${p.filter.minRssi}`}
                </div>
              </div>
              <button onClick={() => props.onApplyPreset(p.scan, p.filter)}
                className="w-full flex items-center justify-center gap-1.5 bg-[#007acc] hover:bg-[#005fb8] text-white text-xs font-medium py-1.5 px-3 rounded cursor-pointer">
                <span>Apply Preset</span>
                <ArrowRight className="w-3.5 h-3.5 group-hover:translate-x-1 transition-transform" />
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}
