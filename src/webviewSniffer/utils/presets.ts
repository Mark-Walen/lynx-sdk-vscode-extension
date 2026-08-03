import type { ScanConfig, FilterConfig } from '../types';

export interface SnifferPreset {
  name: string;
  desc: string;
  color: string; // tailwind text color class for the icon accent
  scan: Partial<ScanConfig>;
  filter: Partial<FilterConfig>;
}

/** Real-protocol presets (BLE 0..39 channel space, Lynx-Wireless mesh). */
export const PRESETS: SnifferPreset[] = [
  {
    name: 'BLE Advertising Channels (37, 38, 39)',
    desc: 'Round-robin the three BLE primary advertising channels at 100 ms dwell. Catches Lynx mesh beacons and provisioning traffic.',
    color: 'text-emerald-400',
    scan: { scanMode: 'channel_map', channelMap: [37, 38, 39], intervalMs: 100 },
    filter: { minRssi: -90 },
  },
  {
    name: 'Lynx Mesh Single Channel (Ch 19)',
    desc: 'Park on one channel and capture everything on it - useful for deep-diving a known mesh conversation.',
    color: 'text-cyan-400',
    scan: { scanMode: 'single', singleChannel: 19 },
    filter: { minRssi: -95 },
  },
  {
    name: 'Wide-Band Sweep (10, 22, 34, 38)',
    desc: 'Default Lynx channel map at 4 s dwell - broad coverage across the band for general monitoring.',
    color: 'text-amber-400',
    scan: { scanMode: 'channel_map', channelMap: [10, 22, 34, 38], intervalMs: 4000 },
    filter: { minRssi: -90 },
  },
  {
    name: 'Strong Signal Only (RSSI > -65 dBm)',
    desc: 'Filter out weak background RF and capture only close-proximity transmitters.',
    color: 'text-rose-400',
    scan: { scanMode: 'channel_map', channelMap: [37, 38, 39], intervalMs: 200 },
    filter: { minRssi: -65 },
  },
];
