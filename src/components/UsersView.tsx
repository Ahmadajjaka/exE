import React, { useEffect, useState } from 'react';
import { Plus, Edit3, Shield } from 'lucide-react';
import { apiFetch } from '../lib/api';

interface UserRow {
  id: number;
  username: string;
  full_name: string;
  job_title: string;
  role_name: 'admin' | 'employee';
  role_label: string;
  is_active: number;
  is_primary_admin: number;
  permissions: Record<string, boolean>;
}

const PERMISSION_LABELS: Array<[string, string]> = [
  ['products', 'إدارة المنتجات والمخزون'],
  ['categories', 'التصنيفات وأسعار الصرف'],
  ['sales', 'إنشاء فواتير المبيعات'],
  ['purchases', 'إنشاء فواتير المشتريات'],
  ['customers', 'إدارة العملاء'],
  ['suppliers', 'إدارة الموردين'],
  ['debts', 'الديون وتحصيل الأقساط'],
  ['expenses', 'المصاريف'],
  ['withdrawals', 'سحوبات صاحب المتجر'],
  ['cashbox', 'الصندوق والحركات النقدية'],
  ['reports', 'التقارير المالية والأرباح'],
  ['backup', 'النسخ الاحتياطي'],
  ['void_invoices', 'إلغاء الفواتير المرحلة'],
];

export const UsersView: React.FC = () => {
  const [users, setUsers] = useState<UserRow[]>([]);
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<UserRow | null>(null);
  const [form, setForm] = useState({
    username: '',
    fullName: '',
    jobTitle: 'موظف مبيعات',
    password: '',
    roleName: 'employee' as 'admin' | 'employee',
    isActive: true,
    permissions: {
      products: true,
      categories: true,
      sales: true,
      purchases: false,
      customers: true,
      suppliers: false,
      debts: true,
      expenses: false,
      withdrawals: false,
      cashbox: true,
      reports: false,
      backup: false,
      void_invoices: false,
    } as Record<string, boolean>,
  });
  const [errMsg, setErrMsg] = useState('');

  const load = async () => {
    const list = await apiFetch<UserRow[]>('/api/users');
    setUsers(list);
  };

  useEffect(() => {
    load();
  }, []);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrMsg('');
    try {
      if (editing) {
        await apiFetch(`/api/users/${editing.id}`, { method: 'PUT', body: JSON.stringify(form) });
      } else {
        await apiFetch('/api/users', { method: 'POST', body: JSON.stringify(form) });
      }
      setModalOpen(false);
      load();
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : 'فشل حفظ المستخدم.');
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-extrabold">المستخدمون والصلاحيات</h1>
          <p className="text-xs text-[#7B8494]">
            إضافة موظفين وتحديد وظيفة وصلاحيات وكلمة مرور كل موظف للتبديل السريع بين الحسابات
          </p>
        </div>
        <button
          onClick={() => {
            setEditing(null);
            setForm({
              username: '',
              fullName: '',
              jobTitle: 'كاشير مبيعات',
              password: '',
              roleName: 'employee',
              isActive: true,
              permissions: {
                products: true,
                categories: true,
                sales: true,
                purchases: false,
                customers: true,
                suppliers: false,
                debts: true,
                expenses: false,
                withdrawals: false,
                cashbox: true,
                reports: false,
                backup: false,
                void_invoices: false,
              },
            });
            setModalOpen(true);
          }}
          className="px-4 py-2 rounded-xl bg-[#2563EB] text-white text-xs font-bold flex items-center gap-1.5"
        >
          <Plus className="w-4 h-4" />
          <span>إضافة موظف</span>
        </button>
      </div>

      <div className="bg-white dark:bg-[#171E29] border border-[#E7EAF0] dark:border-slate-800 rounded-2xl overflow-hidden">
        <table className="w-full text-xs">
          <thead className="bg-[#F7F8FA] dark:bg-slate-800 text-[#7B8494] border-b border-[#E7EAF0]">
            <tr>
              <th className="p-3 text-right">الاسم الكامل</th>
              <th className="p-3 text-right">اسم المستخدم</th>
              <th className="p-3 text-right">الوظيفة</th>
              <th className="p-3 text-center">الدور</th>
              <th className="p-3 text-center">الحالة</th>
              <th className="p-3 text-left">تعديل الصلاحيات</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#E7EAF0]">
            {users.map((u) => (
              <tr key={u.id}>
                <td className="p-3 font-bold">{u.full_name}</td>
                <td className="p-3 tabular-nums text-[#7B8494]">@{u.username}</td>
                <td className="p-3">{u.job_title}</td>
                <td className="p-3 text-center font-bold text-[#2563EB]">{u.role_label}</td>
                <td className="p-3 text-center">
                  <span className={u.is_active ? 'text-emerald-600 font-bold' : 'text-red-600 font-bold'}>
                    {u.is_active ? 'نشط' : 'موقوف'}
                  </span>
                </td>
                <td className="p-3 text-left">
                  <button
                    onClick={() => {
                      setEditing(u);
                      setForm({
                        username: u.username,
                        fullName: u.full_name,
                        jobTitle: u.job_title,
                        password: '',
                        roleName: u.role_name,
                        isActive: u.is_active === 1,
                        permissions: u.permissions,
                      });
                      setModalOpen(true);
                    }}
                    className="px-3 py-1.5 rounded-lg bg-[#EAF2FF] text-[#2563EB] font-bold inline-flex items-center gap-1"
                  >
                    <Edit3 className="w-3.5 h-3.5" />
                    <span>تعديل</span>
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
          <form onSubmit={handleSave} className="w-full max-w-xl bg-white dark:bg-[#171E29] rounded-2xl p-6 space-y-4 text-xs max-h-[90vh] overflow-y-auto">
            <h3 className="text-base font-extrabold flex items-center gap-2">
              <Shield className="w-4 h-4 text-[#2563EB]" />
              <span>{editing ? `تعديل حساب: ${editing.full_name}` : 'إضافة موظف جديد'}</span>
            </h3>
            {errMsg && <div className="p-2.5 rounded-lg bg-red-50 text-red-700">{errMsg}</div>}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-bold mb-1">الاسم الكامل *</label>
                <input required value={form.fullName} onChange={(e) => setForm({ ...form, fullName: e.target.value })} className="w-full px-3 py-2 rounded-xl border bg-[#F7F8FA] dark:bg-slate-800" />
              </div>
              <div>
                <label className="block font-bold mb-1">المسمى الوظيفي *</label>
                <input required value={form.jobTitle} onChange={(e) => setForm({ ...form, jobTitle: e.target.value })} className="w-full px-3 py-2 rounded-xl border bg-[#F7F8FA] dark:bg-slate-800" />
              </div>
              {!editing && (
                <div>
                  <label className="block font-bold mb-1">اسم المستخدم *</label>
                  <input required dir="ltr" value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} className="w-full px-3 py-2 rounded-xl border bg-[#F7F8FA] dark:bg-slate-800 text-left" />
                </div>
              )}
              <div>
                <label className="block font-bold mb-1">
                  {editing ? 'كلمة مرور جديدة (اتركها فارغة للإبقاء)' : 'كلمة المرور *'}
                </label>
                <input
                  type="password"
                  required={!editing}
                  value={form.password}
                  onChange={(e) => setForm({ ...form, password: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl border bg-[#F7F8FA] dark:bg-slate-800"
                />
              </div>
            </div>

            {(!editing || editing.is_primary_admin === 0) && (
              <>
                <div className="flex items-center gap-4">
                  <label className="flex items-center gap-2 font-bold">
                    <input
                      type="checkbox"
                      checked={form.isActive}
                      onChange={(e) => setForm({ ...form, isActive: e.target.checked })}
                    />
                    <span>الحساب مفعل</span>
                  </label>
                </div>

                <div className="border-t pt-3">
                  <div className="font-bold mb-2">صلاحيات الموظف:</div>
                  <div className="grid grid-cols-2 gap-2">
                    {PERMISSION_LABELS.map(([key, label]) => (
                      <label key={key} className="flex items-center gap-2 p-2 rounded-lg bg-[#F7F8FA] dark:bg-slate-800">
                        <input
                          type="checkbox"
                          checked={Boolean(form.permissions[key])}
                          onChange={(e) =>
                            setForm({
                              ...form,
                              permissions: { ...form.permissions, [key]: e.target.checked },
                            })
                          }
                        />
                        <span>{label}</span>
                      </label>
                    ))}
                  </div>
                </div>
              </>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setModalOpen(false)} className="px-4 py-2 rounded-xl border font-bold">إلغاء</button>
              <button type="submit" className="px-4 py-2 rounded-xl bg-[#2563EB] text-white font-bold">حفظ الحساب</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
