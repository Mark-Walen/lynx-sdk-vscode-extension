import React, { useEffect, useRef, useState } from 'react';
import { Terminal as TerminalIcon, Send, Trash2, Copy, Check } from 'lucide-react';
import type { ConsoleLogEntry, ConsoleLogType } from '../types';
import { copyToClipboard } from '../utils/format';

const QUICK_COMMANDS = [
  'hello',
  'caps',
  'stats',
  'set-channel 37',
  'set-map 37,38,39 interval=100',
  'start',
  'stop',
];

const TYPE_COLOR: Record<ConsoleLogType, string> = {
  cmd: 'text-amber-300 font-bold',
  event: 'text-emerald-400',
  info: 'text-slate-300',
  error: 'text-rose-400 font-bold',
  rx: 'text-emerald-400',
  tx: 'text-cyan-400 font-bold',
};

interface Props {
  logs: ConsoleLogEntry[];
  onSendCommand: (cmd: string) => void;
  onClearLogs: () => void;
  connected: boolean;
}

export function ConsoleTab(props: Props) {
  const { logs, connected } = props;
  const [input, setInput] = useState('');
  const [copied, setCopied] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (endRef.current) { endRef.current.scrollIntoView({ behavior: 'smooth' }); }
  }, [logs.length]);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!input.trim()) { return; }
    props.onSendCommand(input.trim());
    setInput('');
  };

  const copyAll = async () => {
    const text = logs.map((l) => `[${new Date(l.timestamp).toLocaleTimeString()}] [${l.type.toUpperCase()}] ${l.message}`).join('\n');
    await copyToClipboard(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <div className="flex-1 bg-[#1e1e1e] text-[#cccccc] flex flex-col h-full font-mono text-xs overflow-hidden">
      <div className="h-9 bg-[#252526] border-b border-[#3c3c3c] flex items-center justify-between px-3 shrink-0">
        <div className="flex items-center gap-2">
          <TerminalIcon className="w-4 h-4 text-[#007acc]" />
          <span className="font-semibold text-[11px]">Protocol Console</span>
          <span className={`text-[10px] px-1.5 py-0.5 rounded ${connected ? 'bg-emerald-950 text-emerald-400' : 'bg-zinc-800 text-zinc-400'}`}>
            {connected ? 'connected' : 'disconnected'}
          </span>
        </div>
        <div className="flex items-center gap-2">
          <button onClick={copyAll} className="flex items-center gap-1 bg-[#3c3c3c] hover:bg-[#4a4a4a] text-white text-[10px] px-2 py-1 rounded cursor-pointer">
            {copied ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
            {copied ? 'Copied' : 'Copy'}
          </button>
          <button onClick={props.onClearLogs} className="flex items-center gap-1 bg-[#3c3c3c] hover:bg-rose-800 text-white text-[10px] px-2 py-1 rounded cursor-pointer">
            <Trash2 className="w-3 h-3" /> Clear
          </button>
        </div>
      </div>

      <div className="bg-[#2a2d2e] p-2 border-b border-[#3c3c3c] flex flex-wrap items-center gap-1.5 shrink-0">
        <span className="text-[10px] text-[#858585] uppercase mr-1">Quick:</span>
        {QUICK_COMMANDS.map((c) => (
          <button key={c} onClick={() => props.onSendCommand(c)} disabled={!connected && c !== 'hello'}
            className="text-[10px] bg-[#1e1e1e] hover:bg-[#007acc] text-cyan-300 hover:text-white px-2 py-0.5 rounded border border-[#444] transition-colors cursor-pointer disabled:opacity-40">
            {c}
          </button>
        ))}
      </div>

      <div className="flex-1 overflow-y-auto p-3 space-y-0.5 bg-[#181818] leading-relaxed">
        {logs.length === 0 ? (
          <div className="text-[#858585] py-8 text-center">Console output appears here. Commands map to the S2 binary protocol.</div>
        ) : logs.map((l) => (
          <div key={l.id} className="flex items-start gap-2 hover:bg-[#252526] px-1 rounded">
            <span className="text-[#858585] text-[10px] shrink-0">[{new Date(l.timestamp).toLocaleTimeString()}]</span>
            <span className={`text-[10px] font-bold uppercase shrink-0 w-12 ${TYPE_COLOR[l.type]}`}>{l.type}</span>
            <span className={`break-all ${TYPE_COLOR[l.type]}`}>{l.message}</span>
          </div>
        ))}
        <div ref={endRef} />
      </div>

      <form onSubmit={submit} className="p-2 bg-[#252526] border-t border-[#3c3c3c] flex items-center gap-2 shrink-0">
        <span className="text-cyan-400 font-bold pl-1">&gt;</span>
        <input type="text" placeholder="command: hello | stats | set-channel 37 | set-map 37,38,39 interval=100 | start | stop"
          value={input} onChange={(e) => setInput(e.target.value)}
          className="flex-1 bg-[#1e1e1e] border border-[#3c3c3c] rounded px-3 py-1.5 text-white font-mono focus:outline-none focus:border-[#007acc]" />
        <button type="submit" className="flex items-center gap-1 bg-[#007acc] hover:bg-[#005fb8] text-white px-3 py-1.5 rounded text-xs cursor-pointer">
          <Send className="w-3.5 h-3.5" /> Send
        </button>
      </form>
    </div>
  );
}
