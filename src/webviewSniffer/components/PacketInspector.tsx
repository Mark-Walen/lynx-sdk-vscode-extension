import React, { useState } from 'react';
import { Copy, Check, Layers, ChevronDown, ChevronRight } from 'lucide-react';
import type { SnifferPacket } from '../types';
import { advTypeName } from '../types';
import { hexToBytes, byteToAscii, formatTimestampUs, copyToClipboard } from '../utils/format';

interface DetailSection {
  title: string;
  fields: { label: string; value: string }[];
}

function buildSections(packet: SnifferPacket): DetailSection[] {
  const d = packet.decoded;
  const sections: DetailSection[] = [
    {
      title: 'PHY Metadata',
      fields: [
        { label: 'Timestamp', value: formatTimestampUs(packet.timestampUs) },
        { label: 'Report Seq', value: String(packet.reportSeq ?? '-') },
        { label: 'Channel', value: String(packet.channel) },
        { label: 'PHY', value: String(packet.phy) },
        { label: 'RSSI', value: `${packet.rssi} dBm` },
        { label: 'Addr Type', value: packet.addrType === 0 ? 'public' : packet.addrType === 1 ? 'random' : String(packet.addrType ?? '-') },
        { label: 'Addr', value: packet.addr || '-' },
        { label: 'Payload Len', value: `${packet.payloadLen} B` },
        { label: 'CRC Match', value: packet.crcMatch ? 'OK' : 'FAIL' },
      ],
    },
  ];

  if (d) {
    sections.push({
      title: 'Lynx Wireless Header',
      fields: [
        { label: 'adv_type', value: `${advTypeName(d.adv_type as number)} (${d.adv_type})` },
        { label: 'addr_type', value: String(d.addr_type) },
        { label: 'addr', value: String(d.addr) },
        { label: 'src_addr', value: String(d.src_addr) },
        { label: 'dst_addr', value: String(d.dst_addr) },
        { label: 'dst_addr_type', value: String(d.dst_addr_type) },
        { label: 'seq', value: String(d.seq) },
      ],
    });
    sections.push({
      title: 'TTL / Transport',
      fields: [
        { label: 'ttl_p', value: String(d.ttl_p) },
        { label: 'ttl_rt', value: String(d.ttl_rt) },
        { label: 'trans_prob', value: String(d.trans_prob) },
      ],
    });
    sections.push({
      title: 'PDU / CRC',
      fields: [
        { label: 'pdu_len', value: String(d.pdu_len) },
        { label: 'crc (reported)', value: String(d.crc) },
        { label: 'crc (calc)', value: String(d.crc_calc) },
        { label: 'crc_match', value: String(d.crc_match) },
        { label: 'pdu_hex', value: String(d.pdu_hex) },
      ],
    });
  }
  return sections;
}

export function PacketInspector(props: { packet: SnifferPacket | null }) {
  const { packet } = props;
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [hovered, setHovered] = useState<number | null>(null);
  const [copied, setCopied] = useState(false);

  if (!packet) {
    return (
      <div className="h-full bg-[#1e1e1e] border-t border-[#3c3c3c] flex items-center justify-center text-[#858585] text-xs font-mono">
        Select a packet from the table above to inspect decoded fields and raw bytes.
      </div>
    );
  }

  const sections = buildSections(packet);
  const bytes = hexToBytes(packet.payloadHex);

  const handleCopy = async () => {
    const lines = [`# Packet ts=${packet.timestampUs} ch=${packet.channel} rssi=${packet.rssi}dBm`];
    for (let i = 0; i < bytes.length; i += 16) {
      const chunk = bytes.slice(i, i + 16);
      const offset = i.toString(16).padStart(4, '0');
      const hex = chunk.join(' ').padEnd(47, ' ');
      const ascii = chunk.map(byteToAscii).join('');
      lines.push(`${offset}  ${hex}  |${ascii}|`);
    }
    await copyToClipboard(lines.join('\n'));
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  const toggle = (title: string) => setExpanded((p) => ({ ...p, [title]: !p[title] }));

  return (
    <div className="h-full bg-[#1e1e1e] text-[#cccccc] flex flex-col border-t border-[#3c3c3c] text-xs overflow-hidden">
      <div className="h-7 bg-[#252526] border-b border-[#3c3c3c] flex items-center justify-between px-3 shrink-0">
        <div className="flex items-center gap-2">
          <Layers className="w-3.5 h-3.5 text-[#007acc]" />
          <span className="font-semibold text-[11px]">Packet Inspector</span>
          <span className="bg-[#007acc] text-white text-[10px] px-1.5 py-0.2 rounded font-mono">Ch {packet.channel}</span>
          <span className="text-[#858585] text-[11px] font-mono">{advTypeName(packet.decoded?.adv_type as number)}</span>
        </div>
        <button onClick={handleCopy}
          className="flex items-center gap-1 bg-[#3c3c3c] hover:bg-[#4a4a4a] text-white text-[10px] px-2 py-0.5 rounded cursor-pointer">
          {copied ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
          {copied ? 'Copied' : 'Copy Hex'}
        </button>
      </div>

      <div className="flex-1 grid grid-cols-1 md:grid-cols-2 overflow-hidden">
        {/* Decoded field tree */}
        <div className="overflow-y-auto p-2 border-r border-[#3c3c3c] space-y-2">
          {packet.decodedSummary && (
            <div className="bg-[#252526] border border-[#333] rounded p-2 font-mono text-[10px] text-[#9cdcfe] break-all">
              {packet.decodedSummary}
            </div>
          )}
          {sections.map((s, idx) => {
            const isOpen = expanded[s.title] ?? true;
            return (
              <div key={idx} className="bg-[#252526] rounded border border-[#333] overflow-hidden">
                <button onClick={() => toggle(s.title)}
                  className="w-full flex items-center gap-1 p-2 bg-[#2a2d2e] hover:bg-[#333] text-left text-[11px] font-medium text-cyan-300 cursor-pointer">
                  {isOpen ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
                  {s.title}
                </button>
                {isOpen && (
                  <div className="p-2 space-y-1 font-mono text-[11px] bg-[#1e1e1e]">
                    {s.fields.map((f, fi) => (
                      <div key={fi} className="flex items-baseline justify-between p-1 rounded hover:bg-[#2a2d2e]">
                        <span className="text-[#858585]">{f.label}:</span>
                        <span className="text-[#9cdcfe] text-right font-medium break-all">{f.value}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {/* Hex dump */}
        <div className="overflow-y-auto p-2 bg-[#181818] font-mono text-[11px] leading-relaxed select-text">
          <div className="text-[10px] text-[#858585] border-b border-[#333] pb-1 flex justify-between">
            <span>OFFSET  00 01 02 03 04 05 06 07 08 09 0A 0B 0C 0D 0E 0F</span>
            <span>ASCII</span>
          </div>
          {bytes.length === 0 ? (
            <div className="text-[#858585] py-4 text-center">no payload bytes</div>
          ) : (
            Array.from({ length: Math.ceil(bytes.length / 16) }).map((_, rowIdx) => {
              const row = bytes.slice(rowIdx * 16, rowIdx * 16 + 16);
              const offsetStr = (rowIdx * 16).toString(16).padStart(4, '0').toUpperCase();
              const ascii = row.map(byteToAscii).join('');
              return (
                <div key={rowIdx} className="flex items-center justify-between hover:bg-[#252526] px-1 rounded">
                  <div className="flex items-center gap-2">
                    <span className="text-[#858585] select-none">{offsetStr}</span>
                    <div className="flex gap-1">
                      {row.map((b, bi) => {
                        const abs = rowIdx * 16 + bi;
                        const isHovered = hovered === abs;
                        return (
                          <span key={bi} onMouseEnter={() => setHovered(abs)} onMouseLeave={() => setHovered(null)}
                            className={`px-0.5 rounded cursor-pointer ${isHovered ? 'bg-amber-500 text-black font-bold' : 'text-[#dcdcaa] hover:text-white hover:bg-[#007acc]'}`}>
                            {b}
                          </span>
                        );
                      })}
                    </div>
                  </div>
                  <div className="text-[#ce9178] tracking-widest pl-2 border-l border-[#333]">{ascii}</div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
