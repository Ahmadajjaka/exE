import React, { useEffect, useState } from 'react';
import { Printer, X, UserCheck, Building2 } from 'lucide-react';
import type { WithdrawalVoucherPayload } from '../types';
import { formatSyp, getPaymentMethodLabel } from '../lib/api';
import { fetchPrinterHubState } from '../lib/printers';
import { MamoLogo } from './MamoLogo';

interface WithdrawalPrintModalProps {
  voucher: WithdrawalVoucherPayload;
  storeLogoPath?: string;
  managerName?: string;
  onClose: () => void;
}

export const WithdrawalPrintModal: React.FC<WithdrawalPrintModalProps> = ({
  voucher,
  storeLogoPath,
  managerName = 'أحمد نوار المامو',
  onClose,
}) => {
  const [paper, setPaper] = useState<'a4' | '80mm'>('a4');
  useEffect(() => {
    fetchPrinterHubState()
      .then((res) => {
        const found = res.profiles.find((p) => p.id === res.defaultPrinterId) || res.profiles[0];
        if (found) setPaper(found.paperSize === 'a4' ? 'a4' : '80mm');
      })
      .catch(() => {});
  }, []);
  const isEmployee = voucher.withdrawal_type === 'employee';
  const drawerName = isEmployee ? (voucher.employee_name || 'موظف') : (voucher.owner_name || managerName);

  const paperWidthClass = paper === 'a4' ? 'max-w-[210mm] w-full p-8' : 'w-[80mm] p-3';

  return (
    <div className="fixed inset-0 z-50 bg-black/50 flex flex-col overflow-y-auto">
      {/* Toolbar */}
      <div className="no-print sticky top-0 z-20 bg-white dark:bg-[#171E29] border-b border-[#E7EAF0] dark:border-slate-800 px-6 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <span className="font-extrabold text-sm">معاينة فاتورة السحب — {voucher.voucher_number}</span>
          <div className="flex items-center gap-1 p-1 bg-[#F7F8FA] dark:bg-slate-800 rounded-xl text-xs">
            <button
              onClick={() => setPaper('a4')}
              className={`px-3 py-1 rounded-lg font-bold ${paper === 'a4' ? 'bg-[#2563EB] text-white' : 'text-[#7B8494]'}`}
            >
              ورق A4
            </button>
            <button
              onClick={() => setPaper('80mm')}
              className={`px-3 py-1 rounded-lg font-bold ${paper === '80mm' ? 'bg-[#2563EB] text-white' : 'text-[#7B8494]'}`}
            >
              حرارية 80mm
            </button>
          </div>
        </div>

        <div className="flex items-center gap-2">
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

      {/* Printable Voucher */}
      <div className="flex-1 py-6 px-4 flex justify-center">
        <div className={`${paperWidthClass} bg-white text-[#1E293B] shadow-2xl border border-[#E2E8F0] print:shadow-none print:border-0 mx-auto text-xs`}>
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
                <div className="font-bold text-[#2563EB]">سند / فاتورة سحب نقدي</div>
                <div className="tabular-nums font-bold mt-1">{voucher.voucher_number}</div>
              </div>
            )}
          </div>

          <div className="my-4 text-center">
            <h2 className="text-base font-black text-[#2563EB]">
              {isEmployee ? 'فاتورة سلفة / سحب موظف' : 'فاتورة سحب صاحب المتجر'}
            </h2>
            {paper !== 'a4' && <div className="text-[11px] font-bold text-[#64748B] tabular-nums">{voucher.voucher_number}</div>}
          </div>

          {/* Info Grid */}
          <div className="bg-[#F8FAFC] border border-[#E2E8F0] rounded-xl p-4 space-y-2.5 mb-4">
            <div className="flex items-center justify-between border-b border-[#E2E8F0] pb-2">
              <span className="text-[#64748B]">رقم سند السحب:</span>
              <strong className="tabular-nums text-[#2563EB]">{voucher.voucher_number}</strong>
            </div>
            <div className="flex items-center justify-between border-b border-[#E2E8F0] pb-2">
              <span className="text-[#64748B]">التاريخ:</span>
              <strong className="tabular-nums">{voucher.withdrawal_date}</strong>
            </div>
            <div className="flex items-center justify-between border-b border-[#E2E8F0] pb-2">
              <span className="text-[#64748B]">نوع السحب:</span>
              <strong className="flex items-center gap-1">
                {isEmployee ? <UserCheck className="w-3.5 h-3.5 text-amber-600" /> : <Building2 className="w-3.5 h-3.5 text-[#2563EB]" />}
                <span>{isEmployee ? 'سحب / سلفة موظف' : 'سحب صاحب المتجر'}</span>
              </strong>
            </div>
            <div className="flex items-center justify-between border-b border-[#E2E8F0] pb-2">
              <span className="text-[#64748B]">{isEmployee ? 'اسم الموظف الساحب:' : 'اسم المستفيد (المالك):'}</span>
              <strong className="text-sm">{drawerName}</strong>
            </div>
            <div className="flex items-center justify-between border-b border-[#E2E8F0] pb-2">
              <span className="text-[#64748B]">طريقة الدفع:</span>
              <strong>{getPaymentMethodLabel(voucher.payment_method)}</strong>
            </div>
            <div className="flex items-center justify-between border-b border-[#E2E8F0] pb-2">
              <span className="text-[#64748B]">السبب / البيان:</span>
              <strong>{voucher.reason}</strong>
            </div>
            {voucher.notes && (
              <div className="flex items-center justify-between border-b border-[#E2E8F0] pb-2">
                <span className="text-[#64748B]">ملاحظات:</span>
                <span>{voucher.notes}</span>
              </div>
            )}
            {voucher.approved_by && (
              <div className="flex items-center justify-between">
                <span className="text-[#64748B]">اعتماد المحاسب / المدير:</span>
                <strong>{voucher.approved_by}</strong>
              </div>
            )}
          </div>

          {/* Highlighted Amount Box */}
          <div className="bg-[#EAF2FF] border border-[#BFDBFE] rounded-xl p-4 flex items-center justify-between mb-6">
            <div>
              <div className="text-[11px] font-bold text-[#2563EB]">المبلغ المسحوب</div>
              {voucher.currency === 'USD' && (
                <div className="text-[11px] text-[#64748B] tabular-nums">
                  الأصل بالدولار: {(voucher.amount_orig_minor / 100).toLocaleString('en-US', { maximumFractionDigits: 2 })} $
                </div>
              )}
            </div>
            <div className="text-xl font-black text-[#2563EB] tabular-nums">{formatSyp(voucher.amount_syp_minor)}</div>
          </div>

          {/* Signatures */}
          <div className={`grid ${paper === 'a4' ? 'grid-cols-3' : 'grid-cols-2'} gap-4 mt-8 pt-4 border-t border-[#E2E8F0] text-center text-[11px]`}>
            <div>
              <div className="font-bold mb-6">توقيع المستلم ({drawerName})</div>
              <div className="border-b border-dashed border-slate-400 mx-3" />
            </div>
            {paper === 'a4' && (
              <div>
                <div className="font-bold mb-6">ختم المتجر</div>
                <div className="text-[10px] text-slate-400">MAMO HARDWARE</div>
              </div>
            )}
            <div>
              <div className="font-bold mb-6">توقيع المدير ({managerName})</div>
              <div className="border-b border-dashed border-slate-400 mx-3" />
            </div>
          </div>

          <div className="mt-6 pt-3 border-t border-[#CBD5E1] text-center text-[11px] text-[#2563EB] font-bold">
            — سند سحب صادر عن متجر خردوات المامو (MAMO HARDWARE) —
          </div>
        </div>
      </div>
    </div>
  );
};
