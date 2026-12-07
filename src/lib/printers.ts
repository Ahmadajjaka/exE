import type { PrinterProfile } from '../types';
import { apiFetch } from './api';

export interface PrinterHubState {
  profiles: PrinterProfile[];
  defaultPrinterId: string;
}

// Optional in-memory Web Bluetooth writable GATT characteristic for BLE thermal printers
let activeBleDeviceName = '';
let activeBleCharacteristic: { writeValue: (value: BufferSource) => Promise<void> } | null = null;

export function getActiveBleDeviceName(): string {
  return activeBleDeviceName;
}

export async function fetchPrinterHubState(): Promise<PrinterHubState> {
  return apiFetch<PrinterHubState>('/api/printers');
}

export async function savePrinterHubState(state: PrinterHubState): Promise<void> {
  await apiFetch('/api/printers', {
    method: 'PUT',
    body: JSON.stringify(state),
  });
}

export async function pairBluetoothThermalPrinter(): Promise<{
  ok: boolean;
  deviceName: string;
  bleConnected: boolean;
  message: string;
}> {
  const nav = navigator as unknown as {
    bluetooth?: {
      requestDevice: (opts: {
        acceptAllDevices?: boolean;
        optionalServices?: string[];
      }) => Promise<{
        name?: string;
        gatt?: {
          connect: () => Promise<{
            getPrimaryServices: () => Promise<
              Array<{
                getCharacteristics: () => Promise<
                  Array<{
                    properties?: { write?: boolean; writeWithoutResponse?: boolean };
                    writeValue: (value: BufferSource) => Promise<void>;
                  }>
                >;
              }>
            >;
          }>;
        };
      }>;
    };
  };

  if (!nav.bluetooth) {
    throw new Error(
      'ميزة Web Bluetooth المباشرة غير متاحة في هذه النافذة. على نظام Windows يمكنك إقران طابعة البلوتوث من إعدادات ويندوز ثم اختيارها كطابعة نظام أو إدخال اسمها/منفذ COM.'
    );
  }

  const device = await nav.bluetooth.requestDevice({
    acceptAllDevices: true,
    optionalServices: [
      '000018f0-0000-1000-8000-00805f9b34fb',
      '49535343-fe7d-4ae5-8fa9-9fafd205e455',
      '0000ff00-0000-1000-8000-00805f9b34fb',
      'e7810a71-73ae-499d-8c15-faa9aef0c3f2',
    ],
  });

  const deviceName = device.name || 'Bluetooth Thermal Printer';
  activeBleDeviceName = deviceName;
  activeBleCharacteristic = null;

  try {
    if (device.gatt) {
      const server = await device.gatt.connect();
      const services = await server.getPrimaryServices();
      for (const svc of services) {
        const chars = await svc.getCharacteristics();
        const writable = chars.find((c) => c.properties?.write || c.properties?.writeWithoutResponse);
        if (writable) {
          activeBleCharacteristic = writable;
          break;
        }
      }
    }
  } catch {
    // Device paired/selected even if GATT writable service is not exposed (e.g. Classic SPP COM printer)
  }

  return {
    ok: true,
    deviceName,
    bleConnected: Boolean(activeBleCharacteristic),
    message: activeBleCharacteristic
      ? `تم اقتران طابعة البلوتوث (${deviceName}) وتجهيز قناة الطباعة المباشرة بنجاح.`
      : `تم التعرف على جهاز البلوتوث (${deviceName}). إذا كانت طابعة Bluetooth Classic SPP على Windows، تأكد من اقترانها في إعدادات طابعات Windows للطباعة عبر النظام.`,
  };
}

export async function printEscPosViaBluetooth(lines: string[], cutPaper = true, openCashDrawer = false): Promise<boolean> {
  if (!activeBleCharacteristic) return false;
  const enc = new TextEncoder();
  const payloadParts: Uint8Array[] = [
    new Uint8Array([0x1b, 0x40]), // ESC @
    enc.encode(lines.join('\n') + '\n\n\n\n'),
  ];
  if (openCashDrawer) {
    payloadParts.push(new Uint8Array([0x1b, 0x70, 0x00, 0x19, 0xfa]));
  }
  if (cutPaper) {
    payloadParts.push(new Uint8Array([0x1d, 0x56, 0x42, 0x00]));
  }
  const totalLen = payloadParts.reduce((s, p) => s + p.length, 0);
  const full = new Uint8Array(totalLen);
  let offset = 0;
  for (const part of payloadParts) {
    full.set(part, offset);
    offset += part.length;
  }

  // Send in 100-byte BLE MTU chunks
  for (let i = 0; i < full.length; i += 100) {
    const chunk = full.slice(i, i + 100);
    await activeBleCharacteristic.writeValue(chunk);
  }
  return true;
}
