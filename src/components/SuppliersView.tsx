import React, { useEffect, useState } from 'react';
import {
  Plus,
  Search,
  AlertTriangle,
  FileText,
  ArrowRight,
  Printer,
  Download,
  Edit3,
  Trash2,
} from 'lucide-react';
import * as XLSX from 'xlsx';
import type { Supplier } from '../types';
import { apiFetch, formatSyp } from '../lib/api';

interface SuppliersResponse {
  items: Supplier[];
  summary: {
    totalPurchases: number;
    totalPaid: number;
    totalRemaining: number;
    overdueCount: number;
    overdueTotal: number;
  };
}

interface StatementResponse {
  supplier: Supplier;
  summary: {
    totalPurchasesSypMinor: number;
    totalPaidSypMinor: number;
    totalReturnedSypMinor: number;
    balanceSypMinor: number;
  };
  ledger: Array<{
    date: string;
    type: 'purchase' | 'payment' | 'void';
    typeLabel: string;
    description: string;
    debitSypMinor: number;
    creditSypMinor: number;
    balanceSypMinor: number;
    notes: string;
  }>;
}

export const SuppliersView: React.FC = () => {
  const [data, setData] = useState<SuppliersResponse | null>(null);
  const [search, setSearch] = useState('');
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Supplier | null>(null);
  const [form, setForm] = useState({ name: '', phone: '', address: '', notes: '' });

  // Statement sub-view
  const [statementSupplierId, setStatementSupplierId] = useState<number | null>(null);
  const [statement, setStatement] = useState<StatementResponse | null>(null);
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');

  // Inline payment on statement
  const [payAmount, setPayAmount] = useState('');
  const [payMethod, setPayMethod] = useState<'cash' | 'bank'>('cash');
  const [payDate, setPayDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [payNotes, setPayNotes] = useState('');
  const [payError, setPayError] = useState('');

  const loadSuppliers = async () => {
    const p = new URLSearchParams();
    if (search.trim()) p.set('search', search.trim());
    const res = await apiFetch<SuppliersResponse>(`/api/suppliers?${p.toString()}`);
    setData(res);
  };

  useEffect(() => {
    const t = setTimeout(loadSuppliers, 200);
    return () => clearTimeout(t);
  }, [search]);

  const loadStatement = async (supId: number) => {
    const p = new URLSearchParams();
    if (startDate) p.set('startDate', startDate);
    if (endDate) p.set('endDate', endDate);
    const res = await apiFetch<StatementResponse>(`/api/suppliers/${supId}/statement?${p.toString()}`);
    setStatement(res);
    setStatementSupplierId(supId);
  };

  const handleSaveSupplier = async (e: React.FormEvent) => {
    e.preventDefault();
    if (editing) {
      await apiFetch(`/api/suppliers/${editing.id}`, { method: 'PUT', body: JSON.stringify(form) });
    } else {
      await apiFetch('/api/suppliers', { method: 'POST', body: JSON.stringify(form) });
    }
    setModalOpen(false);
    loadSuppliers();
  };

  const handleAddPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!statementSupplierId) return;
    setPayError('');
    try {
      await apiFetch('/api/payments', {
        method: 'POST',
        body: JSON.stringify({
          partyType: 'supplier',
          partyId: statementSupplierId,
          amount: Number(payAmount),
          currency: 'SYP',
          paymentDate: payDate,
          paymentMethod: payMethod,
          notes: payNotes,
        }),
      });
      setPayAmount('');
      setPayNotes('');
      await loadStatement(statementSupplierId);
      await loadSuppliers();
    } catch (err) {
      setPayError(err instanceof Error ? err.message : 'فشل تسجيل الدفعة.');
    }
  };

  const handleExportStatementExcel = () => {
    if (!statement) return;
    const rows = statement.ledger.map((l) => ({
      التاريخ: l.date,
      النوع: l.typeLabel,
      البيان: l.description,
      'المدين (ل.س)': Math.round(l.debitSypMinor / 100),
      'الدائن (ل.س)': Math.round(l.creditSypMinor / 100),
      'الرصيد (ل.س)': Math.round(l.balanceSypMinor / 100),
      ملاحظات: l.notes,
    }));
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'كشف_حساب_مورد');
    XLSX.writeFile(wb, `supplier-statement-${statement.supplier.name}.xlsx`);
  };

  if (statementSupplierId && statement) {
    return (
      <div className="space-y-5">
        <div className="no-print flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <button
              onClick={() => {
                setStatementSupplierId(null);
                setStatement(null);
              }}
              className="p-2 rounded-xl bg-white dark:bg-[#171E29] border border-[#E7EAF0] hover:bg-[#EAF2FF]"
            >
              <ArrowRight className="w-4 h-4" />
            </button>
            <div>
              <h1 className="text-xl font-extrabold">كشف حساب المورد: {statement.supplier.name}</h1>
              <p className="text-xs text-[#7B8494]">
                {statement.supplier.phone || 'بدون هاتف'} · {statement.supplier.address || 'بدون عنوان'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={handleExportStatementExcel}
              className="px-3.5 py-2 rounded-xl bg-white dark:bg-[#0D1326] border border-[#E7EAF0] dark:border-[#1E294B] text-xs font-bold flex items-center gap-1.5"
            >
              <Download className="w-3.5 h-3.5 text-[#2563EB]" />
              <span>تصدير Excel</span>
            </button>
            <button
              onClick={() => window.print()}
              className="px-3.5 py-2 rounded-xl bg-[#2563EB] text-white text-xs font-bold flex items-center gap-1.5"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>طباعة / PDF</span>
            </button>
          </div>
        </div>

        {/* Filter Bar */}
        <div className="no-print bg-white dark:bg-[#171E29] border border-[#E7EAF0] dark:border-slate-800 rounded-2xl p-4 flex flex-wrap items-end gap-3 text-xs">
          <div>
            <label className="block font-bold mb-1">اختر المورد</label>
            <select
              value={statementSupplierId}
              onChange={(e) => loadStatement(Number(e.target.value))}
              className="px-3 py-2 rounded-xl border border-[#E7EAF0] bg-[#F7F8FA] dark:bg-slate-800 font-bold"
            >
              {data?.items.map((s) => (
                <option key={s.id} value={s.id}>{s.name}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block font-bold mb-1">من تاريخ</label>
            <input
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              className="px-3 py-2 rounded-xl border border-[#E7EAF0] bg-[#F7F8FA] dark:bg-slate-800"
            />
          </div>
          <div>
            <label className="block font-bold mb-1">إلى تاريخ</label>
            <input
              type="date"
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
              className="px-3 py-2 rounded-xl border border-[#E7EAF0] bg-[#F7F8FA] dark:bg-slate-800"
            />
          </div>
          <button
            onClick={() => loadStatement(statementSupplierId)}
            className="px-4 py-2 rounded-xl bg-[#2563EB] text-white font-bold"
          >
            عرض
          </button>
        </div>

        {/* 3 Summary Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="bg-white dark:bg-[#171E29] border border-[#E7EAF0] dark:border-slate-800 rounded-2xl p-4">
            <div className="text-xs text-[#7B8494]">إجمالي المشتريات</div>
            <div className="text-xl font-black mt-1 tabular-nums text-[#2563EB]">
              {formatSyp(statement.summary.totalPurchasesSypMinor)}
            </div>
          </div>
          <div className="bg-white dark:bg-[#171E29] border border-[#E7EAF0] dark:border-slate-800 rounded-2xl p-4">
            <div className="text-xs text-[#7B8494]">المدفوعات</div>
            <div className="text-xl font-black mt-1 tabular-nums text-emerald-600">
              {formatSyp(statement.summary.totalPaidSypMinor)}
            </div>
          </div>
          <div className="bg-white dark:bg-[#171E29] border border-[#E7EAF0] dark:border-slate-800 rounded-2xl p-4">
            <div className="text-xs text-[#7B8494]">الرصيد المتبقي المستحق</div>
            <div className="text-xl font-black mt-1 tabular-nums text-red-600">
              {formatSyp(statement.summary.balanceSypMinor)}
            </div>
          </div>
        </div>

        {/* Account Movement Table */}
        <div className="bg-white dark:bg-[#171E29] border border-[#E7EAF0] dark:border-slate-800 rounded-2xl overflow-hidden">
          <div className="p-4 border-b border-[#E7EAF0] font-bold text-sm">حركة الحساب</div>
          <table className="w-full text-xs">
            <thead className="bg-[#F7F8FA] dark:bg-slate-800 text-[#7B8494] border-b border-[#E7EAF0]">
              <tr>
                <th className="p-3 text-right">التاريخ</th>
                <th className="p-3 text-center">النوع</th>
                <th className="p-3 text-right">البيان</th>
                <th className="p-3 text-center">المدين</th>
                <th className="p-3 text-center">الدائن</th>
                <th className="p-3 text-center">الرصيد</th>
                <th className="p-3 text-right">ملاحظات</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E7EAF0]">
              {statement.ledger.length === 0 ? (
                <tr>
                  <td colSpan={7} className="p-8 text-center text-[#7B8494]">لا توجد حركات مسجلة لهذا المورد.</td>
                </tr>
              ) : (
                statement.ledger.map((row, i) => (
                  <tr key={i} className="hover:bg-[#F7F8FA] dark:hover:bg-[#141D36]">
                    <td className="p-3 tabular-nums">{row.date}</td>
                    <td className="p-3 text-center font-bold">
                      <span
                        className={
                          row.type === 'purchase'
                            ? 'text-[#2563EB]'
                            : row.type === 'payment'
                            ? 'text-emerald-600'
                            : 'text-red-600'
                        }
                      >
                        {row.typeLabel}
                      </span>
                    </td>
                    <td className="p-3 font-semibold">{row.description}</td>
                    <td className="p-3 text-center tabular-nums">{row.debitSypMinor ? formatSyp(row.debitSypMinor) : '-'}</td>
                    <td className="p-3 text-center tabular-nums text-emerald-600">
                      {row.creditSypMinor ? formatSyp(row.creditSypMinor) : '-'}
                    </td>
                    <td className="p-3 text-center font-bold tabular-nums">{formatSyp(row.balanceSypMinor)}</td>
                    <td className="p-3 text-[#7B8494]">{row.notes}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Inline Add Payment Card */}
        <form
          onSubmit={handleAddPayment}
          className="no-print bg-white dark:bg-[#171E29] border border-[#E7EAF0] dark:border-slate-800 rounded-2xl p-5 space-y-3"
        >
          <h3 className="text-sm font-bold">إضافة دفعة جديدة للمورد</h3>
          {payError && <div className="p-2.5 rounded-lg bg-red-50 text-red-700 text-xs">{payError}</div>}
          <div className="grid grid-cols-1 sm:grid-cols-5 gap-3 text-xs">
            <div>
              <label className="block font-bold mb-1">المبلغ (ل.س)</label>
              <input
                type="number"
                required
                min={1}
                value={payAmount}
                onChange={(e) => setPayAmount(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-[#E7EAF0] bg-[#F7F8FA] dark:bg-slate-800 font-bold tabular-nums"
              />
            </div>
            <div>
              <label className="block font-bold mb-1">طريقة الدفع</label>
              <select
                value={payMethod}
                onChange={(e) => setPayMethod(e.target.value as 'cash' | 'bank')}
                className="w-full px-3 py-2 rounded-xl border border-[#E7EAF0] bg-[#F7F8FA] dark:bg-slate-800"
              >
                <option value="cash">نقدي من الصندوق</option>
                <option value="bank">تحويل بنكي</option>
              </select>
            </div>
            <div>
              <label className="block font-bold mb-1">التاريخ</label>
              <input
                type="date"
                value={payDate}
                onChange={(e) => setPayDate(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-[#E7EAF0] bg-[#F7F8FA] dark:bg-slate-800"
              />
            </div>
            <div>
              <label className="block font-bold mb-1">ملاحظات</label>
              <input
                value={payNotes}
                onChange={(e) => setPayNotes(e.target.value)}
                placeholder="اختياري"
                className="w-full px-3 py-2 rounded-xl border border-[#E7EAF0] bg-[#F7F8FA] dark:bg-slate-800"
              />
            </div>
            <div className="flex items-end">
              <button type="submit" className="w-full py-2 px-4 rounded-xl bg-[#2563EB] text-white font-bold">
                حفظ الدفع
              </button>
            </div>
          </div>
        </form>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-extrabold">الموردون</h1>
          <p className="text-xs text-[#7B8494]">إدارة حسابات الموردين، المشتريات، الدفعات، وكشف الحساب التفصيلي</p>
        </div>
        <button
          onClick={() => {
            setEditing(null);
            setForm({ name: '', phone: '', address: '', notes: '' });
            setModalOpen(true);
          }}
          className="px-4 py-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-bold flex items-center gap-1.5"
        >
          <Plus className="w-4 h-4" />
          <span>إضافة مورد</span>
        </button>
      </div>

      {/* 3 Top KPI Cards (Matches Attached Screenshot 1) */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white dark:bg-[#171E29] border border-[#E7EAF0] dark:border-slate-800 rounded-2xl p-5">
          <div className="text-xs font-semibold text-[#7B8494]">إجمالي المشتريات</div>
          <div className="text-2xl font-black mt-2 tabular-nums">
            {formatSyp(data?.summary.totalPurchases)}
          </div>
        </div>
        <div className="bg-white dark:bg-[#171E29] border border-[#E7EAF0] dark:border-slate-800 rounded-2xl p-5">
          <div className="text-xs font-semibold text-[#7B8494]">إجمالي المدفوعات</div>
          <div className="text-2xl font-black text-emerald-600 mt-2 tabular-nums">
            {formatSyp(data?.summary.totalPaid)}
          </div>
        </div>
        <div className="bg-white dark:bg-[#171E29] border border-[#E7EAF0] dark:border-slate-800 rounded-2xl p-5">
          <div className="text-xs font-semibold text-[#7B8494]">المتبقي لدى الموردين</div>
          <div className="text-2xl font-black text-red-600 mt-2 tabular-nums">
            {formatSyp(data?.summary.totalRemaining)}
          </div>
        </div>
      </div>

      {/* Overdue Alert Banner */}
      {data && data.summary.overdueCount > 0 && (
        <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs font-bold flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>
            يوجد {data.summary.overdueCount} موردين لديهم مستحقات متأخرة · إجمالي المتأخرات:{' '}
            {formatSyp(data.summary.overdueTotal)}
          </span>
        </div>
      )}

      {/* Search & Table */}
      <div className="bg-white dark:bg-[#171E29] border border-[#E7EAF0] dark:border-slate-800 rounded-2xl overflow-hidden">
        <div className="p-4 border-b border-[#E7EAF0] dark:border-slate-800">
          <div className="relative max-w-sm">
            <Search className="w-4 h-4 text-[#7B8494] absolute right-3 top-1/2 -translate-y-1/2" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="ابحث عن مورد بالاسم أو الهاتف..."
              className="w-full pr-9 pl-3 py-2 rounded-xl border border-[#E7EAF0] bg-[#F7F8FA] dark:bg-slate-800 text-xs"
            />
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-[#F7F8FA] dark:bg-slate-800 text-[#7B8494] border-b border-[#E7EAF0]">
              <tr>
                <th className="p-3 text-right">م</th>
                <th className="p-3 text-right">اسم المورد</th>
                <th className="p-3 text-center">إجمالي المشتريات</th>
                <th className="p-3 text-center">المدفوعات</th>
                <th className="p-3 text-center">المتبقي</th>
                <th className="p-3 text-center">أيام التأخير</th>
                <th className="p-3 text-center">الحالة</th>
                <th className="p-3 text-left">إجراءات</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E7EAF0]">
              {!data || data.items.length === 0 ? (
                <tr>
                  <td colSpan={8} className="p-10 text-center text-[#7B8494]">لا يوجد موردون مسجلون بعد.</td>
                </tr>
              ) : (
                data.items.map((s, idx) => {
                  const isOverdue = s.delay_days > 0 && s.remaining_syp_minor > 0;
                  return (
                    <tr key={s.id} className="hover:bg-[#F7F8FA] dark:hover:bg-slate-800/50">
                      <td className="p-3 tabular-nums text-[#7B8494]">{idx + 1}</td>
                      <td className="p-3">
                        <div className="font-bold">{s.name}</div>
                        <div className="text-[11px] text-[#7B8494]">{s.phone}</div>
                      </td>
                      <td className="p-3 text-center font-semibold tabular-nums">{formatSyp(s.total_purchases_syp_minor)}</td>
                      <td className="p-3 text-center text-emerald-600 font-semibold tabular-nums">{formatSyp(s.total_paid_syp_minor)}</td>
                      <td className="p-3 text-center text-red-600 font-bold tabular-nums">{formatSyp(s.remaining_syp_minor)}</td>
                      <td className="p-3 text-center tabular-nums">{isOverdue ? `${s.delay_days} يوم` : '0'}</td>
                      <td className="p-3 text-center">
                        <span className={`font-bold ${isOverdue ? 'text-red-600' : 'text-emerald-600'}`}>
                          {isOverdue ? 'متأخر' : 'سليم'}
                        </span>
                      </td>
                      <td className="p-3 text-left flex items-center justify-end gap-1.5">
                        <button
                          onClick={() => loadStatement(s.id)}
                          className="px-3 py-1.5 rounded-lg bg-[#EAF2FF] text-[#2563EB] font-bold flex items-center gap-1"
                        >
                          <FileText className="w-3.5 h-3.5" />
                          <span>كشف الحساب</span>
                        </button>
                        <button
                          onClick={() => {
                            setEditing(s);
                            setForm({ name: s.name, phone: s.phone, address: s.address, notes: s.notes });
                            setModalOpen(true);
                          }}
                          className="p-1.5 rounded-lg text-[#7B8494] hover:text-[#2563EB]"
                        >
                          <Edit3 className="w-4 h-4" />
                        </button>
                        <button
                          onClick={async () => {
                            await apiFetch(`/api/suppliers/${s.id}`, { method: 'DELETE' });
                            loadSuppliers();
                          }}
                          className="p-1.5 rounded-lg text-[#7B8494] hover:text-red-600"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
          <form onSubmit={handleSaveSupplier} className="w-full max-w-md bg-white dark:bg-[#171E29] rounded-2xl p-6 space-y-3 text-xs">
            <h3 className="text-base font-extrabold">{editing ? 'تعديل بيانات المورد' : 'إضافة مورد جديد'}</h3>
            <div>
              <label className="block font-bold mb-1">اسم المورد *</label>
              <input
                required
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                className="w-full px-3 py-2 rounded-xl border bg-[#F7F8FA] dark:bg-slate-800"
              />
            </div>
            <div>
              <label className="block font-bold mb-1">رقم الهاتف</label>
              <input
                value={form.phone}
                onChange={(e) => setForm({ ...form, phone: e.target.value })}
                className="w-full px-3 py-2 rounded-xl border bg-[#F7F8FA] dark:bg-slate-800"
              />
            </div>
            <div>
              <label className="block font-bold mb-1">العنوان</label>
              <input
                value={form.address}
                onChange={(e) => setForm({ ...form, address: e.target.value })}
                className="w-full px-3 py-2 rounded-xl border bg-[#F7F8FA] dark:bg-slate-800"
              />
            </div>
            <div>
              <label className="block font-bold mb-1">ملاحظات</label>
              <textarea
                rows={2}
                value={form.notes}
                onChange={(e) => setForm({ ...form, notes: e.target.value })}
                className="w-full px-3 py-2 rounded-xl border bg-[#F7F8FA] dark:bg-slate-800"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setModalOpen(false)} className="px-4 py-2 rounded-xl border font-bold">إلغاء</button>
              <button type="submit" className="px-4 py-2 rounded-xl bg-[#2563EB] text-white font-bold">حفظ</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
