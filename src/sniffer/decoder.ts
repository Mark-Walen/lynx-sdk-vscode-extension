/**
 * Sniffer packet decoder system.
 * Ported from commands/sniffer.py — Decoder base class and LynxWirelessDecoder.
 */

export interface RawPacket {
  timestampUs: number;
  reportSeq?: number;
  rssi: number;
  channel: number;
  phy: number;
  addrType?: number;
  addrLen?: number;
  addr: Buffer;
  payloadCrc16?: number;
  payloadCrc16Calculated?: number;
  payloadCrc16Match?: number;
  crcOk?: number;
  payload: Buffer;
}

export interface DecodedRecord {
  [key: string]: string | number;
}

/**
 * Base decoder class — mirrors Python Decoder in sniffer.py.
 */
export abstract class Decoder {
  abstract name: string;
  abstract fields: string[];

  abstract decode(packet: RawPacket): DecodedRecord | null;

  summary(record: DecodedRecord): string {
    const parts = this.fields
      .filter(k => k in record)
      .map(k => `${k}=${record[k]}`);
    return `${this.name} ${parts.join(' ')}`.trim();
  }
}

/**
 * Modbus CRC-16.
 */
function modbusCrc16(data: Buffer): number {
  let crc = 0xFFFF;
  for (const byte of data) {
    crc ^= byte;
    for (let i = 0; i < 8; i++) {
      if (crc & 1) {
        crc = (crc >> 1) ^ 0xA001;
      } else {
        crc >>= 1;
      }
    }
  }
  return crc & 0xFFFF;
}

/**
 * Bit-field reader for packed protocol fields.
 */
function bitRead(buffer: Buffer, bitOffset: number, width: number): number {
  let result = 0;
  let shift = 0;
  let bitIdx = bitOffset;
  let remaining = width;
  while (remaining > 0) {
    const byteIdx = Math.floor(bitIdx / 8);
    const bitPos = bitIdx % 8;
    const bitsToRead = Math.min(remaining, 8 - bitPos);
    const mask = (1 << bitsToRead) - 1;
    result |= ((buffer[byteIdx] >> bitPos) & mask) << shift;
    shift += bitsToRead;
    remaining -= bitsToRead;
    bitIdx += bitsToRead;
  }
  return result;
}

function advTypeName(advType: number): string {
  const names: Record<number, string> = {
    0x00: 'PHB',
    0x01: 'SEQ_SYNC',
    0x02: 'PROVISION_CMD',
    0x03: 'PROVISION_QUERY',
    0x04: 'PROVISION_RESULT',
    0x05: 'FORCE_PROVISION',
    0x06: 'CONTROL',
    0x07: 'CONTROL_ACK',
    0x08: 'LYNX_CI',
    0x09: 'LYNX_CI_ACK',
    0x0E: 'DATA_TEST',
    0x0F: 'SYNC_SLOT',
  };
  return names[advType] || `0x${advType.toString(16).toUpperCase()}`;
}

function addrTypeName(t: number | undefined): string {
  if (t === 0) { return 'public'; }
  if (t === 1) { return 'random'; }
  if (t === undefined) { return 'unknown'; }
  return `0x${t.toString(16).toUpperCase().padStart(2, '0')}`;
}

function formatAddrRaw(addr: Buffer): string {
  if (!addr.length) { return ''; }
  return Array.from(addr).map(b => b.toString(16).padStart(2, '0')).join(':');
}

function payloadHex(data: Buffer): string {
  return Array.from(data).map(b => b.toString(16).padStart(2, '0')).join(' ');
}

/**
 * Lynx Wireless packet decoder.
 * Decodes BLE Mesh advertising payloads with packed fields.
 */
export class LynxWirelessDecoder extends Decoder {
  name = 'lynx-wireless';
  fields = [
    'adv_type', 'adv_type_name', 'addr_type', 'addr',
    'src_addr', 'dst_addr', 'dst_addr_type',
    'seq', 'ttl_p', 'ttl_rt', 'trans_prob',
    'pdu_len', 'crc', 'crc_calc', 'crc_match', 'pdu_hex',
  ];

  decode(packet: RawPacket): DecodedRecord | null {
    const data = packet.payload;
    const MIN_SIZE = 9 + 2; // LYNX_WIRELESS_HEADER_SIZE + CRC_SIZE

    if (data.length < MIN_SIZE) { return null; }

    const payloadLen = bitRead(data, 65, 7);
    const totalLen = 9 + payloadLen + 2;
    if (payloadLen > 20 || totalLen !== data.length) { return null; }

    const pdu = data.subarray(9, 9 + payloadLen);
    const crc = data.readUInt16LE(9 + payloadLen);
    const crcCalc = modbusCrc16(pdu);

    const addr = packet.addr;
    const addrType = packet.addrType;
    const adv = bitRead(data, 0, 4);

    return {
      adv_type: adv,
      adv_type_name: advTypeName(adv),
      addr_type: addrTypeName(addrType),
      addr: formatAddrRaw(addr),
      src_addr: `0x${bitRead(data, 5, 16).toString(16).toUpperCase().padStart(4, '0')}`,
      dst_addr: `0x${bitRead(data, 21, 16).toString(16).toUpperCase().padStart(4, '0')}`,
      dst_addr_type: bitRead(data, 4, 1),
      seq: bitRead(data, 37, 16),
      ttl_p: bitRead(data, 53, 3),
      ttl_rt: bitRead(data, 56, 3),
      trans_prob: bitRead(data, 59, 6),
      pdu_len: payloadLen,
      crc: `0x${crc.toString(16).toUpperCase().padStart(4, '0')}`,
      crc_calc: `0x${crcCalc.toString(16).toUpperCase().padStart(4, '0')}`,
      crc_match: crc === crcCalc ? 1 : 0,
      pdu_hex: payloadHex(pdu),
    };
  }

  summary(record: DecodedRecord): string {
    const addrLabel = record['addr_type'] === 'public' ? 'mac' : 'netkey';
    const addr = record['addr'] || '';
    const head = addr
      ? `lynx_wireless adv=${record['adv_type_name']}(${record['adv_type']}) ${addrLabel}=${addr}`
      : `lynx_wireless adv=${record['adv_type_name']}(${record['adv_type']})`;
    return [
      head,
      `src=${record['src_addr']}`,
      `dst=${record['dst_addr']}`,
      `dst_type=${record['dst_addr_type']}`,
      `seq=${record['seq']}`,
      `ttl_p=${record['ttl_p']}`,
      `ttl_rt=${record['ttl_rt']}`,
      `trans_prob=${record['trans_prob']}`,
      `pdu_len=${record['pdu_len']}`,
      `crc=${record['crc']}`,
      `crc_calc=${record['crc_calc']}`,
      `crc_match=${record['crc_match']}`,
      record['pdu_hex'] ? `pdu=${record['pdu_hex']}` : '',
    ].filter(Boolean).join(' ');
  }
}

/**
 * Built-in decoder registry.
 */
export const BUILTIN_DECODERS: Record<string, new () => Decoder> = {
  'lynx-wireless': LynxWirelessDecoder,
};

/**
 * Parse raw packet payload from sniffer frame.
 * Handles multiple packet format versions (21, 25, 26, 27-byte headers).
 * Ported from sniffer.py:parse_packet_payload().
 */
export function parsePacketPayload(payload: Buffer): RawPacket | null {
  // Version with 27-byte header
  if (payload.length >= 27) {
    const pktLen = payload.readUInt16LE(25);
    if (payload[17] <= 6 && 27 + pktLen === payload.length) {
      const pkt = payload.subarray(27, 27 + pktLen);
      const pktCrc = payload.readUInt16LE(15);
      const crcCalc = modbusCrc16(pkt);
      return {
        timestampUs: Number(payload.readBigUInt64LE(0)),
        reportSeq: payload.readUInt32LE(8),
        rssi: payload.readInt8(12),
        channel: payload[13],
        phy: payload[14],
        payloadCrc16: pktCrc,
        payloadCrc16Calculated: crcCalc,
        payloadCrc16Match: pktCrc === crcCalc ? 1 : 0,
        addrLen: payload[17],
        addrType: payload[18],
        addr: payload.subarray(19, 19 + Math.min(payload[17], 6)),
        payload: pkt,
      };
    }
  }

  // Version with 26-byte header
  if (payload.length >= 26) {
    const pktLen = payload.readUInt16LE(24);
    if (payload[17] <= 6 && 26 + pktLen === payload.length) {
      const pkt = payload.subarray(26, 26 + pktLen);
      const pktCrc = payload.readUInt16LE(15);
      const crcCalc = modbusCrc16(pkt);
      return {
        timestampUs: Number(payload.readBigUInt64LE(0)),
        reportSeq: payload.readUInt32LE(8),
        rssi: payload.readInt8(12),
        channel: payload[13],
        phy: payload[14],
        payloadCrc16: pktCrc,
        payloadCrc16Calculated: crcCalc,
        payloadCrc16Match: pktCrc === crcCalc ? 1 : 0,
        addrLen: payload[17],
        addr: payload.subarray(18, 18 + Math.min(payload[17], 6)),
        payload: pkt,
      };
    }
  }

  // Version with 25-byte header
  if (payload.length >= 25) {
    const pktLen = payload.readUInt16LE(23);
    if (payload[16] <= 6 && 25 + pktLen === payload.length) {
      return {
        timestampUs: Number(payload.readBigUInt64LE(0)),
        reportSeq: payload.readUInt32LE(8),
        rssi: payload.readInt8(12),
        channel: payload[13],
        phy: payload[14],
        crcOk: payload[15],
        addr: payload.subarray(17, 17 + Math.min(payload[16], 6)),
        payload: payload.subarray(25, 25 + pktLen),
      };
    }
  }

  // Version with 21-byte header
  if (payload.length >= 21) {
    const pktLen = payload.readUInt16LE(19);
    if (payload[12] <= 6 && 21 + pktLen === payload.length) {
      return {
        timestampUs: Number(payload.readBigUInt64LE(0)),
        rssi: payload.readInt8(8),
        channel: payload[9],
        phy: payload[10],
        crcOk: payload[11],
        addr: payload.subarray(13, 13 + Math.min(payload[12], 6)),
        payload: payload.subarray(21, 21 + pktLen),
      };
    }
  }

  // Version with 14-byte header (no address)
  if (payload.length >= 14) {
    const pktLen = payload.readUInt16LE(12);
    if (14 + pktLen === payload.length) {
      return {
        timestampUs: Number(payload.readBigUInt64LE(0)),
        rssi: payload.readInt8(8),
        channel: payload[9],
        phy: payload[10],
        crcOk: payload[11],
        addr: Buffer.alloc(0),
        payload: payload.subarray(14, 14 + pktLen),
      };
    }
  }

  return null;
}

/**
 * Load a decoder by name.
 * Only supports built-in decoders in the TS extension.
 * (Python custom decoder loading is not supported — JS/TS custom decoders
 * could be added later via dynamic import.)
 */
export function loadDecoder(spec: string | undefined): Decoder | undefined {
  if (!spec) { return undefined; }
  const Cls = BUILTIN_DECODERS[spec];
  if (Cls) { return new Cls(); }
  return undefined;
}
