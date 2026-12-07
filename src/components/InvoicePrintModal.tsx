import React, { useEffect, useState } from 'react';
import { Printer, X, Eye, EyeOff, Wifi, Bluetooth } from 'lucide-react';
import type { PrinterProfile, PrintInvoicePayload } from '../types';
import { apiFetch, formatSyp, getPaymentMethodLabel } from '../lib/api';
import { fetchPrinterHubState, printEscPosViaBluetooth } from '../lib/printers';
import { MamoLogo } from './MamoLogo';

interface InvoicePrintModalProps {
  payload: PrintInvoicePayload;
  isAdmin?: boolean;
  storeLogoPath?: string;
  managerName?: string;
  onOpenPrinters?: () => void;
  onClose: () => void;
}

export const InvoicePrintModal: React.FC<InvoicePrintModalProps> = ({
  payload,
  isAdmin = true,
  storeLogoPath,
  managerName = 'أحمد نوار المامو',
  onOpenPrinters,
  onClose,
}) => {
  const [paper, setPaper] = useState<'a4' | '80mm' | '58mm'>('a4');
  const [copyType, setCopyType] = useState<'نسخة العميل' | 'نسخة المتجر'>('نسخة العميل');
  const [showPrices, setShowPrices] = useState(true);
  const [showDiscounts, setShowDiscounts] = useState(true);
  const [showNotes, setShowNotes] = useState(true);
  const [fontSize, setFontSize] = useState(12);
  const [defaultPrinter, setDefaultPrinter] = useState<PrinterProfile | null>(null);
  const [printStatus, setPrintStatus] = useState('');

  useEffect(() => {
    fetchPrinterHubState()
      .then((res) => {
        const found = res.profiles.find((p) => p.id === res.defaultPrinterId) || res.profiles[0] || null;
        if (found) {
          setDefaultPrinter(found);
          setPaper(found.paperSize);
        }
      })
      .catch(() => {});
  }, []);

  const isSales = payload.kind === 'sales';
  const title = isSales ? 'فاتورة مبيعات' : 'فاتورة مشتريات';

  const paperWidthClass =
    paper === 'a4' ? 'max-w-[210mm] w-full p-8' : paper === '80mm' ? 'w-[80mm] p-3' : 'w-[58mm] p-2';

  return (
    <div className="fixed inset-0 z-50 bg-black/50 flex flex-col overflow-y-auto">
      {/* Print Toolbar (hidden during actual printing) */}
      <div className="no-print sticky top-0 z-20 bg-white dark:bg-[#171E29] border-b border-[#E7EAF0] dark:border-slate-800 px-6 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="font-extrabold text-sm">معاينة الطباعة — {payload.invoice.invoice_number}</span>
          <div className="flex items-center gap-1 p-1 bg-[#F7F8FA] dark:bg-slate-800 rounded-xl">
            {[
              { k: 'a4', l: 'ورق A4' },
              { k: '80mm', l: 'حرارية 80mm' },
              { k: '58mm', l: 'حرارية 58mm' },
            ].map((m) => (
              <button
                key={m.k}
                onClick={() => setPaper(m.k as typeof paper)}
                className={`px-3 py-1 rounded-lg font-bold ${
                  paper === m.k ? 'bg-[#2563EB] text-white' : 'text-[#7B8494]'
                }`}
              >
                {m.l}
              </button>
            ))}
          </div>

          <select
            value={copyType}
            onChange={(e) => setCopyType(e.target.value as typeof copyType)}
            className="px-3 py-1.5 rounded-xl border border-[#E7EAF0] bg-[#F7F8FA] dark:bg-slate-800 font-bold"
          >
            <option value="نسخة العميل">نسخة العميل</option>
            <option value="نسخة المتجر">نسخة المتجر</option>
          </select>

          <button
            onClick={() => setShowPrices((v) => !v)}
            className="px-3 py-1.5 rounded-xl border border-[#E7EAF0] font-bold flex items-center gap-1"
          >
            {showPrices ? <Eye className="w-3.5 h-3.5 text-[#2563EB]" /> : <EyeOff className="w-3.5 h-3.5" />}
            <span>الأسعار</span>
          </button>

          <button
            onClick={() => setShowDiscounts((v) => !v)}
            className="px-3 py-1.5 rounded-xl border border-[#E7EAF0] font-bold"
          >
            {showDiscounts ? 'إخفاء الخصم' : 'إظهار الخصم'}
          </button>

          <button
            onClick={() => setShowNotes((v) => !v)}
            className="px-3 py-1.5 rounded-xl border border-[#E7EAF0] font-bold"
          >
            {showNotes ? 'إخفاء الملاحظات' : 'إظهار الملاحظات'}
          </button>

          <label className="flex items-center gap-1 font-bold">
            <span>الخط:</span>
            <input
              type="number"
              min={9}
              max={16}
              value={fontSize}
              onChange={(e) => setFontSize(Number(e.target.value) || 12)}
              className="w-12 px-1.5 py-1 rounded-lg border text-center tabular-nums"
            />
          </label>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {defaultPrinter?.connectionType === 'wifi_ip' && (
            <button
              type="button"
              onClick={async () => {
                setPrintStatus('');
                try {
                  const res = await apiFetch<{ message: string }>('/api/printers/print-escpos', {
                    method: 'POST',
                    body: JSON.stringify({
                      host: defaultPrinter.host,
                      port: defaultPrinter.port || 9100,
                      paperWidth: paper === '58mm' ? '58mm' : '80mm',
                      storeTitle: 'MAMO HARDWARE',
                      subtitle: title,
                      headerLines: [
                        `Invoice: ${payload.invoice.invoice_number}`,
                        `Date: ${payload.invoice.invoice_date} ${payload.invoice.invoice_time}`,
                        `Party: ${payload.invoice.party_name}`,
                      ],
                      bodyLines: payload.items.map(
                        (it) => `${it.product_name} x${it.qty} = ${formatSyp(it.line_total_syp_minor)}`
                      ),
                      footerLines: [
                        `Total: ${formatSyp(payload.invoice.total_syp_minor)}`,
                        `Paid: ${formatSyp(payload.invoice.paid_syp_minor)}`,
                        `Remaining: ${formatSyp(payload.invoice.remaining_syp_minor)}`,
                      ],
                      openCashDrawer: defaultPrinter.openCashDrawer,
                      cutPaper: defaultPrinter.cutPaper,
                    }),
                  });
                  setPrintStatus(res.message);
                } catch (err) {
                  setPrintStatus(err instanceof Error ? err.message : 'فشلت طباعة Wi-Fi.');
                }
              }}
              className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1.5"
            >
              <Wifi className="w-4 h-4" />
              <span>طباعة Wi-Fi ({defaultPrinter.name})</span>
            </button>
          )}
          {defaultPrinter?.connectionType === 'bluetooth' && (
            <button
              type="button"
              onClick={async () => {
                setPrintStatus('');
                const sent = await printEscPosViaBluetooth(
                  [
                    'MAMO HARDWARE',
                    `${title} - ${payload.invoice.invoice_number}`,
                    `Date: ${payload.invoice.invoice_date}`,
                    ...payload.items.map((it) => `${it.product_name} x${it.qty} = ${formatSyp(it.line_total_syp_minor)}`),
                    `Total: ${formatSyp(payload.invoice.total_syp_minor)}`,
                  ],
                  defaultPrinter.cutPaper,
                  defaultPrinter.openCashDrawer
                );
                if (sent) {
                  setPrintStatus(`تم إرسال الفاتورة إلى طابعة البلوتوث (${defaultPrinter.name}).`);
                } else {
                  window.print();
                }
              }}
              className="px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold flex items-center gap-1.5"
            >
              <Bluetooth className="w-4 h-4" />
              <span>طباعة Bluetooth</span>
            </button>
          )}
          {onOpenPrinters && (
            <button
              type="button"
              onClick={onOpenPrinters}
              className="px-3 py-2 rounded-xl border border-[#E7EAF0] dark:border-slate-700 text-xs font-bold hover:bg-[#EAF2FF]"
            >
              إعداد الطابعات
            </button>
          )}
          <button
            onClick={() => window.print()}
            className="px-4 py-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-bold flex items-center gap-1.5"
          >
            <Printer className="w-4 h-4" />
            <span>طباعة / حفظ PDF</span>
          </button>
          <button
            onClick={onClose}
            className="p-2 rounded-xl border border-[#E7EAF0] hover:bg-slate-100"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {printStatus && (
        <div className="no-print mx-auto mt-3 px-4 py-2 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-bold">
          {printStatus}
        </div>
      )}

      {/* Printable Sheet (Pure white paper, royal blue headings, silver dividers — matches Screenshot 3) */}
      <div className="flex-1 py-6 px-4 flex justify-center">
        <div
          style={{ fontSize: `${fontSize}px` }}
          className={`${paperWidthClass} bg-white text-[#1E293B] shadow-2xl border border-[#E2E8F0] print:shadow-none print:border-0 mx-auto`}
        >
          {/* Header */}
          <div className={`flex ${paper === 'a4' ? 'justify-between items-start' : 'flex-col items-center text-center gap-2'} border-b-2 border-[#CBD5E1] pb-4`}>
            <div className={`flex items-center gap-3 ${paper !== 'a4' ? 'flex-col' : ''}`}>
              <MamoLogo customLogoPath={storeLogoPath} size={paper === 'a4' ? 'md' : 'sm'} />
              <div>
                <div className="font-black text-[#2563EB] tracking-wide text-lg">MAMO HARDWARE</div>
                <div className="font-bold text-sm text-[#202938]">متجر خردوات المامو</div>
                <div className="text-[11px] text-[#64748B]">إدارة {managerName}</div>
              </div>
            </div>
            {paper === 'a4' && (
              <div className="text-left text-[11px] text-[#64748B]">
                <div>مواد بناء · أدوات كهربائية</div>
                <div>أدوات يدوية · مستلزمات عامة</div>
                <div className="font-bold text-[#2563EB] mt-1">{copyType}</div>
              </div>
            )}
          </div>

          {/* Invoice Title & Meta */}
          <div className="my-4 text-center">
            <h2 className="text-lg font-black text-[#2563EB]">{title}</h2>
            {paper !== 'a4' && <div className="text-[10px] font-bold text-[#64748B]">{copyType}</div>}
          </div>

          <div className={`grid ${paper === 'a4' ? 'grid-cols-2' : 'grid-cols-1'} gap-2 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg p-3 mb-4 text-[11px]`}>
            <div>
              <div><span className="text-[#64748B]">رقم الفاتورة:</span> <strong className="tabular-nums">{payload.invoice.invoice_number}</strong></div>
              {payload.invoice.supplier_invoice_no && (
                <div><span className="text-[#64748B]">فاتورة المورد:</span> <strong>{payload.invoice.supplier_invoice_no}</strong></div>
              )}
              <div><span className="text-[#64748B]">{isSales ? 'العميل:' : 'المورد:'}</span> <strong>{payload.invoice.party_name}</strong></div>
              {payload.invoice.party_phone && (
                <div><span className="text-[#64748B]">الهاتف:</span> <span className="tabular-nums">{payload.invoice.party_phone}</span></div>
              )}
            </div>
            <div className={paper === 'a4' ? 'text-left' : ''}>
              <div><span className="text-[#64748B]">التاريخ والوقت:</span> <strong className="tabular-nums">{payload.invoice.invoice_date} {payload.invoice.invoice_time}</strong></div>
              <div><span className="text-[#64748B]">الموظف:</span> <strong>{payload.invoice.user_name}</strong></div>
              {isAdmin && typeof payload.invoice.exchange_rate_used === 'number' && (
                <div><span className="text-[#64748B]">سعر الصرف المعتمد:</span> <span className="tabular-nums">{payload.invoice.exchange_rate_used.toLocaleString('en-US')} ل.س</span></div>
              )}
            </div>
          </div>

          {/* Line Items Table (thead repeats on multi-page A4 print; tr avoids page-break) */}
          <table className="w-full border border-[#E2E8F0] mb-4">
            <thead className="bg-[#2563EB] text-white">
              <tr>
                <th className="p-2 text-center">م</th>
                <th className="p-2 text-right">الصنف</th>
                <th className="p-2 text-center">الكمية</th>
                {showPrices && <th className="p-2 text-center">السعر</th>}
                {showPrices && showDiscounts && paper === 'a4' && <th className="p-2 text-center">الخصم</th>}
                {showPrices && <th className="p-2 text-center">الإجمالي</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0]">
              {payload.items.map((it, idx) => (
                <tr key={it.id} className="print-no-break">
                  <td className="p-2 text-center tabular-nums">{idx + 1}</td>
                  <td className="p-2">
                    <div className="font-bold">{it.product_name}</div>
                    {paper === 'a4' && <div className="text-[10px] text-[#64748B]">{it.product_code}</div>}
                  </td>
                  <td className="p-2 text-center tabular-nums font-semibold">
                    {it.qty} {paper === 'a4' ? it.unit : ''}
                  </td>
                  {showPrices && (
                    <td className="p-2 text-center tabular-nums">{formatSyp(it.unit_syp_minor)}</td>
                  )}
                  {showPrices && showDiscounts && paper === 'a4' && (
                    <td className="p-2 text-center tabular-nums">{formatSyp(it.discount_syp_minor)}</td>
                  )}
                  {showPrices && (
                    <td className="p-2 text-center font-bold tabular-nums">{formatSyp(it.line_total_syp_minor)}</td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>

          {/* Summary & Payment */}
          {showPrices && (
            <div className={`grid ${paper === 'a4' ? 'grid-cols-2' : 'grid-cols-1'} gap-4 print-no-break`}>
              <div className="border border-[#E2E8F0] rounded-lg p-3 space-y-1.5 text-[11px]">
                <div><span className="text-[#64748B]">طريقة الدفع:</span> <strong>{getPaymentMethodLabel(payload.invoice.payment_method)}</strong></div>
                {showNotes && payload.invoice.notes && (
                  <div><span className="text-[#64748B]">ملاحظات:</span> <span>{payload.invoice.notes}</span></div>
                )}
              </div>

              <div className="border border-[#E2E8F0] rounded-lg p-3 space-y-1.5">
                <div className="flex justify-between">
                  <span className="text-[#64748B]">المجموع الفرعي</span>
                  <span className="tabular-nums font-semibold">{formatSyp(payload.invoice.subtotal_syp_minor)}</span>
                </div>
                {showDiscounts && payload.invoice.discount_syp_minor > 0 && (
                  <div className="flex justify-between">
                    <span className="text-[#64748B]">الخصم</span>
                    <span className="tabular-nums text-red-600">- {formatSyp(payload.invoice.discount_syp_minor)}</span>
                  </div>
                )}
                <div className="flex justify-between bg-[#EAF2FF] px-2 py-1 rounded font-black text-[#2563EB]">
                  <span>الإجمالي الكلي</span>
                  <span className="tabular-nums">{formatSyp(payload.invoice.total_syp_minor)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[#64748B]">المبلغ المدفوع</span>
                  <span className="tabular-nums font-bold text-emerald-700">{formatSyp(payload.invoice.paid_syp_minor)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[#64748B]">المتبقي</span>
                  <span className="tabular-nums font-bold text-red-600">{formatSyp(payload.invoice.remaining_syp_minor)}</span>
                </div>
              </div>
            </div>
          )}

          {/* Signatures & Footer */}
          {paper === 'a4' && (
            <div className="grid grid-cols-3 gap-6 mt-10 pt-4 border-t border-[#E2E8F0] text-center text-[11px] print-no-break">
              <div>
                <div className="font-bold mb-6">توقيع المستلم</div>
                <div className="border-b border-dashed border-slate-400 mx-4" />
              </div>
              <div>
                <div className="font-bold mb-6">ختم المتجر</div>
                <div className="text-[10px] text-slate-400">MAMO HARDWARE</div>
              </div>
              <div>
                <div className="font-bold mb-6">{isSales ? 'توقيع البائع' : 'توقيع المورد'}</div>
                <div className="border-b border-dashed border-slate-400 mx-4" />
              </div>
            </div>
          )}

          <div className="mt-6 pt-3 border-t border-[#CBD5E1] text-center text-[11px] text-[#2563EB] font-bold">
            — شكراً لتعاملكم مع متجر خردوات المامو (MAMO HARDWARE) —
          </div>
        </div>
      </div>
    </div>
  );
};
