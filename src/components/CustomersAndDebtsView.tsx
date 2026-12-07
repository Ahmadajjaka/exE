import React, { useEffect, useState } from 'react';
import { Plus, Search, HandCoins, AlertTriangle, Edit3, Trash2 } from 'lucide-react';
import type { Customer } from '../types';
import { apiFetch, formatSyp } from '../lib/api';

interface DebtRow {
  id: number;
  party_type: 'customer' | 'supplier';
  party_id: number;
  party_name: string;
  party_phone: string;
  invoice_number: string;
  original_syp_minor: number;
  paid_syp_minor: number;
  remaining_syp_minor: number;
  due_date: string;
  age_days: number;
  isOverdue: boolean;
}

export const CustomersView: React.FC = () => {
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [search, setSearch] = useState('');
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Customer | null>(null);
  const [form, setForm] = useState({ name: '', phone: '', address: '', notes: '' });

  const loadCustomers = async () => {
    const p = new URLSearchParams({ limit: '50' });
    if (search.trim()) p.set('search', search.trim());
    const res = await apiFetch<{ items: Customer[] }>(`/api/customers?${p.toString()}`);
    setCustomers(res.items);
  };

  useEffect(() => {
    const t = setTimeout(loadCustomers, 200);
    return () => clearTimeout(t);
  }, [search]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (editing) {
      await apiFetch(`/api/customers/${editing.id}`, { method: 'PUT', body: JSON.stringify(form) });
    } else {
      await apiFetch('/api/customers', { method: 'POST', body: JSON.stringify(form) });
    }
    setModalOpen(false);
    loadCustomers();
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-extrabold">العملاء</h1>
          <p className="text-xs text-[#7B8494]">إدارة ملفات العملاء ومتابعة المشتريات والمدفوعات والذمم</p>
        </div>
        <button
          onClick={() => {
            setEditing(null);
            setForm({ name: '', phone: '', address: '', notes: '' });
            setModalOpen(true);
          }}
          className="px-4 py-2 rounded-xl bg-[#2563EB] text-white text-xs font-bold flex items-center gap-1.5"
        >
          <Plus className="w-4 h-4" />
          <span>إضافة عميل</span>
        </button>
      </div>

      <div className="bg-white dark:bg-[#171E29] border border-[#E7EAF0] dark:border-slate-800 rounded-2xl overflow-hidden">
        <div className="p-4 border-b border-[#E7EAF0]">
          <div className="relative max-w-sm">
            <Search className="w-4 h-4 text-[#7B8494] absolute right-3 top-1/2 -translate-y-1/2" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="بحث بالاسم أو الهاتف..."
              className="w-full pr-9 pl-3 py-2 rounded-xl border border-[#E7EAF0] bg-[#F7F8FA] dark:bg-slate-800 text-xs"
            />
          </div>
        </div>
        <table className="w-full text-xs">
          <thead className="bg-[#F7F8FA] dark:bg-slate-800 text-[#7B8494] border-b border-[#E7EAF0]">
            <tr>
              <th className="p-3 text-right">اسم العميل</th>
              <th className="p-3 text-right">الهاتف</th>
              <th className="p-3 text-right">العنوان</th>
              <th className="p-3 text-center">إجمالي المبيعات</th>
              <th className="p-3 text-center">المدفوع</th>
              <th className="p-3 text-center">الدين المتبقي</th>
              <th className="p-3 text-left">إجراءات</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#E7EAF0]">
            {customers.length === 0 ? (
              <tr>
                <td colSpan={7} className="p-10 text-center text-[#7B8494]">لا يوجد عملاء مسجلون بعد.</td>
              </tr>
            ) : (
              customers.map((c) => (
                <tr key={c.id} className="hover:bg-[#F7F8FA] dark:hover:bg-[#141D36]">
                  <td className="p-3 font-bold">{c.name}</td>
                  <td className="p-3 tabular-nums">{c.phone || '-'}</td>
                  <td className="p-3 text-[#7B8494]">{c.address || '-'}</td>
                  <td className="p-3 text-center font-semibold tabular-nums">{formatSyp(c.total_purchases_syp_minor)}</td>
                  <td className="p-3 text-center text-emerald-600 font-semibold tabular-nums">{formatSyp(c.total_paid_syp_minor)}</td>
                  <td className="p-3 text-center text-red-600 font-bold tabular-nums">{formatSyp(c.remaining_debt_syp_minor)}</td>
                  <td className="p-3 text-left flex justify-end gap-1">
                    <button
                      onClick={() => {
                        setEditing(c);
                        setForm({ name: c.name, phone: c.phone, address: c.address, notes: c.notes });
                        setModalOpen(true);
                      }}
                      className="p-1.5 text-[#7B8494] hover:text-[#2563EB]"
                    >
                      <Edit3 className="w-4 h-4" />
                    </button>
                    <button
                      onClick={async () => {
                        await apiFetch(`/api/customers/${c.id}`, { method: 'DELETE' });
                        loadCustomers();
                      }}
                      className="p-1.5 text-[#7B8494] hover:text-red-600"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
          <form onSubmit={handleSave} className="w-full max-w-md bg-white dark:bg-[#171E29] rounded-2xl p-6 space-y-3 text-xs">
            <h3 className="text-base font-extrabold">{editing ? 'تعديل العميل' : 'إضافة عميل جديد'}</h3>
            <input required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="الاسم *" className="w-full px-3 py-2 rounded-xl border bg-[#F7F8FA] dark:bg-slate-800" />
            <input value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} placeholder="رقم الهاتف" className="w-full px-3 py-2 rounded-xl border bg-[#F7F8FA] dark:bg-slate-800" />
            <input value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} placeholder="العنوان" className="w-full px-3 py-2 rounded-xl border bg-[#F7F8FA] dark:bg-slate-800" />
            <textarea rows={2} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} placeholder="ملاحظات" className="w-full px-3 py-2 rounded-xl border bg-[#F7F8FA] dark:bg-slate-800" />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setModalOpen(false)} className="px-4 py-2 rounded-xl border font-bold">إلغاء</button>
              <button type="submit" className="px-4 py-2 rounded-xl bg-[#2563EB] text-white font-bold">حفظ</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};

export const DebtsView: React.FC = () => {
  const [partyType, setPartyType] = useState<'customer' | 'supplier'>('customer');
  const [alertDays, setAlertDays] = useState(10);
  const [debts, setDebts] = useState<DebtRow[]>([]);
  const [payModal, setPayModal] = useState<DebtRow | null>(null);
  const [payAmount, setPayAmount] = useState('');
  const [payMethod, setPayMethod] = useState<'cash' | 'bank'>('cash');
  const [payNotes, setPayNotes] = useState('');
  const [msg, setMsg] = useState('');

  const loadDebts = async () => {
    const res = await apiFetch<{ alertDays: number; items: DebtRow[] }>(`/api/debts?partyType=${partyType}`);
    setAlertDays(res.alertDays);
    setDebts(res.items);
  };

  useEffect(() => {
    loadDebts();
  }, [partyType]);

  const handleCollect = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payModal) return;
    const res = await apiFetch<{ realizedProfitOnPayment: number }>('/api/payments', {
      method: 'POST',
      body: JSON.stringify({
        partyType: payModal.party_type,
        partyId: payModal.party_id,
        debtId: payModal.id,
        amount: Number(payAmount),
        currency: 'SYP',
        paymentMethod: payMethod,
        notes: payNotes,
      }),
    });
    setPayModal(null);
    setPayAmount('');
    setPayNotes('');
    if (payModal.party_type === 'customer') {
      setMsg(
        `تم تحصيل الدفعة بنجاح وتحقيق ربح فعلي مقداره ${formatSyp(res.realizedProfitOnPayment)} ضمن الأرباح المحققة.`
      );
    } else {
      setMsg('تم تسجيل الدفعة للمورد وخصمها من الصندوق.');
    }
    loadDebts();
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-extrabold">الديون والدفعات والأقساط</h1>
          <p className="text-xs text-[#7B8494]">
            لا يُحتسب الدين ربحاً حتى يُسدد؛ عند تحصيل أي قسط يُرحَّل جزء الربح المحقق الخاص به آلياً (حد التنبيه الحالي: {alertDays} يوم)
          </p>
        </div>
        <div className="flex items-center gap-1 p-1 bg-white dark:bg-[#171E29] border border-[#E7EAF0] rounded-xl">
          <button
            onClick={() => setPartyType('customer')}
            className={`px-4 py-1.5 rounded-lg text-xs font-bold ${partyType === 'customer' ? 'bg-[#2563EB] text-white' : 'text-[#7B8494]'}`}
          >
            ديون العملاء
          </button>
          <button
            onClick={() => setPartyType('supplier')}
            className={`px-4 py-1.5 rounded-lg text-xs font-bold ${partyType === 'supplier' ? 'bg-[#2563EB] text-white' : 'text-[#7B8494]'}`}
          >
            ديون الموردين
          </button>
        </div>
      </div>

      {msg && (
        <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-bold flex justify-between">
          <span>{msg}</span>
          <button onClick={() => setMsg('')} className="underline">إغلاق</button>
        </div>
      )}

      <div className="bg-white dark:bg-[#171E29] border border-[#E7EAF0] dark:border-slate-800 rounded-2xl overflow-hidden">
        <table className="w-full text-xs">
          <thead className="bg-[#F7F8FA] dark:bg-slate-800 text-[#7B8494] border-b border-[#E7EAF0]">
            <tr>
              <th className="p-3 text-right">الاسم</th>
              <th className="p-3 text-right">رقم الفاتورة</th>
              <th className="p-3 text-center">إجمالي الفاتورة</th>
              <th className="p-3 text-center">المدفوع</th>
              <th className="p-3 text-center">المتبقي</th>
              <th className="p-3 text-center">العمر (أيام)</th>
              <th className="p-3 text-center">الحالة</th>
              <th className="p-3 text-left">تسديد / قسط</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#E7EAF0]">
            {debts.length === 0 ? (
              <tr>
                <td colSpan={8} className="p-10 text-center text-[#7B8494]">لا توجد ذمم مفتوحة حالياً.</td>
              </tr>
            ) : (
              debts.map((d) => (
                <tr key={d.id} className={d.isOverdue ? 'bg-red-50/60 dark:bg-red-950/20' : ''}>
                  <td className="p-3">
                    <div className="font-bold">{d.party_name}</div>
                    <div className="text-[11px] text-[#7B8494]">{d.party_phone}</div>
                  </td>
                  <td className="p-3 font-bold tabular-nums">{d.invoice_number}</td>
                  <td className="p-3 text-center tabular-nums">{formatSyp(d.original_syp_minor)}</td>
                  <td className="p-3 text-center text-emerald-600 font-bold tabular-nums">{formatSyp(d.paid_syp_minor)}</td>
                  <td className="p-3 text-center text-red-600 font-extrabold tabular-nums">{formatSyp(d.remaining_syp_minor)}</td>
                  <td className="p-3 text-center tabular-nums font-bold">{d.age_days} يوم</td>
                  <td className="p-3 text-center">
                    {d.isOverdue ? (
                      <span className="text-red-600 font-extrabold inline-flex items-center gap-1">
                        <AlertTriangle className="w-3.5 h-3.5" /> متأخر ({alertDays}+ يوم)
                      </span>
                    ) : (
                      <span className="text-amber-600 font-bold">قيد المتابعة</span>
                    )}
                  </td>
                  <td className="p-3 text-left">
                    <button
                      onClick={() => {
                        setPayModal(d);
                        setPayAmount(String(Math.round(d.remaining_syp_minor / 100)));
                      }}
                      className="px-3 py-1.5 rounded-lg bg-[#2563EB] text-white font-bold inline-flex items-center gap-1"
                    >
                      <HandCoins className="w-3.5 h-3.5" />
                      <span>تسديد دفعة</span>
                    </button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {payModal && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
          <form onSubmit={handleCollect} className="w-full max-w-md bg-white dark:bg-[#171E29] rounded-2xl p-6 space-y-3 text-xs">
            <h3 className="text-base font-extrabold">
              تسديد قسط: {payModal.party_name} ({payModal.invoice_number})
            </h3>
            <div className="text-[#7B8494]">
              المتبقي: <strong className="text-red-600 tabular-nums">{formatSyp(payModal.remaining_syp_minor)}</strong>
            </div>
            <div>
              <label className="block font-bold mb-1">المبلغ المدفوع (ل.س)</label>
              <input
                type="number"
                required
                min={1}
                max={Math.round(payModal.remaining_syp_minor / 100)}
                value={payAmount}
                onChange={(e) => setPayAmount(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border bg-[#F7F8FA] dark:bg-slate-800 font-bold tabular-nums"
              />
            </div>
            <div>
              <label className="block font-bold mb-1">طريقة الدفع</label>
              <select
                value={payMethod}
                onChange={(e) => setPayMethod(e.target.value as 'cash' | 'bank')}
                className="w-full px-3 py-2 rounded-xl border bg-[#F7F8FA] dark:bg-slate-800"
              >
                <option value="cash">نقدي (الصندوق)</option>
                <option value="bank">تحويل بنكي</option>
              </select>
            </div>
            <div>
              <label className="block font-bold mb-1">ملاحظات</label>
              <input
                value={payNotes}
                onChange={(e) => setPayNotes(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border bg-[#F7F8FA] dark:bg-slate-800"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setPayModal(null)} className="px-4 py-2 rounded-xl border font-bold">إلغاء</button>
              <button type="submit" className="px-4 py-2 rounded-xl bg-[#2563EB] text-white font-bold">تأكيد التسديد</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
