import React from 'react';
import { BarChart2, Radio, Wifi, Cpu, Layers, AlertTriangle } from 'lucide-react';
import type { SnifferStats } from '../types';

export interface AggStats {
  total: number;
  crcErrors: number;
  bytes: number;
  avgRssi: number;
  channelCounts: Record<number, number>;
  topDevices: { mac: string; count: number; lastRssi: number }[];
}

interface Props {
  stats: SnifferStats | undefined;
  agg: AggStats;
  pps: number;
  packetCount: number;
}

const CHANNELS = Array.from({ length: 40 }, (_, i) => i); // 0..39

export function SpectrumTab(props: Props) {
  const { stats, agg, pps, packetCount } = props;
  const maxCount = Math.max(1, ...Object.values(agg.channelCounts));

  const cards = [
    { label: 'Captured (host)', value: packetCount.toLocaleString(), color: 'text-cyan-400', icon: Layers },
    { label: 'Throughput', value: `${pps} pkt/s`, color: 'text-emerald-400', icon: Wifi },
    { label: 'Avg RSSI', value: `${agg.avgRssi} dBm`, color: 'text-amber-400', icon: Radio },
    { label: 'CRC Errors', value: String(stats?.crcErrors ?? agg.crcErrors), color: 'text-rose-400', icon: Cpu },
  ];

  return (
    <div className="flex-1 bg-[#1e1e1e] text-[#cccccc] p-4 overflow-y-auto space-y-6">
      {/* Stat cards */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        {cards.map((c) => {
          const Icon = c.icon;
          return (
            <div key={c.label} className="bg-[#252526] p-3 rounded border border-[#3c3c3c] flex items-center justify-between">
              <div>
                <span className="text-[10px] text-[#858585] uppercase tracking-wider block">{c.label}</span>
                <span className={`text-xl font-bold font-mono ${c.color}`}>{c.value}</span>
              </div>
              <Icon className="w-6 h-6 text-[#007acc] opacity-50" />
            </div>
          );
        })}
      </div>

      {/* Device stats (from EVT_STATS) */}
      {stats && (
        <div className="bg-[#252526] p-4 rounded border border-[#3c3c3c]">
          <h3 className="font-semibold text-xs text-white flex items-center gap-2 border-b border-[#3c3c3c] pb-2 mb-3">
            <AlertTriangle className="w-4 h-4 text-amber-400" /> Device Statistics (EVT_STATS)
          </h3>
          <div className="grid grid-cols-2 md:grid-cols-5 gap-3 font-mono text-[11px]">
            <Stat label="rx_packets" value={stats.rxPackets} />
            <Stat label="dropped" value={stats.dropped} />
            <Stat label="crc_errors" value={stats.crcErrors} />
            <Stat label="overruns" value={stats.overruns} />
            <Stat label="uptime_ms" value={stats.uptimeMs} />
          </div>
        </div>
      )}

      {/* Channel occupancy */}
      <div className="bg-[#252526] p-4 rounded border border-[#3c3c3c] space-y-3">
        <div className="flex items-center justify-between border-b border-[#3c3c3c] pb-2">
          <h3 className="font-semibold text-xs text-white flex items-center gap-2">
            <BarChart2 className="w-4 h-4 text-[#007acc]" /> Channel Occupancy
          </h3>
          <span className="text-[11px] text-[#858585] font-mono">BLE 2.4 GHz (0..39)</span>
        </div>
        <div className="h-40 flex items-end justify-between gap-0.5 pt-2 pb-1 px-1 bg-[#1e1e1e] rounded border border-[#333]">
          {CHANNELS.map((ch) => {
            const count = agg.channelCounts[ch] || 0;
            const pct = Math.round((count / maxCount) * 100);
            const isAdv = ch >= 37;
            return (
              <div key={ch} className="flex-1 flex flex-col items-center gap-0.5 group relative">
                <div className="absolute -top-7 bg-[#333] text-white text-[9px] font-mono px-1 rounded opacity-0 group-hover:opacity-100 whitespace-nowrap z-20 pointer-events-none">
                  ch{ch}: {count}
                </div>
                <div className="w-full bg-[#2a2d2e] rounded-t flex items-end overflow-hidden h-32">
                  <div className={`w-full transition-all duration-300 ${isAdv ? 'bg-emerald-500' : 'bg-[#007acc]'}`}
                    style={{ height: `${Math.max(2, pct)}%` }} />
                </div>
                <span className={`text-[8px] font-mono ${isAdv ? 'text-emerald-400 font-bold' : 'text-[#858585]'}`}>{ch}</span>
              </div>
            );
          })}
        </div>
      </div>

      {/* Top transmitters */}
      <div className="bg-[#252526] p-4 rounded border border-[#3c3c3c] space-y-3">
        <h3 className="font-semibold text-xs text-white flex items-center gap-2 border-b border-[#3c3c3c] pb-2">
          <Wifi className="w-4 h-4 text-emerald-400" /> Top Transmitters
        </h3>
        <div className="overflow-x-auto">
          <table className="w-full text-left font-mono text-[11px]">
            <thead className="bg-[#1e1e1e] text-[#858585] border-b border-[#3c3c3c]">
              <tr>
                <th className="py-2 px-3">Address / Adv Type</th>
                <th className="py-2 px-3 text-right">Packets</th>
                <th className="py-2 px-3 text-right">Last RSSI</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#333]">
              {agg.topDevices.length === 0 ? (
                <tr><td colSpan={3} className="py-4 text-center text-[#858585]">No transmitters logged yet.</td></tr>
              ) : agg.topDevices.map((dev) => (
                <tr key={dev.mac} className="hover:bg-[#2a2d2e]">
                  <td className="py-2 px-3 text-cyan-300 font-bold">{dev.mac}</td>
                  <td className="py-2 px-3 text-right text-emerald-400 font-bold">{dev.count}</td>
                  <td className={`py-2 px-3 text-right font-bold ${dev.lastRssi > -65 ? 'text-emerald-400' : 'text-amber-400'}`}>{dev.lastRssi} dBm</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

function Stat(props: { label: string; value: number }) {
  return (
    <div className="bg-[#1e1e1e] p-2 rounded border border-[#333]">
      <div className="text-[9px] text-[#858585] uppercase">{props.label}</div>
      <div className="text-sm text-[#9cdcfe]">{props.value.toLocaleString()}</div>
    </div>
  );
}
