import React, { useCallback, useEffect, useState } from 'react';
import { PieChart, Pie, Cell, ResponsiveContainer, Tooltip } from 'recharts';
import { Plus, Download, Ban, Landmark, Lock, Printer, UserCheck, Building2 } from 'lucide-react';
import * as XLSX from 'xlsx';
import type { UserSession, WithdrawalVoucherPayload } from '../types';
import { apiFetch, formatSyp, getPaymentMethodLabel } from '../lib/api';
import { WithdrawalPrintModal } from './WithdrawalPrintModal';

interface WithdrawalRow extends WithdrawalVoucherPayload {
  status: string;
  is_voided: number;
}

interface WithdrawalResponse {
  ownerName: string;
  monthTotalSypMinor: number;
  ownerMonthTotalSypMinor: number;
  employeeMonthTotalSypMinor: number;
  todayTotalSypMinor: number;
  yearTotalSypMinor: number;
  cashbox: {
    currentBalanceSypMinor: number;
    cashSypMinor: number;
    bankSypMinor: number;
    totalInflowSypMinor: number;
    totalOutflowSypMinor: number;
  };
  employees: Array<{ id: number; full_name: string; job_title: string }>;
  items: WithdrawalRow[];
}

export const WithdrawalsView: React.FC<{
  user: UserSession;
  storeLogoPath?: string;
  managerName?: string;
}> = ({ user, storeLogoPath, managerName }) => {
  const [data, setData] = useState<WithdrawalResponse | null>(null);
  const [typeFilter, setTypeFilter] = useState<'all' | 'owner' | 'employee'>('all');
  const [modalOpen, setModalOpen] = useState(false);
  const [withdrawalType, setWithdrawalType] = useState<'owner' | 'employee'>('owner');
  const [employeeId, setEmployeeId] = useState<string>('');
  const [customEmployeeName, setCustomEmployeeName] = useState('');
  const [withdrawalDate, setWithdrawalDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [amount, setAmount] = useState('');
  const [currency, setCurrency] = useState<'SYP' | 'USD'>('SYP');
  const [paymentMethod, setPaymentMethod] = useState<'cash' | 'bank'>('cash');
  const [reason, setReason] = useState('');
  const [notes, setNotes] = useState('');
  const [errMsg, setErrMsg] = useState('');
  const [printVoucher, setPrintVoucher] = useState<WithdrawalVoucherPayload | null>(null);

  const load = useCallback(async () => {
    const query = typeFilter === 'all' ? '' : `?type=${typeFilter}`;
    const res = await apiFetch<WithdrawalResponse>(`/api/withdrawals${query}`);
    setData(res);
  }, [typeFilter]);

  useEffect(() => {
    load();
  }, [load]);

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrMsg('');
    try {
      const res = await apiFetch<{ id: number; voucherNumber: string; withdrawal: WithdrawalVoucherPayload }>(
        '/api/withdrawals',
        {
          method: 'POST',
          body: JSON.stringify({
            withdrawalType,
            ownerName: data?.ownerName || managerName || 'أحمد نوار المامو',
            employeeId: withdrawalType === 'employee' && employeeId && employeeId !== 'custom' ? Number(employeeId) : null,
            employeeName: withdrawalType === 'employee' ? customEmployeeName.trim() : undefined,
            withdrawalDate,
            amount: Number(amount),
            currency,
            paymentMethod,
            reason,
            notes,
          }),
        }
      );
      setModalOpen(false);
      setAmount('');
      setReason('');
      setNotes('');
      setEmployeeId('');
      setCustomEmployeeName('');
      await load();
      if (res.withdrawal) {
        setPrintVoucher(res.withdrawal);
      }
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : 'فشل تسجيل السحب.');
    }
  };

  const handleExport = () => {
    if (!data) return;
    const rows = data.items.map((w, i) => ({
      م: i + 1,
      'رقم السند': w.voucher_number,
      النوع: w.withdrawal_type === 'employee' ? 'سحب موظف' : 'سحب المالك',
      'اسم الساحب': w.withdrawal_type === 'employee' ? w.employee_name || '' : w.owner_name,
      التاريخ: w.withdrawal_date,
      'المبلغ (ل.س)': Math.round(w.amount_syp_minor / 100),
      'طريقة الدفع': getPaymentMethodLabel(w.payment_method),
      السبب: w.reason,
      الحالة: w.is_voided ? 'ملغى' : 'معتمد',
      الاعتماد: w.approved_by || '',
    }));
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'السحوبات_والسلف');
    XLSX.writeFile(wb, 'mamo-withdrawals.xlsx');
  };

  const pieData = data
    ? [
        { name: 'الصندوق النقدي', value: Math.max(0, Math.round(data.cashbox.cashSypMinor / 100)) },
        { name: 'سحوبات المالك', value: Math.max(0, Math.round(data.ownerMonthTotalSypMinor / 100)) },
        { name: 'سحوبات الموظفين', value: Math.max(0, Math.round(data.employeeMonthTotalSypMinor / 100)) },
      ]
    : [];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-extrabold">السحوبات وسلف الموظفين</h1>
          <p className="text-xs text-[#7B8494]">
            فصل كامل بين سحوبات صاحب المتجر وسلف الموظفين مع ذكر اسم الساحب والتاريخ وإصدار فاتورة سحب مطبوعة
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button onClick={handleExport} className="px-3.5 py-2 rounded-xl bg-white dark:bg-[#0D1326] border border-[#E7EAF0] dark:border-[#1E294B] text-xs font-bold flex items-center gap-1.5">
            <Download className="w-3.5 h-3.5 text-[#2563EB]" />
            <span>تصدير Excel</span>
          </button>
          <button
            onClick={() => {
              setWithdrawalType('employee');
              setModalOpen(true);
            }}
            className="px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold flex items-center gap-1.5"
          >
            <UserCheck className="w-4 h-4" />
            <span>تسجيل سحب موظف</span>
          </button>
          <button
            onClick={() => {
              setWithdrawalType('owner');
              setModalOpen(true);
            }}
            className="px-4 py-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-bold flex items-center gap-1.5"
          >
            <Plus className="w-4 h-4" />
            <span>تسجيل سحب المالك</span>
          </button>
        </div>
      </div>

      {/* Top Row: Owner vs Employee Monthly Breakdown + Cashbox Summary */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="bg-white dark:bg-[#171E29] border border-[#E7EAF0] dark:border-slate-800 rounded-2xl p-5 flex items-center justify-between">
          <div>
            <div className="text-xs font-semibold text-[#7B8494] flex items-center gap-1.5">
              <Building2 className="w-4 h-4 text-[#2563EB]" />
              <span>سحوبات صاحب المتجر (هذا الشهر)</span>
            </div>
            <div className="text-2xl font-black mt-1 tabular-nums text-[#2563EB]">
              {formatSyp(data?.ownerMonthTotalSypMinor)}
            </div>
            <div className="text-[11px] text-[#7B8494] mt-1">
              المالك: <strong className="metallic-text-3d">{data?.ownerName || 'أحمد نوار المامو'}</strong>
            </div>
          </div>
        </div>

        <div className="bg-white dark:bg-[#171E29] border border-[#E7EAF0] dark:border-slate-800 rounded-2xl p-5 flex items-center justify-between">
          <div>
            <div className="text-xs font-semibold text-[#7B8494] flex items-center gap-1.5">
              <UserCheck className="w-4 h-4 text-amber-600" />
              <span>سحوبات وسلف الموظفين (هذا الشهر)</span>
            </div>
            <div className="text-2xl font-black mt-1 tabular-nums text-amber-600">
              {formatSyp(data?.employeeMonthTotalSypMinor)}
            </div>
            <div className="text-[11px] text-[#7B8494] mt-1 tabular-nums">
              إجمالي كل السحوبات اليوم: {formatSyp(data?.todayTotalSypMinor)}
            </div>
          </div>
        </div>

        {/* Cashbox Summary Card */}
        <div className="bg-white dark:bg-[#171E29] border border-[#E7EAF0] dark:border-slate-800 rounded-2xl p-5 flex items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="text-xs font-semibold text-[#7B8494]">الرصيد النقدي الحالي الإجمالي</div>
            <div className="text-xl font-black text-[#202938] dark:text-white tabular-nums">
              {formatSyp(data?.cashbox.currentBalanceSypMinor)}
            </div>
            <div className="text-[11px] text-[#7B8494] tabular-nums">
              التوريدات: {formatSyp(data?.cashbox.totalInflowSypMinor)}
            </div>
          </div>
          <div className="w-20 h-20 shrink-0" dir="ltr">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie data={pieData} dataKey="value" cx="50%" cy="50%" innerRadius={20} outerRadius={36}>
                  <Cell fill="#2563EB" />
                  <Cell fill="#60A5FA" />
                  <Cell fill="#D97706" />
                </Pie>
                <Tooltip />
              </PieChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Filter Tabs */}
      <div className="flex items-center gap-1.5 bg-white dark:bg-[#171E29] border border-[#E7EAF0] dark:border-slate-800 rounded-xl p-1 w-fit text-xs">
        {[
          { k: 'all', l: 'جميع السحوبات' },
          { k: 'owner', l: 'سحوبات صاحب المتجر' },
          { k: 'employee', l: 'سحوبات وسلف الموظفين' },
        ].map((t) => (
          <button
            key={t.k}
            onClick={() => setTypeFilter(t.k as typeof typeFilter)}
            className={`px-3.5 py-1.5 rounded-lg font-bold transition ${
              typeFilter === t.k ? 'bg-[#2563EB] text-white' : 'text-[#7B8494] hover:text-[#202938]'
            }`}
          >
            {t.l}
          </button>
        ))}
      </div>

      {/* Withdrawals Table */}
      <div className="bg-white dark:bg-[#171E29] border border-[#E7EAF0] dark:border-slate-800 rounded-2xl overflow-x-auto">
        <table className="w-full text-xs">
          <thead className="bg-[#F7F8FA] dark:bg-slate-800 text-[#7B8494] border-b border-[#E7EAF0]">
            <tr>
              <th className="p-3 text-right">رقم السند</th>
              <th className="p-3 text-right">النوع</th>
              <th className="p-3 text-right">اسم الساحب</th>
              <th className="p-3 text-right">التاريخ</th>
              <th className="p-3 text-center">المبلغ</th>
              <th className="p-3 text-center">طريقة الدفع</th>
              <th className="p-3 text-right">السبب</th>
              <th className="p-3 text-center">الحالة</th>
              <th className="p-3 text-left">إجراء</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#E7EAF0]">
            {!data || data.items.length === 0 ? (
              <tr>
                <td colSpan={9} className="p-10 text-center text-[#7B8494]">لا توجد سحوبات مسجلة بعد.</td>
              </tr>
            ) : (
              data.items.map((w) => {
                const isEmp = w.withdrawal_type === 'employee';
                const who = isEmp ? w.employee_name || 'موظف' : w.owner_name;
                return (
                  <tr key={w.id} className={w.is_voided ? 'opacity-50' : 'hover:bg-[#F7F8FA] dark:hover:bg-slate-800/40'}>
                    <td className="p-3 font-bold text-[#2563EB] tabular-nums">{w.voucher_number}</td>
                    <td className="p-3">
                      <span
                        className={`px-2 py-0.5 rounded-md font-bold text-[11px] ${
                          isEmp ? 'bg-amber-50 text-amber-700' : 'bg-[#EAF2FF] text-[#2563EB]'
                        }`}
                      >
                        {isEmp ? 'سحب موظف' : 'سحب المالك'}
                      </span>
                    </td>
                    <td className="p-3 font-bold">{who}</td>
                    <td className="p-3 tabular-nums">{w.withdrawal_date}</td>
                    <td className="p-3 text-center font-extrabold tabular-nums">{formatSyp(w.amount_syp_minor)}</td>
                    <td className="p-3 text-center">{getPaymentMethodLabel(w.payment_method)}</td>
                    <td className="p-3 font-semibold">{w.reason}</td>
                    <td className="p-3 text-center">
                      <span className={`font-bold ${w.is_voided ? 'text-red-600' : 'text-emerald-600'}`}>
                        {w.is_voided ? 'ملغى' : 'معتمد'}
                      </span>
                    </td>
                    <td className="p-3 text-left flex items-center justify-end gap-1.5">
                      <button
                        onClick={() => setPrintVoucher(w)}
                        title="طباعة فاتورة السحب"
                        className="px-2.5 py-1 rounded-lg bg-[#EAF2FF] text-[#2563EB] font-bold flex items-center gap-1"
                      >
                        <Printer className="w-3.5 h-3.5" />
                        <span>فاتورة</span>
                      </button>
                      {!w.is_voided && user.roleName === 'admin' && (
                        <button
                          onClick={async () => {
                            await apiFetch(`/api/withdrawals/${w.id}/void`, { method: 'POST' });
                            load();
                          }}
                          title="إلغاء بقيد عكسي"
                          className="p-1.5 text-red-600 hover:bg-red-50 rounded-lg"
                        >
                          <Ban className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
          <form onSubmit={handleAdd} className="w-full max-w-md bg-white dark:bg-[#171E29] rounded-2xl p-6 space-y-3 text-xs border border-[#E7EAF0] dark:border-slate-700">
            <h3 className="text-base font-extrabold">
              {withdrawalType === 'employee' ? 'تسجيل سحب / سلفة موظف' : 'تسجيل سحب صاحب المتجر'}
            </h3>
            {errMsg && <div className="p-2.5 rounded-lg bg-red-50 text-red-700 font-bold">{errMsg}</div>}

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setWithdrawalType('owner')}
                className={`py-2 rounded-xl font-bold border ${
                  withdrawalType === 'owner' ? 'bg-[#2563EB] text-white border-[#2563EB]' : 'bg-[#F7F8FA] dark:bg-slate-800 border-[#E7EAF0]'
                }`}
              >
                سحب صاحب المتجر
              </button>
              <button
                type="button"
                onClick={() => setWithdrawalType('employee')}
                className={`py-2 rounded-xl font-bold border ${
                  withdrawalType === 'employee' ? 'bg-amber-600 text-white border-amber-600' : 'bg-[#F7F8FA] dark:bg-slate-800 border-[#E7EAF0]'
                }`}
              >
                سحب / سلفة موظف
              </button>
            </div>

            {withdrawalType === 'employee' && (
              <div className="space-y-2 p-3 rounded-xl bg-amber-50/60 dark:bg-slate-800/70 border border-amber-200 dark:border-slate-700">
                <label className="block font-bold text-amber-800 dark:text-amber-300">اسم الموظف الذي سحب المبلغ *</label>
                {data && data.employees.length > 0 && (
                  <select
                    value={employeeId}
                    onChange={(e) => {
                      setEmployeeId(e.target.value);
                      if (e.target.value && e.target.value !== 'custom') {
                        const found = data.employees.find((emp) => String(emp.id) === e.target.value);
                        if (found) setCustomEmployeeName(found.full_name);
                      } else {
                        setCustomEmployeeName('');
                      }
                    }}
                    className="w-full px-3 py-2 rounded-xl border bg-white dark:bg-slate-900 font-bold"
                  >
                    <option value="">-- اختر موظفاً مسجلاً أو أدخل اسماً --</option>
                    {data.employees.map((emp) => (
                      <option key={emp.id} value={emp.id}>
                        {emp.full_name} ({emp.job_title})
                      </option>
                    ))}
                    <option value="custom">كتابة اسم موظف آخر يدوياً...</option>
                  </select>
                )}
                <input
                  required={!employeeId || employeeId === 'custom'}
                  value={customEmployeeName}
                  onChange={(e) => {
                    setCustomEmployeeName(e.target.value);
                    if (!employeeId) setEmployeeId('custom');
                  }}
                  placeholder="اكتب اسم الموظف الكامل هنا *"
                  className="w-full px-3 py-2 rounded-xl border bg-white dark:bg-slate-900 font-bold"
                />
              </div>
            )}

            <div className="grid grid-cols-3 gap-2">
              <input
                type="number"
                required
                min={0.01}
                step="0.01"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                placeholder="المبلغ *"
                className="col-span-2 px-3 py-2 rounded-xl border bg-[#F7F8FA] dark:bg-slate-800 tabular-nums"
              />
              <select
                value={currency}
                onChange={(e) => setCurrency(e.target.value as 'SYP' | 'USD')}
                className="px-3 py-2 rounded-xl border bg-[#F7F8FA] dark:bg-slate-800"
              >
                <option value="SYP">SYP</option>
                <option value="USD">USD</option>
              </select>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[11px] font-bold mb-1">تاريخ السحب</label>
                <input
                  type="date"
                  required
                  value={withdrawalDate}
                  onChange={(e) => setWithdrawalDate(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border bg-[#F7F8FA] dark:bg-slate-800 tabular-nums"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold mb-1">طريقة الدفع</label>
                <select
                  value={paymentMethod}
                  onChange={(e) => setPaymentMethod(e.target.value as 'cash' | 'bank')}
                  className="w-full px-3 py-2 rounded-xl border bg-[#F7F8FA] dark:bg-slate-800"
                >
                  <option value="cash">نقدي من الصندوق</option>
                  <option value="bank">تحويل بنكي</option>
                </select>
              </div>
            </div>

            <input
              required
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder={withdrawalType === 'employee' ? 'السبب (مثلاً: سلفة على الراتب) *' : 'السبب (مثلاً: مصروفات شخصية / توزيعات) *'}
              className="w-full px-3 py-2 rounded-xl border bg-[#F7F8FA] dark:bg-slate-800"
            />
            <textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="ملاحظات إضافية"
              className="w-full px-3 py-2 rounded-xl border bg-[#F7F8FA] dark:bg-slate-800"
            />
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setModalOpen(false)} className="px-4 py-2 rounded-xl border font-bold">
                إلغاء
              </button>
              <button type="submit" className="px-4 py-2 rounded-xl bg-[#2563EB] text-white font-bold">
                اعتماد وإصدار الفاتورة
              </button>
            </div>
          </form>
        </div>
      )}

      {printVoucher && (
        <WithdrawalPrintModal
          voucher={printVoucher}
          storeLogoPath={storeLogoPath}
          managerName={managerName || data?.ownerName}
          onClose={() => setPrintVoucher(null)}
        />
      )}
    </div>
  );
};

export const CashboxView: React.FC = () => {
  const [balances, setBalances] = useState({ cashSypMinor: 0, bankSypMinor: 0, totalSypMinor: 0 });
  const [transactions, setTransactions] = useState<Array<Record<string, unknown>>>([]);
  const [closings, setClosings] = useState<Array<Record<string, unknown>>>([]);
  const [manualModal, setManualModal] = useState(false);
  const [closeModal, setCloseModal] = useState(false);
  const [manualForm, setManualForm] = useState({ direction: 'in', paymentMethod: 'cash', amount: '', description: '' });
  const [actualCash, setActualCash] = useState('');
  const [closeNotes, setCloseNotes] = useState('');
  const [errMsg, setErrMsg] = useState('');

  const load = async () => {
    const res = await apiFetch<{
      balances: typeof balances;
      transactions: Array<Record<string, unknown>>;
      closings: Array<Record<string, unknown>>;
    }>('/api/cashbox');
    setBalances(res.balances);
    setTransactions(res.transactions);
    setClosings(res.closings);
  };

  useEffect(() => {
    load();
  }, []);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-extrabold">الصندوق والحركات النقدية</h1>
          <p className="text-xs text-[#7B8494]">تتبع لحظي لكل حركة نقدية وبنكية وإغلاق الصندوق اليومي</p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => {
              setActualCash(String(Math.round(balances.cashSypMinor / 100)));
              setCloseModal(true);
            }}
            className="px-3.5 py-2 rounded-xl bg-white dark:bg-[#0D1326] border border-[#E7EAF0] dark:border-[#1E294B] text-xs font-bold flex items-center gap-1.5"
          >
            <Lock className="w-3.5 h-3.5 text-[#2563EB]" />
            <span>إغلاق الصندوق اليومي</span>
          </button>
          <button
            onClick={() => setManualModal(true)}
            className="px-4 py-2 rounded-xl bg-[#2563EB] text-white text-xs font-bold flex items-center gap-1.5"
          >
            <Plus className="w-4 h-4" />
            <span>حركة صندوق يدوية</span>
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-[#2563EB] text-white rounded-2xl p-5">
          <div className="text-xs text-blue-100">الرصيد الإجمالي في الصندوق والحسابات</div>
          <div className="text-2xl font-black mt-2 tabular-nums">{formatSyp(balances.totalSypMinor)}</div>
        </div>
        <div className="bg-white dark:bg-[#171E29] border border-[#E7EAF0] rounded-2xl p-5">
          <div className="text-xs text-[#7B8494]">رصيد الصندوق النقدي (كاش)</div>
          <div className="text-2xl font-black mt-2 tabular-nums text-emerald-600">{formatSyp(balances.cashSypMinor)}</div>
        </div>
        <div className="bg-white dark:bg-[#171E29] border border-[#E7EAF0] rounded-2xl p-5">
          <div className="text-xs text-[#7B8494]">رصيد التحويلات البنكية</div>
          <div className="text-2xl font-black mt-2 tabular-nums text-[#2563EB]">{formatSyp(balances.bankSypMinor)}</div>
        </div>
      </div>

      <div className="bg-white dark:bg-[#171E29] border border-[#E7EAF0] dark:border-slate-800 rounded-2xl overflow-hidden">
        <div className="p-4 border-b border-[#E7EAF0] font-bold text-sm flex items-center gap-2">
          <Landmark className="w-4 h-4 text-[#2563EB]" />
          <span>سجل الحركات النقدية</span>
        </div>
        <table className="w-full text-xs">
          <thead className="bg-[#F7F8FA] dark:bg-slate-800 text-[#7B8494] border-b border-[#E7EAF0]">
            <tr>
              <th className="p-3 text-right">التاريخ</th>
              <th className="p-3 text-right">البيان</th>
              <th className="p-3 text-center">القناة</th>
              <th className="p-3 text-center">المبلغ</th>
              <th className="p-3 text-center">الرصيد بعد الحركة</th>
              <th className="p-3 text-right">الموظف</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#E7EAF0]">
            {transactions.length === 0 ? (
              <tr>
                <td colSpan={6} className="p-10 text-center text-[#7B8494]">لا توجد حركات نقدية بعد.</td>
              </tr>
            ) : (
              transactions.map((t) => (
                <tr key={String(t.id)} className="hover:bg-[#F7F8FA] dark:hover:bg-[#141D36]">
                  <td className="p-3 tabular-nums">{String(t.tx_date)}</td>
                  <td className="p-3 font-semibold">{String(t.description)}</td>
                  <td className="p-3 text-center">{getPaymentMethodLabel(String(t.payment_method))}</td>
                  <td className={`p-3 text-center font-extrabold tabular-nums ${t.direction === 'in' ? 'text-emerald-600' : 'text-red-600'}`}>
                    {t.direction === 'in' ? '+' : '-'} {formatSyp(Number(t.amount_syp_minor))}
                  </td>
                  <td className="p-3 text-center font-bold tabular-nums">{formatSyp(Number(t.balance_after_syp_minor))}</td>
                  <td className="p-3 text-[#7B8494]">{String(t.user_name)}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {closings.length > 0 && (
        <div className="bg-white dark:bg-[#171E29] border border-[#E7EAF0] rounded-2xl p-4">
          <h3 className="text-sm font-bold mb-3">سجل إغلاقات الصندوق اليومية</h3>
          <div className="space-y-2 text-xs">
            {closings.map((c) => (
              <div key={String(c.id)} className="flex items-center justify-between p-2.5 rounded-xl bg-[#F7F8FA] dark:bg-slate-800">
                <span>{String(c.closing_date)} · بواسطة {String(c.user_name)}</span>
                <span className="tabular-nums font-bold">
                  المتوقع: {formatSyp(Number(c.expected_cash_syp_minor))} · الفعلي: {formatSyp(Number(c.actual_cash_syp_minor))} · الفرق: {formatSyp(Number(c.diff_syp_minor))}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {manualModal && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setErrMsg('');
              try {
                await apiFetch('/api/cashbox/manual', {
                  method: 'POST',
                  body: JSON.stringify({ ...manualForm, amount: Number(manualForm.amount) }),
                });
                setManualModal(false);
                setManualForm({ direction: 'in', paymentMethod: 'cash', amount: '', description: '' });
                load();
              } catch (err) {
                setErrMsg(err instanceof Error ? err.message : 'فشل التسجيل.');
              }
            }}
            className="w-full max-w-md bg-white dark:bg-[#171E29] rounded-2xl p-6 space-y-3 text-xs"
          >
            <h3 className="text-base font-extrabold">حركة صندوق يدوية (تغذية / تسوية)</h3>
            {errMsg && <div className="p-2 rounded bg-red-50 text-red-700">{errMsg}</div>}
            <div className="grid grid-cols-2 gap-2">
              <select value={manualForm.direction} onChange={(e) => setManualForm({ ...manualForm, direction: e.target.value })} className="px-3 py-2 rounded-xl border bg-[#F7F8FA] dark:bg-slate-800">
                <option value="in">إيداع / تغذية (+)</option>
                <option value="out">سحب / تسوية (-)</option>
              </select>
              <select value={manualForm.paymentMethod} onChange={(e) => setManualForm({ ...manualForm, paymentMethod: e.target.value })} className="px-3 py-2 rounded-xl border bg-[#F7F8FA] dark:bg-slate-800">
                <option value="cash">صندوق نقدي</option>
                <option value="bank">حساب بنكي</option>
              </select>
            </div>
            <input type="number" required min={1} value={manualForm.amount} onChange={(e) => setManualForm({ ...manualForm, amount: e.target.value })} placeholder="المبلغ (ل.س)" className="w-full px-3 py-2 rounded-xl border bg-[#F7F8FA] dark:bg-slate-800 tabular-nums" />
            <input required value={manualForm.description} onChange={(e) => setManualForm({ ...manualForm, description: e.target.value })} placeholder="البيان / السبب *" className="w-full px-3 py-2 rounded-xl border bg-[#F7F8FA] dark:bg-slate-800" />
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setManualModal(false)} className="px-4 py-2 rounded-xl border font-bold">إلغاء</button>
              <button type="submit" className="px-4 py-2 rounded-xl bg-[#2563EB] text-white font-bold">حفظ</button>
            </div>
          </form>
        </div>
      )}

      {closeModal && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              await apiFetch('/api/cashbox/close', {
                method: 'POST',
                body: JSON.stringify({ actualCashSyp: Number(actualCash), notes: closeNotes }),
              });
              setCloseModal(false);
              load();
            }}
            className="w-full max-w-md bg-white dark:bg-[#171E29] rounded-2xl p-6 space-y-3 text-xs"
          >
            <h3 className="text-base font-extrabold">إغلاق الصندوق اليومي</h3>
            <div>الرصيد الدفتري المتوقع: <strong className="tabular-nums">{formatSyp(balances.cashSypMinor)}</strong></div>
            <input type="number" required value={actualCash} onChange={(e) => setActualCash(e.target.value)} placeholder="النقد الفعلي المعدود (ل.س)" className="w-full px-3 py-2 rounded-xl border bg-[#F7F8FA] dark:bg-slate-800 font-bold tabular-nums" />
            <input value={closeNotes} onChange={(e) => setCloseNotes(e.target.value)} placeholder="ملاحظات الإغلاق" className="w-full px-3 py-2 rounded-xl border bg-[#F7F8FA] dark:bg-slate-800" />
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setCloseModal(false)} className="px-4 py-2 rounded-xl border font-bold">إلغاء</button>
              <button type="submit" className="px-4 py-2 rounded-xl bg-[#2563EB] text-white font-bold">تأكيد الإغلاق</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
