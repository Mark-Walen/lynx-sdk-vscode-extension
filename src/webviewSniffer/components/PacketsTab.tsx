import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Search, Pause, Play, Trash2, Download, ChevronDown, ArrowDownCircle, Table,
} from 'lucide-react';
import type { SnifferPacket } from '../types';
import { advTypeName } from '../types';
import { PacketInspector } from './PacketInspector';
import { rssiColor, advTypeBadgeColor, hexToBytes, byteToAscii } from '../utils/format';

const RENDER_CAP = 1000; // render last N of the filtered set for performance

interface Props {
  packets: SnifferPacket[];
  selectedPacket: SnifferPacket | null;
  setSelectedPacket: (p: SnifferPacket | null) => void;
  isPaused: boolean;
  setIsPaused: (p: boolean) => void;
  autoScroll: boolean;
  setAutoScroll: (a: boolean) => void;
  onClearBuffer: () => void;
  onExport: (format: 'pcapng' | 'csv' | 'log' | 'json') => void;
  sniffing: boolean;
}

export function PacketsTab(props: Props) {
  const { packets, selectedPacket, setSelectedPacket, isPaused, setIsPaused, autoScroll, setAutoScroll, onClearBuffer, sniffing } = props;
  const [viewMode, setViewMode] = useState<'decoder' | 'raw'>('decoder');
  const [search, setSearch] = useState('');
  const [showExport, setShowExport] = useState(false);
  const [showInspector, setShowInspector] = useState(true);
  const scrollRef = useRef<HTMLDivElement>(null);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) { return packets.map((p, i) => ({ p, i })); }
    return packets
      .map((p, i) => ({ p, i }))
      .filter(({ p }) => {
        const adv = advTypeName(p.decoded?.adv_type as number).toLowerCase();
        return (
          (p.addr || '').toLowerCase().includes(q) ||
          (p.decodedSummary || '').toLowerCase().includes(q) ||
          p.payloadHex.toLowerCase().includes(q) ||
          String(p.channel).includes(q) ||
          adv.includes(q) ||
          String(p.decoded?.src_addr ?? '').toLowerCase().includes(q) ||
          String(p.decoded?.dst_addr ?? '').toLowerCase().includes(q)
        );
      });
  }, [packets, search]);

  const view = filtered.slice(-RENDER_CAP);

  useEffect(() => {
    if (autoScroll && !isPaused && scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [view.length, autoScroll, isPaused]);

  const exportItems: { fmt: 'pcapng' | 'csv' | 'log' | 'json'; label: string; color: string }[] = [
    { fmt: 'pcapng', label: 'PCAPNG (Wireshark)', color: 'text-amber-400' },
    { fmt: 'csv', label: 'CSV', color: 'text-emerald-400' },
    { fmt: 'json', label: 'JSON', color: 'text-cyan-400' },
    { fmt: 'log', label: 'Log (text)', color: 'text-zinc-300' },
  ];

  return (
    <div className="flex-1 flex flex-col h-full bg-[#1e1e1e] text-[#cccccc] overflow-hidden">
      {/* Toolbar */}
      <div className="h-9 bg-[#252526] border-b border-[#3c3c3c] flex items-center justify-between px-3 gap-2 shrink-0">
        <div className="flex items-center gap-1 bg-[#1e1e1e] p-0.5 rounded border border-[#3c3c3c]">
          <Toggle active={viewMode === 'decoder'} onClick={() => setViewMode('decoder')}>Decoder</Toggle>
          <Toggle active={viewMode === 'raw'} onClick={() => setViewMode('raw')}>Raw Hex</Toggle>
        </div>

        <div className="flex-1 max-w-sm relative">
          <Search className="w-3.5 h-3.5 absolute left-2 top-2 text-[#858585]" />
          <input type="text" placeholder="Search addr, summary, hex, ch, adv..." value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full bg-[#1e1e1e] border border-[#3c3c3c] rounded pl-7 pr-3 py-1 text-[11px] text-[#cccccc] focus:outline-none focus:border-[#007acc] font-mono" />
        </div>

        <div className="flex items-center gap-2">
          <button onClick={() => setIsPaused(!isPaused)} title={isPaused ? 'Resume' : 'Pause'}
            className={`flex items-center gap-1 text-[11px] px-2 py-1 rounded border cursor-pointer ${isPaused ? 'bg-amber-800/80 border-amber-600 text-amber-200' : 'bg-[#3c3c3c] hover:bg-[#4a4a4a] border-[#555] text-white'}`}>
            {isPaused ? <Play className="w-3 h-3 fill-current" /> : <Pause className="w-3 h-3 fill-current" />}
            <span>{isPaused ? 'Paused' : 'Live'}</span>
          </button>
          <button onClick={() => setAutoScroll(!autoScroll)} title="Auto-scroll"
            className={`p-1 rounded border cursor-pointer ${autoScroll ? 'bg-[#007acc] border-[#005fb8] text-white' : 'bg-[#3c3c3c] border-[#555] text-[#858585]'}`}>
            <ArrowDownCircle className="w-3.5 h-3.5" />
          </button>
          <button onClick={onClearBuffer} title="Clear buffer"
            className="p-1 bg-[#3c3c3c] hover:bg-rose-800 text-[#cccccc] hover:text-white rounded border border-[#555] cursor-pointer">
            <Trash2 className="w-3.5 h-3.5" />
          </button>
          <Toggle active={showInspector} onClick={() => setShowInspector(!showInspector)}>Inspector</Toggle>
          <div className="relative">
            <button onClick={() => setShowExport(!showExport)}
              className="flex items-center gap-1 bg-emerald-700 hover:bg-emerald-600 text-white text-[11px] font-medium px-2.5 py-1 rounded cursor-pointer">
              <Download className="w-3.5 h-3.5" /> Export <ChevronDown className="w-3 h-3" />
            </button>
            {showExport && (
              <div className="absolute right-0 mt-1 w-48 bg-[#252526] border border-[#3c3c3c] rounded shadow-2xl py-1 z-30 text-xs">
                {exportItems.map((it) => (
                  <button key={it.fmt} onClick={() => { props.onExport(it.fmt); setShowExport(false); }}
                    className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-[#007acc] text-[#cccccc] hover:text-white text-left cursor-pointer">
                    <span className={it.color}>●</span> {it.label}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Table */}
      <div className="flex-1 flex flex-col overflow-hidden">
        <div className="flex-1 overflow-auto" ref={scrollRef}>
          {view.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center text-[#858585] space-y-2 p-6">
              <Table className="w-10 h-10 opacity-30" />
              <p className="text-xs">{search ? 'No packets match the search.' : 'No packets captured yet.'}</p>
              {!sniffing && !search && <p className="text-[11px] text-amber-400 font-mono">Press Start in the Channel & Scan panel.</p>}
            </div>
          ) : viewMode === 'decoder' ? (
            <table className="w-full text-left font-mono text-[11px] border-collapse">
              <thead className="bg-[#252526] text-[#858585] sticky top-0 z-10 border-b border-[#3c3c3c]">
                <tr>
                  <th className="py-1.5 px-2 w-12 text-right">#</th>
                  <th className="py-1.5 px-2 w-20">Time</th>
                  <th className="py-1.5 px-2 w-10 text-center">Ch</th>
                  <th className="py-1.5 px-2 w-24">Adv Type</th>
                  <th className="py-1.5 px-2 w-32">Addr</th>
                  <th className="py-1.5 px-2 w-40">Src → Dst</th>
                  <th className="py-1.5 px-2 w-14 text-right">Seq</th>
                  <th className="py-1.5 px-2 w-12 text-right">TTL</th>
                  <th className="py-1.5 px-2 w-16 text-right">RSSI</th>
                  <th className="py-1.5 px-2 w-12 text-right">Len</th>
                  <th className="py-1.5 px-2 w-12 text-center">CRC</th>
                  <th className="py-1.5 px-2">Info</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#2a2d2e]">
                {view.map(({ p, i }) => {
                  const adv = advTypeName(p.decoded?.adv_type as number);
                  const crcOk = !!p.crcMatch;
                  const sel = selectedPacket === p;
                  return (
                    <tr key={i} onClick={() => setSelectedPacket(p)}
                      className={`cursor-pointer transition-colors ${sel ? 'bg-[#007acc] text-white font-medium' : 'hover:bg-[#2a2d2e]'}`}>
                      <td className="py-1 px-2 text-right text-[#858585]">{i + 1}</td>
                      <td className="py-1 px-2 text-cyan-300">{p.timestampUs}</td>
                      <td className="py-1 px-2 text-center font-bold text-amber-400">{p.channel}</td>
                      <td className="py-1 px-2">
                        <span className={`px-1.5 py-0.5 rounded text-[9px] border ${advTypeBadgeColor(adv, crcOk)}`}>{adv}</span>
                      </td>
                      <td className="py-1 px-2 text-emerald-300">{p.addr || '-'}</td>
                      <td className="py-1 px-2 text-slate-300">{p.decoded?.src_addr ?? '-'} → {p.decoded?.dst_addr ?? '-'}</td>
                      <td className="py-1 px-2 text-right">{p.decoded?.seq ?? '-'}</td>
                      <td className="py-1 px-2 text-right">{p.decoded?.ttl_p ?? '-'}</td>
                      <td className={`py-1 px-2 text-right font-bold ${rssiColor(p.rssi)}`}>{p.rssi}</td>
                      <td className="py-1 px-2 text-right">{p.payloadLen}</td>
                      <td className="py-1 px-2 text-center">
                        <span className={`text-[9px] px-1 rounded font-bold ${crcOk ? 'bg-emerald-950 text-emerald-300' : 'bg-rose-950 text-rose-300'}`}>{crcOk ? 'OK' : 'FAIL'}</span>
                      </td>
                      <td className="py-1 px-2 truncate max-w-xs text-slate-300">{p.decodedSummary || ''}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          ) : (
            <table className="w-full text-left font-mono text-[11px] border-collapse">
              <thead className="bg-[#252526] text-[#858585] sticky top-0 z-10 border-b border-[#3c3c3c]">
                <tr>
                  <th className="py-1.5 px-2 w-12 text-right">#</th>
                  <th className="py-1.5 px-2 w-20">Time</th>
                  <th className="py-1.5 px-2 w-10 text-center">Ch</th>
                  <th className="py-1.5 px-2 w-16 text-right">RSSI</th>
                  <th className="py-1.5 px-2">Raw Hex</th>
                  <th className="py-1.5 px-2 w-48">ASCII</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#2a2d2e]">
                {view.map(({ p, i }) => {
                  const sel = selectedPacket === p;
                  const bytes = hexToBytes(p.payloadHex);
                  return (
                    <tr key={i} onClick={() => setSelectedPacket(p)}
                      className={`cursor-pointer transition-colors ${sel ? 'bg-[#007acc] text-white font-medium' : 'hover:bg-[#2a2d2e]'}`}>
                      <td className="py-1 px-2 text-right text-[#858585]">{i + 1}</td>
                      <td className="py-1 px-2 text-cyan-300">{p.timestampUs}</td>
                      <td className="py-1 px-2 text-center font-bold text-amber-400">{p.channel}</td>
                      <td className={`py-1 px-2 text-right ${rssiColor(p.rssi)}`}>{p.rssi}</td>
                      <td className="py-1 px-2 text-cyan-200 truncate max-w-md">{bytes.join(' ')}</td>
                      <td className="py-1 px-2 text-[#ce9178] truncate">{bytes.map(byteToAscii).join('')}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>

        {showInspector && (
          <div className="h-64 shrink-0">
            <PacketInspector packet={selectedPacket} />
          </div>
        )}
      </div>
    </div>
  );
}

function Toggle(props: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button onClick={props.onClick}
      className={`px-2.5 py-1 text-[11px] font-medium rounded transition-colors cursor-pointer ${props.active ? 'bg-[#007acc] text-white' : 'text-[#858585] hover:text-[#cccccc]'}`}>
      {props.children}
    </button>
  );
}
