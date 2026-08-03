import React from 'react';
import { Circle, Radio, Plug } from 'lucide-react';
import type { CaptureState } from '../types';

interface Props {
  connected: boolean;
  sniffing: boolean;
  captureState: CaptureState;
  port?: string;
  channel?: number;
  pps: number;
  captured: number;
  crcErrors: number;
}

export function StatusBarStrip(props: Props) {
  const { connected, sniffing, captureState, port, channel, pps, captured, crcErrors } = props;

  const stateColor = captureState === 'error' ? 'text-rose-400' : sniffing ? 'text-emerald-400' : 'text-[#858585]';
  const stateLabel = captureState === 'error' ? 'error' : sniffing ? 'capturing' : 'idle';

  return (
    <div className="h-7 bg-[#007acc] text-white flex items-center justify-between px-3 text-[10px] font-mono shrink-0">
      <div className="flex items-center gap-4">
        <span className="flex items-center gap-1">
          {sniffing ? <Radio className="w-3 h-3 animate-pulse" /> : <Circle className="w-2.5 h-2.5 fill-current" />}
          <span className={stateColor}>{stateLabel}</span>
        </span>
        <span className="flex items-center gap-1"><Plug className="w-3 h-3" />{port || 'no port'}</span>
        {channel !== undefined && <span>ch {channel}</span>}
      </div>
      <div className="flex items-center gap-4">
        <span>{pps} pkt/s</span>
        <span>{captured.toLocaleString()} captured</span>
        <span className={crcErrors > 0 ? 'text-amber-200' : ''}>{crcErrors} crc</span>
      </div>
    </div>
  );
}
