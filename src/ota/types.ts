/**
 * Lynx OTA configuration - mirrors the AI-studio reference types
 * (`lynx-sniffer-vs-code-extension/src/types/sniffer.ts` LynxOtaConfig) and
 * the `BleScanDevice` record produced by `lynx ota scan` on the Python side.
 */

/** Connection tabs are UART and BLE only. */
export type OtaConnectionMode = 'uart' | 'ble';

export type OtaFirmwareType = 'module' | 'mcu-control' | 'mcu-driver';

export type BleBrandCategory =
  | 'Apple'
  | 'Microsoft'
  | 'Samsung'
  | 'Google'
  | 'Bluetooth Mesh'
  | 'Beacons'
  | 'Lynx Device'
  | 'Other';

/**
 * One scanned BLE device. Mirrors `BleScanDevice` in
 * `scripts/lynx_sdk/ota/transport_ble.py` (JSON via the `BLE_DEVICE ` line
 * contract) and the reference `BleDeviceItem`. `address`/`name` double as the
 * connect targets for `--ble` / `--ble-name`.
 */
export interface BleScanDevice {
  address: string;
  name: string;
  rssi: number;
  deviceType: string;
  advType: string;
  flags: string;
  manufacturerData: string;
  serviceUuids: string[];
  txPower: string;
  appearance: string;
  brandCategory: BleBrandCategory;
  advDataHex: string;
}

/**
 * Upgrade progress frame emitted by `lynx ota upgrade --progress` as JSON
 * Lines on stdout after every data send and at stage transitions. Mirrors the
 * dicts pushed through `OtaClient.upgrade(progress_cb=...)` on the Python side.
 */
export interface UpgradeProgress {
  stage: 'start' | 'ready' | 'transfer' | 'end' | 'complete' | 'error' | 'cancelled';
  /** Chunks sent so far (transfer). */
  sent?: number;
  /** Total chunks (transfer). */
  total?: number;
  /** Bytes sent so far (transfer). */
  sent_bytes?: number;
  /** Firmware size in bytes (start/transfer). */
  total_bytes?: number;
  /** 0..100 progress (transfer). */
  percent?: number;
  /** Target node id, hex without prefix (ready/transfer/end). */
  node?: number;
  /** Target node ids (start). */
  nodes?: number[];
  /** Error / cancelled message. */
  message?: string;
}

export interface LynxOtaConfig {
  connectionMode: OtaConnectionMode;
  /** Serial port, e.g. "COM7". Used when connectionMode === 'uart'. */
  uartPort: string;
  baudrate: number;
  /** BLE peer address, e.g. "00:11:22:33:44:55". Used for 'ble'. */
  bleAddress: string;
  /** BLE device name to connect to (used when no address is set). */
  bleName: string;
  /** Path to the firmware .bin to upload. */
  fwPath: string;
  type: OtaFirmwareType;
  /** Comma-separated node IDs (hex), e.g. "0x0001,0x0002". */
  nodeIds: string;
  /** Optional firmware version "major.minor.patch". */
  version: string;
  /** Response timeout (seconds). */
  timeout: number;
}
