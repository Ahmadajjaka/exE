import React, { useEffect, useState } from 'react';
import { Plus, Search, Eye, Download, Ban } from 'lucide-react';
import * as XLSX from 'xlsx';
import type { UserSession } from '../types';
import { apiFetch, compressImageToWebp, formatSyp, getPaymentMethodLabel } from '../lib/api';

interface ExpenseRow {
  id: number;
  title: string;
  category_name: string;
  amount_syp_minor: number;
  expense_date: string;
  payment_method: string;
  receipt_path: string;
  notes: string;
  user_name: string;
}

export const ExpensesView: React.FC<{ user: UserSession }> = ({ user }) => {
  const [todayTotal, setTodayTotal] = useState(0);
  const [monthTotal, setMonthTotal] = useState(0);
  const [items, setItems] = useState<ExpenseRow[]>([]);
  const [categories, setCategories] = useState<Array<{ id: number; name: string }>>([]);
  const [activeCat, setActiveCat] = useState('');
  const [search, setSearch] = useState('');
  const [modalOpen, setModalOpen] = useState(false);
  const [receiptPreview, setReceiptPreview] = useState('');
  const [errMsg, setErrMsg] = useState('');

  const [form, setForm] = useState({
    title: '',
    categoryName: 'كهرباء',
    amount: '',
    currency: 'SYP' as 'SYP' | 'USD',
    expenseDate: new Date().toISOString().slice(0, 10),
    paymentMethod: 'cash' as 'cash' | 'bank',
    notes: '',
  });
  const [receiptFile, setReceiptFile] = useState<File | null>(null);
  const [newCatInput, setNewCatInput] = useState('');

  const loadAll = async () => {
    const p = new URLSearchParams();
    if (activeCat) p.set('category', activeCat);
    if (search.trim()) p.set('search', search.trim());
    const [expRes, catRes] = await Promise.all([
      apiFetch<{ todayTotalSypMinor: number; monthTotalSypMinor: number; items: ExpenseRow[] }>(
        `/api/expenses?${p.toString()}`
      ),
      apiFetch<Array<{ id: number; name: string }>>('/api/expense-categories'),
    ]);
    setTodayTotal(expRes.todayTotalSypMinor);
    setMonthTotal(expRes.monthTotalSypMinor);
    setItems(expRes.items);
    setCategories(catRes);
  };

  useEffect(() => {
    const t = setTimeout(loadAll, 200);
    return () => clearTimeout(t);
  }, [activeCat, search]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrMsg('');
    try {
      const fd = new FormData();
      fd.append('title', form.title);
      fd.append('categoryName', form.categoryName);
      fd.append('amount', form.amount);
      fd.append('currency', form.currency);
      fd.append('expenseDate', form.expenseDate);
      fd.append('paymentMethod', form.paymentMethod);
      fd.append('notes', form.notes);
      if (receiptFile) {
        const compressed = await compressImageToWebp(receiptFile);
        fd.append('receipt', compressed);
      }
      await apiFetch('/api/expenses', { method: 'POST', body: fd });
      setModalOpen(false);
      setForm({ ...form, title: '', amount: '', notes: '' });
      setReceiptFile(null);
      loadAll();
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : 'فشل تسجيل المصروف.');
    }
  };

  const handleExport = () => {
    const rows = items.map((e, i) => ({
      م: i + 1,
      التاريخ: e.expense_date,
      الوصف: e.title,
      الفئة: e.category_name,
      'المبلغ (ل.س)': Math.round(e.amount_syp_minor / 100),
      'طريقة الدفع': getPaymentMethodLabel(e.payment_method),
      ملاحظات: e.notes,
    }));
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'المصاريف');
    XLSX.writeFile(wb, 'mamo-expenses.xlsx');
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-extrabold">المصاريف التشغيلية</h1>
          <p className="text-xs text-[#7B8494]">تسجيل ومتابعة مصاريف المتجر وإرفاق صور الفواتير محلياً مع الربط بالصندوق</p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={handleExport}
            className="px-3.5 py-2 rounded-xl bg-white dark:bg-[#0D1326] border border-[#E7EAF0] dark:border-[#1E294B] text-xs font-bold flex items-center gap-1.5"
          >
            <Download className="w-3.5 h-3.5 text-[#2563EB]" />
            <span>تصدير Excel</span>
          </button>
          <button
            onClick={() => setModalOpen(true)}
            className="px-4 py-2 rounded-xl bg-[#2563EB] text-white text-xs font-bold flex items-center gap-1.5"
          >
            <Plus className="w-4 h-4" />
            <span>تسجيل مصروف</span>
          </button>
        </div>
      </div>

      {/* 2 Summary Cards (Matches Screenshot 1 Bottom-Left) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div className="bg-white dark:bg-[#171E29] border border-[#E7EAF0] dark:border-slate-800 rounded-2xl p-5">
          <div className="text-xs font-semibold text-[#7B8494]">إجمالي المصاريف هذا الشهر</div>
          <div className="text-2xl font-black mt-2 tabular-nums text-[#202938] dark:text-white">
            {formatSyp(monthTotal)}
          </div>
        </div>
        <div className="bg-white dark:bg-[#171E29] border border-[#E7EAF0] dark:border-slate-800 rounded-2xl p-5">
          <div className="text-xs font-semibold text-[#7B8494]">إجمالي المصاريف اليوم</div>
          <div className="text-2xl font-black mt-2 tabular-nums text-[#2563EB]">
            {formatSyp(todayTotal)}
          </div>
        </div>
      </div>

      {/* Category Filter Tabs */}
      <div className="bg-white dark:bg-[#171E29] border border-[#E7EAF0] dark:border-slate-800 rounded-2xl p-4 space-y-3">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            onClick={() => setActiveCat('')}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold ${
              activeCat === '' ? 'bg-[#2563EB] text-white' : 'bg-[#F7F8FA] dark:bg-slate-800 text-[#7B8494]'
            }`}
          >
            الكل
          </button>
          {categories.map((c) => (
            <button
              key={c.id}
              onClick={() => setActiveCat(c.name)}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold ${
                activeCat === c.name ? 'bg-[#2563EB] text-white' : 'bg-[#F7F8FA] dark:bg-slate-800 text-[#7B8494]'
              }`}
            >
              {c.name}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="relative max-w-sm flex-1">
            <Search className="w-4 h-4 text-[#7B8494] absolute right-3 top-1/2 -translate-y-1/2" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="ابحث عن وصف المصروف..."
              className="w-full pr-9 pl-3 py-2 rounded-xl border border-[#E7EAF0] bg-[#F7F8FA] dark:bg-slate-800 text-xs"
            />
          </div>
          <div className="flex items-center gap-2">
            <input
              value={newCatInput}
              onChange={(e) => setNewCatInput(e.target.value)}
              placeholder="تصنيف مصروف جديد..."
              className="px-3 py-1.5 rounded-xl border border-[#E7EAF0] bg-[#F7F8FA] dark:bg-slate-800 text-xs"
            />
            <button
              type="button"
              onClick={async () => {
                if (!newCatInput.trim()) return;
                await apiFetch('/api/expense-categories', { method: 'POST', body: JSON.stringify({ name: newCatInput }) });
                setNewCatInput('');
                loadAll();
              }}
              className="px-3 py-1.5 rounded-xl bg-[#EAF2FF] text-[#2563EB] text-xs font-bold"
            >
              + تصنيف
            </button>
          </div>
        </div>
      </div>

      {/* Expenses Table */}
      <div className="bg-white dark:bg-[#171E29] border border-[#E7EAF0] dark:border-slate-800 rounded-2xl overflow-hidden">
        <table className="w-full text-xs">
          <thead className="bg-[#F7F8FA] dark:bg-slate-800 text-[#7B8494] border-b border-[#E7EAF0]">
            <tr>
              <th className="p-3 text-right">م</th>
              <th className="p-3 text-right">التاريخ</th>
              <th className="p-3 text-right">الوصف</th>
              <th className="p-3 text-center">الفئة</th>
              <th className="p-3 text-center">المبلغ</th>
              <th className="p-3 text-center">طريقة الدفع</th>
              <th className="p-3 text-center">المرفق</th>
              <th className="p-3 text-left">إجراءات</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#E7EAF0]">
            {items.length === 0 ? (
              <tr>
                <td colSpan={8} className="p-10 text-center text-[#7B8494]">لا توجد مصاريف مسجلة بعد.</td>
              </tr>
            ) : (
              items.map((e, idx) => (
                <tr key={e.id} className="hover:bg-[#F7F8FA] dark:hover:bg-[#141D36]">
                  <td className="p-3 tabular-nums text-[#7B8494]">{idx + 1}</td>
                  <td className="p-3 tabular-nums">{e.expense_date}</td>
                  <td className="p-3 font-bold">{e.title}</td>
                  <td className="p-3 text-center text-[#2563EB] font-semibold">{e.category_name}</td>
                  <td className="p-3 text-center font-extrabold tabular-nums">{formatSyp(e.amount_syp_minor)}</td>
                  <td className="p-3 text-center">{getPaymentMethodLabel(e.payment_method)}</td>
                  <td className="p-3 text-center">
                    {e.receipt_path ? (
                      <button
                        onClick={() => setReceiptPreview(e.receipt_path)}
                        className="px-2.5 py-1 rounded-lg bg-[#EAF2FF] text-[#2563EB] font-bold inline-flex items-center gap-1"
                      >
                        <Eye className="w-3.5 h-3.5" /> عرض
                      </button>
                    ) : (
                      <span className="text-[#7B8494]">-</span>
                    )}
                  </td>
                  <td className="p-3 text-left">
                    {user.roleName === 'admin' && (
                      <button
                        onClick={async () => {
                          await apiFetch(`/api/expenses/${e.id}/void`, {
                            method: 'POST',
                            body: JSON.stringify({ reason: 'إلغاء بقيد عكسي' }),
                          });
                          loadAll();
                        }}
                        title="إلغاء بقيد عكسي"
                        className="p-1.5 text-red-600 hover:bg-red-50 rounded-lg"
                      >
                        <Ban className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* Add Expense Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
          <form onSubmit={handleCreate} className="w-full max-w-md bg-white dark:bg-[#171E29] rounded-2xl p-6 space-y-3 text-xs">
            <h3 className="text-base font-extrabold">تسجيل مصروف جديد</h3>
            {errMsg && <div className="p-2.5 rounded-lg bg-red-50 text-red-700">{errMsg}</div>}
            <input required value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="اسم / وصف المصروف *" className="w-full px-3 py-2 rounded-xl border bg-[#F7F8FA] dark:bg-slate-800" />
            <div className="grid grid-cols-2 gap-2">
              <select value={form.categoryName} onChange={(e) => setForm({ ...form, categoryName: e.target.value })} className="px-3 py-2 rounded-xl border bg-[#F7F8FA] dark:bg-slate-800">
                {categories.map((c) => (
                  <option key={c.id} value={c.name}>{c.name}</option>
                ))}
              </select>
              <select value={form.paymentMethod} onChange={(e) => setForm({ ...form, paymentMethod: e.target.value as 'cash' | 'bank' })} className="px-3 py-2 rounded-xl border bg-[#F7F8FA] dark:bg-slate-800">
                <option value="cash">نقدي (الصندوق)</option>
                <option value="bank">تحويل بنكي</option>
              </select>
            </div>
            <div className="grid grid-cols-3 gap-2">
              <input type="number" required min={0.01} step="0.01" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} placeholder="المبلغ *" className="col-span-2 px-3 py-2 rounded-xl border bg-[#F7F8FA] dark:bg-slate-800 tabular-nums" />
              <select value={form.currency} onChange={(e) => setForm({ ...form, currency: e.target.value as 'SYP' | 'USD' })} className="px-3 py-2 rounded-xl border bg-[#F7F8FA] dark:bg-slate-800">
                <option value="SYP">SYP</option>
                <option value="USD">USD</option>
              </select>
            </div>
            <input type="date" value={form.expenseDate} onChange={(e) => setForm({ ...form, expenseDate: e.target.value })} className="w-full px-3 py-2 rounded-xl border bg-[#F7F8FA] dark:bg-slate-800" />
            <div>
              <label className="block font-bold mb-1">صورة فاتورة المصروف (اختياري)</label>
              <input type="file" accept="image/*" onChange={(e) => setReceiptFile(e.target.files?.[0] || null)} />
            </div>
            <textarea rows={2} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} placeholder="ملاحظات" className="w-full px-3 py-2 rounded-xl border bg-[#F7F8FA] dark:bg-slate-800" />
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setModalOpen(false)} className="px-4 py-2 rounded-xl border font-bold">إلغاء</button>
              <button type="submit" className="px-4 py-2 rounded-xl bg-[#2563EB] text-white font-bold">حفظ المصروف</button>
            </div>
          </form>
        </div>
      )}

      {receiptPreview && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-6" onClick={() => setReceiptPreview('')}>
          <img src={receiptPreview} alt="صورة إيصال المصروف" className="max-h-[85vh] rounded-2xl shadow-2xl bg-white p-2" referrerPolicy="no-referrer" />
        </div>
      )}
    </div>
  );
};
