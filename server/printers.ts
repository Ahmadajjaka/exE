import net from 'net';

export interface WifiTestResult {
  ok: boolean;
  message: string;
  latencyMs?: number;
}

export interface EscPosReceiptPayload {
  host: string;
  port?: number;
  paperWidth?: '80mm' | '58mm';
  storeTitle?: string;
  subtitle?: string;
  headerLines?: string[];
  bodyLines?: string[];
  footerLines?: string[];
  openCashDrawer?: boolean;
  cutPaper?: boolean;
}

function buildEscPosBuffer(payload: EscPosReceiptPayload): Buffer {
  const chunks: Buffer[] = [];
  // ESC @ : Initialize printer
  chunks.push(Buffer.from([0x1b, 0x40]));

  // Center align for header
  chunks.push(Buffer.from([0x1b, 0x61, 0x01]));
  // Bold on
  chunks.push(Buffer.from([0x1b, 0x45, 0x01]));
  const title = payload.storeTitle || 'MAMO HARDWARE';
  chunks.push(Buffer.from(`${title}\n`, 'utf8'));
  chunks.push(Buffer.from([0x1b, 0x45, 0x00]));

  if (payload.subtitle) {
    chunks.push(Buffer.from(`${payload.subtitle}\n`, 'utf8'));
  }

  const sep = payload.paperWidth === '58mm' ? '--------------------------------\n' : '------------------------------------------\n';
  chunks.push(Buffer.from(sep, 'ascii'));

  // Left/Normal align for lines
  chunks.push(Buffer.from([0x1b, 0x61, 0x00]));
  for (const line of payload.headerLines || []) {
    chunks.push(Buffer.from(`${line}\n`, 'utf8'));
  }
  if ((payload.headerLines || []).length > 0) {
    chunks.push(Buffer.from(sep, 'ascii'));
  }
  for (const line of payload.bodyLines || []) {
    chunks.push(Buffer.from(`${line}\n`, 'utf8'));
  }
  if ((payload.footerLines || []).length > 0) {
    chunks.push(Buffer.from(sep, 'ascii'));
    chunks.push(Buffer.from([0x1b, 0x61, 0x01]));
    for (const line of payload.footerLines || []) {
      chunks.push(Buffer.from(`${line}\n`, 'utf8'));
    }
  }

  // Feed 4 lines
  chunks.push(Buffer.from('\n\n\n\n', 'ascii'));

  // Optional Cash Drawer Kick: ESC p 0 25 250
  if (payload.openCashDrawer) {
    chunks.push(Buffer.from([0x1b, 0x70, 0x00, 0x19, 0xfa]));
  }

  // Partial paper cut: GS V 66 0
  if (payload.cutPaper !== false) {
    chunks.push(Buffer.from([0x1d, 0x56, 0x42, 0x00]));
  }

  return Buffer.concat(chunks);
}

export function sendRawTcpToPrinter(host: string, port: number, data: Buffer, timeoutMs = 4500): Promise<number> {
  return new Promise((resolve, reject) => {
    const cleanHost = host.trim();
    const cleanPort = Number(port) || 9100;
    if (!cleanHost) {
      reject(new Error('يرجى إدخال عنوان IP الخاص بالطابعة.'));
      return;
    }

    const start = Date.now();
    const socket = new net.Socket();
    let settled = false;

    const finishError = (msg: string) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      reject(new Error(msg));
    };

    socket.setTimeout(timeoutMs);

    socket.on('timeout', () => {
      finishError(`انتهت مهلة الاتصال بالطابعة (${cleanHost}:${cleanPort}). تأكد من توصيل الطابعة بالـ Wi-Fi.`);
    });

    socket.on('error', (err) => {
      finishError(`تعذر الاتصال بالطابعة (${cleanHost}:${cleanPort}): ${err.message}`);
    });

    socket.connect(cleanPort, cleanHost, () => {
      socket.write(data, (writeErr) => {
        if (writeErr) {
          finishError(`فشل إرسال البيانات للطابعة: ${writeErr.message}`);
          return;
        }
        socket.end(() => {
          if (settled) return;
          settled = true;
          resolve(Date.now() - start);
        });
      });
    });
  });
}

export async function testWifiPrinter(
  host: string,
  port = 9100,
  paperWidth: '80mm' | '58mm' = '80mm',
  printTestSlip = true
): Promise<WifiTestResult> {
  const data = printTestSlip
    ? buildEscPosBuffer({
        host,
        port,
        paperWidth,
        storeTitle: 'MAMO HARDWARE',
        subtitle: 'Printer Connection Test OK',
        headerLines: [
          `IP: ${host}:${port}`,
          `Paper: ${paperWidth}`,
          `Time: ${new Date().toISOString().slice(0, 19).replace('T', ' ')}`,
        ],
        bodyLines: ['Wi-Fi / LAN ESC/POS Test Passed'],
        footerLines: ['Ahmad Nawar Al Mamo'],
        cutPaper: true,
      })
    : Buffer.from([0x1b, 0x40]);

  const latencyMs = await sendRawTcpToPrinter(host, port, data);
  return {
    ok: true,
    latencyMs,
    message: printTestSlip
      ? `تم الاتصال بالطابعة (${host}:${port}) وإرسال ورقة الاختبار بنجاح (${latencyMs}ms).`
      : `تم التحقق من جاهزية الطابعة (${host}:${port}) بنجاح (${latencyMs}ms).`,
  };
}

export async function printWifiEscPosReceipt(payload: EscPosReceiptPayload): Promise<WifiTestResult> {
  const buf = buildEscPosBuffer(payload);
  const latencyMs = await sendRawTcpToPrinter(payload.host, payload.port || 9100, buf);
  return {
    ok: true,
    latencyMs,
    message: `تم إرسال الفاتورة إلى طابعة الشبكة (${payload.host}:${payload.port || 9100}) بنجاح.`,
  };
}
