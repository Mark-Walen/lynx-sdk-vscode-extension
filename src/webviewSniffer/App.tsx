import React, { useEffect, useMemo, useRef, useState, useCallback } from 'react';
import {
  type SnifferPacket, type SnifferStats, type CaptureState, type FilterConfig,
  type PortListEntry, type ScanConfig, type SerialConfig, type ConsoleLogEntry,
  type ViewTab, type FwInfo, type HostToWebview, advTypeName,
} from './types';
import { postMessage } from './vscodeApi';
import { ConnectionPanel } from './components/ConnectionPanel';
import { ChannelScanPanel } from './components/ChannelScanPanel';
import { FilterPanel } from './components/FilterPanel';
import { PacketsTab } from './components/PacketsTab';
import { SpectrumTab } from './components/SpectrumTab';
import { ConsoleTab } from './components/ConsoleTab';
import { PresetsTab } from './components/PresetsTab';
import { StatusBarStrip } from './components/StatusBarStrip';

const MAX_PACKETS = 10000;
const MAX_LOGS = 500;

export function App() {
  // Connection / device state
  const [ports, setPorts] = useState<PortListEntry[]>([]);
  const [selectedPort, setSelectedPort] = useState<string>('');
  const [connected, setConnected] = useState(false);
  const [captureState, setCaptureState] = useState<CaptureState>('idle');
  const [fw, setFw] = useState<FwInfo | undefined>(undefined);
  const [packetCount, setPacketCount] = useState(0);

  // Serial config
  const [serialConfig, setSerialConfig] = useState<SerialConfig>({
    baudRate: 115200, dataBits: 8, stopBits: 1, parity: 'none', flowControl: 'none',
  });

  // Scan + filter (device-side) config
  const [scanConfig, setScanConfig] = useState<ScanConfig>({
    scanMode: 'channel_map', singleChannel: 37, channelMap: [37, 38, 39], intervalMs: 100,
  });
  const [filterConfig, setFilterConfig] = useState<FilterConfig>({ minRssi: -100 });

  // Packets / view
  const [packets, setPackets] = useState<SnifferPacket[]>([]);
  const [selectedPacket, setSelectedPacket] = useState<SnifferPacket | null>(null);
  const [isPaused, setIsPaused] = useState(false);
  const [autoScroll, setAutoScroll] = useState(true);
  const [activeTab, setActiveTab] = useState<ViewTab>('packets');

  // Stats + console
  const [stats, setStats] = useState<SnifferStats | undefined>(undefined);
  const [logs, setLogs] = useState<ConsoleLogEntry[]>([]);
  const [pps, setPps] = useState(0);

  const packetCountRef = useRef(0);
  const lastPktCountRef = useRef(0);
  const isPausedRef = useRef(false);
  isPausedRef.current = isPaused;

  // ── Host message handler ──────────────────────────────────────────
  useEffect(() => {
    const handler = (e: MessageEvent) => {
      const msg = e.data as HostToWebview;
      switch (msg.type) {
        case 'ports':
          setPorts(msg.ports);
          setSelectedPort((current) => msg.selectedPort || current || msg.ports[0]?.path || '');
          break;
        case 'status':
          setCaptureState(msg.state);
          setConnected(!!msg.connected);
          if (msg.fw) { setFw(msg.fw); }
          if (typeof msg.packetCount === 'number') {
            setPacketCount(msg.packetCount);
            packetCountRef.current = msg.packetCount;
          }
          if (msg.port) { setSelectedPort(msg.port); }
          break;
        case 'packetBatch':
          if (!isPausedRef.current) {
            setPackets((prev) => {
              const next = prev.length + msg.packets.length > MAX_PACKETS
                ? prev.concat(msg.packets).slice(prev.length + msg.packets.length - MAX_PACKETS)
                : prev.concat(msg.packets);
              return next;
            });
          }
          break;
        case 'stats':
          setStats(msg.stats);
          break;
        case 'log':
          setLogs((prev) => prev.concat(msg.entry).slice(-MAX_LOGS));
          break;
        case 'error':
          setLogs((prev) => prev.concat({
            id: Date.now() + Math.random(), timestamp: Date.now(), type: 'error', message: msg.message,
          }).slice(-MAX_LOGS));
          break;
      }
    };
    window.addEventListener('message', handler);
    postMessage({ command: 'ready' });
    return () => window.removeEventListener('message', handler);
  }, []);

  // ── Packet rate (pps) from host cumulative count ──────────────────
  useEffect(() => {
    const t = setInterval(() => {
      const delta = packetCountRef.current - lastPktCountRef.current;
      lastPktCountRef.current = packetCountRef.current;
      setPps(delta);
    }, 1000);
    return () => clearInterval(t);
  }, []);

  // ── Client-aggregated stats (from render buffer) ──────────────────
  const agg = useMemo(() => {
    const channelCounts: Record<number, number> = {};
    const devMap: Record<string, { count: number; lastRssi: number }> = {};
    let crcErrors = 0;
    let totalRssi = 0;
    let bytes = 0;
    for (const p of packets) {
      channelCounts[p.channel] = (channelCounts[p.channel] || 0) + 1;
      if (!p.crcMatch) { crcErrors++; }
      totalRssi += p.rssi;
      bytes += p.payloadLen;
      const key = p.addr || advTypeName(p.decoded?.adv_type as number);
      if (key) {
        devMap[key] = { count: (devMap[key]?.count || 0) + 1, lastRssi: p.rssi };
      }
    }
    const topDevices = Object.entries(devMap)
      .map(([mac, v]) => ({ mac, count: v.count, lastRssi: v.lastRssi }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 15);
    return {
      total: packets.length,
      crcErrors,
      bytes,
      avgRssi: packets.length ? Math.round(totalRssi / packets.length) : 0,
      channelCounts,
      topDevices,
    };
  }, [packets]);

  const sniffing = captureState === 'capturing';

  // ── Action handlers ───────────────────────────────────────────────
  const onAutoDetect = useCallback(() => postMessage({ command: 'detectPort' }), []);
  const onConnect = useCallback(() => {
    postMessage({ command: 'connect', options: { port: selectedPort, ...serialConfig } });
  }, [selectedPort, serialConfig]);
  const onDisconnect = useCallback(() => postMessage({ command: 'disconnect' }), []);
  const onHello = useCallback(() => postMessage({ command: 'hello' }), []);
  const onStats = useCallback(() => postMessage({ command: 'stats' }), []);
  const onSetChannel = useCallback((ch: number) => postMessage({ command: 'setChannel', channel: ch }), []);
  const onSetMap = useCallback((chs: number[], ms: number) =>
    postMessage({ command: 'setChannelMap', channels: chs, intervalMs: ms }), []);
  const onApplyFilter = useCallback((f: FilterConfig) => postMessage({ command: 'setFilter', filter: f }), []);
  const onStart = useCallback(() => {
    const opts: StartOptionsish = {};
    if (scanConfig.scanMode === 'single') { opts.channel = scanConfig.singleChannel; }
    else { opts.channels = scanConfig.channelMap; opts.intervalMs = scanConfig.intervalMs; }
    opts.filter = filterConfig;
    opts.decoderSpec = 'lynx-wireless';
    postMessage({ command: 'start', options: opts });
  }, [scanConfig, filterConfig]);
  const onStop = useCallback(() => postMessage({ command: 'stop' }), []);
  const onExport = useCallback((format: 'pcapng' | 'csv' | 'log' | 'json') =>
    postMessage({ command: 'exportBuffer', format }), []);
  const onSendCommand = useCallback((cmd: string) => postMessage({ command: 'sendCommand', cmd }), []);
  const onClearBuffer = useCallback(() => {
    setPackets([]);
    setSelectedPacket(null);
    postMessage({ command: 'clearHostBuffer' });
  }, []);
  const onApplyPreset = useCallback((scan: Partial<ScanConfig>, filter: Partial<FilterConfig>) => {
    setScanConfig((prev) => ({ ...prev, ...scan }));
    setFilterConfig((prev) => ({ ...prev, ...filter }));
    setActiveTab('packets');
  }, []);
  return (
    <div className="h-full w-full flex flex-col bg-[#1e1e1e] text-[#cccccc] overflow-hidden font-sans select-none">
      {/* Top tab strip */}
      <div className="h-9 bg-[#252526] border-b border-[#3c3c3c] flex items-center shrink-0">
        <div className="px-3 text-[12px] font-semibold text-[#cccccc] flex items-center gap-2">
          <span className="text-[#007acc]">Lynx Sniffer</span>
          {fw && <span className="text-[10px] text-[#858585] font-mono">fw {fw.fwMajor}.{fw.fwMinor}</span>}
        </div>
        <nav className="flex items-center h-full">
          {(['packets', 'spectrum', 'console', 'presets'] as ViewTab[]).map((tab) => (
            <button
              key={tab}
              onClick={() => setActiveTab(tab)}
              className={`h-full px-4 text-[11px] uppercase tracking-wide border-b-2 transition-colors cursor-pointer ${
                activeTab === tab
                  ? 'border-[#007acc] text-white'
                  : 'border-transparent text-[#858585] hover:text-[#cccccc]'
              }`}
            >
              {tab}
              {tab === 'packets' && agg.total > 0 && (
                <span className="ml-1.5 text-[9px] bg-[#333] text-[#cccccc] px-1 rounded">{agg.total}</span>
              )}
            </button>
          ))}
        </nav>
      </div>

      {/* Body: left rail + main */}
      <div className="flex-1 flex overflow-hidden">
        <aside className="w-72 bg-[#252526] border-r border-[#3c3c3c] flex flex-col overflow-y-auto shrink-0">
          <ConnectionPanel
            ports={ports}
            selectedPort={selectedPort}
            setSelectedPort={setSelectedPort}
            connected={connected}
            config={serialConfig}
            setConfig={setSerialConfig}
            fw={fw}
            onAutoDetect={onAutoDetect}
            onConnect={onConnect}
            onDisconnect={onDisconnect}
            onHello={onHello}
            onStats={onStats}
          />
          <ChannelScanPanel
            scanConfig={scanConfig}
            setScanConfig={setScanConfig}
            sniffing={sniffing}
            currentChannel={stats?.channel}
            onSetChannel={onSetChannel}
            onSetMap={onSetMap}
            onStart={onStart}
            onStop={onStop}
          />
          <FilterPanel
            filterConfig={filterConfig}
            setFilterConfig={setFilterConfig}
            connected={connected}
            onApply={onApplyFilter}
          />
        </aside>

        <main className="flex-1 flex flex-col overflow-hidden bg-[#1e1e1e]">
          <div className="flex-1 overflow-hidden">
            {activeTab === 'packets' && (
              <PacketsTab
                packets={packets}
                selectedPacket={selectedPacket}
                setSelectedPacket={setSelectedPacket}
                isPaused={isPaused}
                setIsPaused={setIsPaused}
                autoScroll={autoScroll}
                setAutoScroll={setAutoScroll}
                onClearBuffer={onClearBuffer}
                onExport={onExport}
                sniffing={sniffing}
              />
            )}
            {activeTab === 'spectrum' && (
              <SpectrumTab stats={stats} agg={agg} pps={pps} packetCount={packetCount} />
            )}
            {activeTab === 'console' && (
              <ConsoleTab logs={logs} onSendCommand={onSendCommand} onClearLogs={() => setLogs([])} connected={connected} />
            )}
            {activeTab === 'presets' && <PresetsTab onApplyPreset={onApplyPreset} />}
          </div>
          <StatusBarStrip
            connected={connected}
            sniffing={sniffing}
            captureState={captureState}
            port={selectedPort}
            channel={stats?.channel}
            pps={pps}
            captured={packetCount}
            crcErrors={stats?.crcErrors ?? agg.crcErrors}
          />
        </main>
      </div>
    </div>
  );
}

// Local helper type to avoid importing StartOptions into the JSX scope.
type StartOptionsish = {
  channel?: number;
  channels?: number[];
  intervalMs?: number;
  filter?: FilterConfig;
  decoderSpec?: string;
};
