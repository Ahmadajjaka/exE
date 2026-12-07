import React, { useEffect, useRef, useState } from 'react';
import {
  Plus,
  RefreshCw,
  Download,
  Upload,
  Trash2,
  Edit3,
  CheckCircle2,
  AlertTriangle,
  ScanBarcode,
  TrendingUp,
  TrendingDown,
  History,
  ShieldCheck,
} from 'lucide-react';
import type { Category, UserSession } from '../types';
import { apiFetch, downloadProtectedFile, formatCurrencyValue } from '../lib/api';
import { BarcodeScannerModal } from './BarcodeScannerModal';

interface ExchangeRatesResponse {
  today: string;
  effectiveRate: number;
  isTodayUpdated: boolean;
  history: Array<{
    id: number;
    rate_date: string;
    usd_to_syp: number;
    notes: string;
    updated_by: string;
    prev_rate: number | null;
    prev_date: string | null;
    diff_from_prev: number;
    days_since_prev: number;
  }>;
  logs: Array<{
    id: number;
    rate_date: string;
    old_rate: number | null;
    new_rate: number;
    notes: string;
    updated_by: string;
    created_at: string;
  }>;
}

export const CategoriesAndRatesView: React.FC<{
  user: UserSession;
  onRateChanged: () => void;
}> = ({ user, onRateChanged }) => {
  const isAdmin = user.roleName === 'admin';
  const [rateData, setRateData] = useState<ExchangeRatesResponse | null>(null);
  const [rateInput, setRateInput] = useState('15000');
  const [rateDate, setRateDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [rateNotes, setRateNotes] = useState('');
  const [rateTab, setRateTab] = useState<'daily' | 'logs'>('daily');
  const [gapFilter, setGapFilter] = useState<'all' | '1' | '2' | '3'>('all');

  const [categories, setCategories] = useState<Category[]>([]);
  const [catName, setCatName] = useState('');
  const [catBarcode, setCatBarcode] = useState('');
  const [catPrice, setCatPrice] = useState('0');
  const [catCurrency, setCatCurrency] = useState<'SYP' | 'USD'>('SYP');
  const [catDesc, setCatDesc] = useState('');
  const [editingId, setEditingId] = useState<number | null>(null);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [msg, setMsg] = useState('');
  const [errMsg, setErrMsg] = useState('');

  const importRef = useRef<HTMLInputElement>(null);

  const loadAll = async () => {
    const catsPromise = apiFetch<Category[]>('/api/categories');
    if (isAdmin) {
      const [rates, cats] = await Promise.all([
        apiFetch<ExchangeRatesResponse>('/api/exchange-rates'),
        catsPromise,
      ]);
      setRateData(rates);
      setRateInput(String(rates.effectiveRate));
      setRateDate((prev) => prev || rates.today);
      setCategories(cats);
    } else {
      const cats = await catsPromise;
      setCategories(cats);
    }
  };

  useEffect(() => {
    loadAll();
  }, [isAdmin]);

  const handleSaveRate = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrMsg('');
    try {
      await apiFetch('/api/exchange-rates', {
        method: 'POST',
        body: JSON.stringify({
          rateDate,
          usdToSyp: Number(rateInput),
          notes: rateNotes,
        }),
      });
      setMsg(`تم تثبيت / تحديث سعر صرف الدولار ليوم ${rateDate} بنجاح (مع عزله عن أرباح الأيام الأخرى).`);
      setRateNotes('');
      await loadAll();
      onRateChanged();
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : 'فشل حفظ سعر الصرف.');
    }
  };

  const handleSaveCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrMsg('');
    const payload = {
      name: catName,
      barcode: catBarcode,
      defaultPrice: Number(catPrice),
      currency: catCurrency,
      description: catDesc,
    };
    try {
      if (editingId) {
        await apiFetch(`/api/categories/${editingId}`, { method: 'PUT', body: JSON.stringify(payload) });
        setMsg(`تم تحديث التصنيف "${catName}" بنجاح.`);
      } else {
        await apiFetch('/api/categories', { method: 'POST', body: JSON.stringify(payload) });
        setMsg(`تمت إضافة التصنيف "${catName}" بنجاح.`);
      }
      setCatName('');
      setCatBarcode('');
      setCatPrice('0');
      setCatDesc('');
      setEditingId(null);
      await loadAll();
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : 'فشل حفظ التصنيف.');
    }
  };

  const handleDeleteCat = async (id: number) => {
    await apiFetch(`/api/categories/${id}`, { method: 'DELETE' });
    await loadAll();
  };

  const handleImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const fd = new FormData();
    fd.append('file', file);
    const res = await apiFetch<{ importedCategories: number; importedProducts: number }>(
      '/api/import/categories-products',
      { method: 'POST', body: fd }
    );
    setMsg(`تم استيراد ${res.importedCategories} تصنيف و ${res.importedProducts} صنف من الملف بنجاح.`);
    await loadAll();
    e.target.value = '';
  };

  const filteredHistory = (rateData?.history || []).filter((h) => {
    if (gapFilter === 'all') return true;
    if (gapFilter === '1') return h.days_since_prev <= 1;
    if (gapFilter === '2') return h.days_since_prev === 2;
    return h.days_since_prev >= 3;
  });

  const existingDayEntry = rateData?.history.find((h) => h.rate_date === rateDate);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-extrabold">
            {isAdmin ? 'التصنيفات وأسعار الصرف اليومية' : 'إدارة التصنيفات والباركود'}
          </h1>
          <p className="text-xs text-[#7B8494] mt-0.5">
            {isAdmin
              ? 'إضافة باركود مباشر للتصنيفات عبر الكاميرا أو USB، وتثبيت سعر الصرف لكل يوم على حدة دون خلط الأرباح'
              : 'إدارة تصنيفات المتجر وربط الباركود بكل تصنيف بسرعة عبر الكاميرا أو قارئ USB'}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => downloadProtectedFile('/api/templates/categories-products?format=xlsx', 'mamo-categories-template.xlsx')}
            className="px-3.5 py-2 rounded-xl bg-white dark:bg-[#171E29] border border-[#E7EAF0] dark:border-slate-700 text-xs font-bold flex items-center gap-1.5"
          >
            <Download className="w-3.5 h-3.5 text-[#2563EB]" />
            <span>تنزيل قالب Excel</span>
          </button>
          <button
            onClick={() => downloadProtectedFile('/api/templates/categories-products?format=csv', 'mamo-categories-template.csv')}
            className="px-3.5 py-2 rounded-xl bg-white dark:bg-[#171E29] border border-[#E7EAF0] dark:border-slate-700 text-xs font-bold flex items-center gap-1.5"
          >
            <Download className="w-3.5 h-3.5" />
            <span>قالب CSV</span>
          </button>
          <button
            onClick={() => importRef.current?.click()}
            className="px-4 py-2 rounded-xl bg-[#2563EB] text-white text-xs font-bold flex items-center gap-1.5"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>استيراد Excel / CSV</span>
          </button>
          <input ref={importRef} type="file" accept=".xlsx,.xls,.csv" onChange={handleImport} className="hidden" />
        </div>
      </div>

      {msg && (
        <div className="p-3 rounded-xl bg-[#EAF2FF] border border-[#2563EB]/30 text-[#2563EB] text-xs font-bold flex justify-between">
          <span>{msg}</span>
          <button onClick={() => setMsg('')} className="underline">إغلاق</button>
        </div>
      )}
      {errMsg && (
        <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs font-bold flex justify-between">
          <span>{errMsg}</span>
          <button onClick={() => setErrMsg('')} className="underline">إغلاق</button>
        </div>
      )}

      <div className={`grid grid-cols-1 ${isAdmin ? 'lg:grid-cols-2' : ''} gap-6`}>
        {/* Daily Exchange Rate & Multi-Day Log Card (Manager Only) */}
        {isAdmin && (
          <div className="bg-white dark:bg-[#171E29] border border-[#E7EAF0] dark:border-slate-800 rounded-2xl p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-bold flex items-center gap-1.5">
                  <ShieldCheck className="w-4 h-4 text-[#2563EB]" />
                  <span>سعر تصريف الدولار اليومي (للمدير فقط)</span>
                </h2>
                <p className="text-[11px] text-[#7B8494]">
                  المبيعات والمشتريات والأرباح تُحسب حصراً وفق سعر الصرف المحدد لنفس تاريخ العملية.
                </p>
              </div>
              {rateData?.isTodayUpdated ? (
                <span className="text-xs font-bold text-emerald-600 flex items-center gap-1 shrink-0">
                  <CheckCircle2 className="w-4 h-4" />
                  <span>محدث لليوم</span>
                </span>
              ) : (
                <span className="text-xs font-bold text-amber-600 flex items-center gap-1 shrink-0">
                  <AlertTriangle className="w-4 h-4" />
                  <span>غير محدث لليوم</span>
                </span>
              )}
            </div>

            <form onSubmit={handleSaveRate} className="space-y-2.5 text-xs bg-[#F7F8FA] dark:bg-slate-800/60 p-3.5 rounded-xl border border-[#E7EAF0] dark:border-slate-700">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <div>
                  <label className="block font-bold mb-1">التاريخ</label>
                  <input
                    type="date"
                    required
                    value={rateDate}
                    onChange={(e) => {
                      const d = e.target.value;
                      setRateDate(d);
                      const found = rateData?.history.find((x) => x.rate_date === d);
                      if (found) setRateInput(String(found.usd_to_syp));
                    }}
                    className="w-full px-3 py-2 rounded-xl border border-[#E7EAF0] dark:border-slate-700 bg-white dark:bg-slate-900 tabular-nums"
                  />
                </div>
                <div>
                  <label className="block font-bold mb-1">قيمة 1 دولار (ل.س)</label>
                  <input
                    type="number"
                    required
                    min={1}
                    value={rateInput}
                    onChange={(e) => setRateInput(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-[#E7EAF0] dark:border-slate-700 bg-white dark:bg-slate-900 font-bold tabular-nums"
                  />
                </div>
                <div className="flex items-end">
                  <button
                    type="submit"
                    className="w-full py-2 px-4 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white font-bold flex items-center justify-center gap-1.5"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>{existingDayEntry ? 'تعديل سعر نفس اليوم' : 'اعتماد سعر اليوم'}</span>
                  </button>
                </div>
              </div>
              <input
                value={rateNotes}
                onChange={(e) => setRateNotes(e.target.value)}
                placeholder="ملاحظة التغيير (اختياري — مثال: تحديث منتصف النهار)"
                className="w-full px-3 py-1.5 rounded-xl border border-[#E7EAF0] dark:border-slate-700 bg-white dark:bg-slate-900"
              />
            </form>

            {/* Rate History Tabs & Gap Filter */}
            <div className="border-t border-[#E7EAF0] dark:border-slate-800 pt-3 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-1 p-1 bg-[#F7F8FA] dark:bg-slate-800 rounded-xl">
                  <button
                    type="button"
                    onClick={() => setRateTab('daily')}
                    className={`px-3 py-1 rounded-lg font-bold ${rateTab === 'daily' ? 'bg-[#2563EB] text-white' : 'text-[#7B8494]'}`}
                  >
                    الأسعار حسب اليوم
                  </button>
                  <button
                    type="button"
                    onClick={() => setRateTab('logs')}
                    className={`px-3 py-1 rounded-lg font-bold flex items-center gap-1 ${rateTab === 'logs' ? 'bg-[#2563EB] text-white' : 'text-[#7B8494]'}`}
                  >
                    <History className="w-3 h-3" />
                    <span>سجل تغييرات الصرف</span>
                  </button>
                </div>

                {rateTab === 'daily' && (
                  <div className="flex items-center gap-1">
                    {[
                      { k: 'all', l: 'الكل' },
                      { k: '1', l: 'يوم بيوم' },
                      { k: '2', l: 'يومين' },
                      { k: '3', l: '3 أيام+' },
                    ].map((f) => (
                      <button
                        key={f.k}
                        type="button"
                        onClick={() => setGapFilter(f.k as typeof gapFilter)}
                        className={`px-2.5 py-1 rounded-lg font-bold text-[11px] border ${
                          gapFilter === f.k
                            ? 'bg-[#EAF2FF] border-[#2563EB] text-[#2563EB]'
                            : 'border-[#E7EAF0] text-[#7B8494]'
                        }`}
                      >
                        {f.l}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {rateTab === 'daily' ? (
                <div className="max-h-60 overflow-y-auto divide-y divide-[#E7EAF0] dark:divide-slate-800 text-xs">
                  {filteredHistory.length === 0 ? (
                    <div className="py-6 text-center text-[#7B8494]">لم يتم تسجيل أسعار صرف مطابقة بعد.</div>
                  ) : (
                    filteredHistory.map((h) => (
                      <div key={h.id} className="py-2.5 flex items-center justify-between gap-2">
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="font-bold tabular-nums">{h.rate_date}</span>
                            {h.prev_date && (
                              <span className="text-[11px] text-[#7B8494]">
                                (بعد {h.days_since_prev === 1 ? 'يوم واحد' : h.days_since_prev === 2 ? 'يومين' : `${h.days_since_prev} أيام`})
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-[#7B8494]">
                            بواسطة {h.updated_by} {h.notes ? `· ${h.notes}` : ''}
                          </div>
                        </div>

                        <div className="flex items-center gap-3 shrink-0">
                          {h.prev_rate !== null && h.diff_from_prev !== 0 && (
                            <span
                              className={`text-[11px] font-bold tabular-nums flex items-center gap-0.5 ${
                                h.diff_from_prev > 0 ? 'text-red-600' : 'text-emerald-600'
                              }`}
                            >
                              {h.diff_from_prev > 0 ? <TrendingUp className="w-3 h-3" /> : <TrendingDown className="w-3 h-3" />}
                              {h.diff_from_prev > 0 ? `+${h.diff_from_prev.toLocaleString('en-US')}` : h.diff_from_prev.toLocaleString('en-US')}
                            </span>
                          )}
                          <span className="font-extrabold text-[#2563EB] tabular-nums">
                            1$ = {h.usd_to_syp.toLocaleString('en-US')} ل.س
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              setRateDate(h.rate_date);
                              setRateInput(String(h.usd_to_syp));
                              setRateNotes(h.notes || '');
                            }}
                            title="تعديل سعر هذا اليوم"
                            className="p-1 rounded-lg hover:bg-[#EAF2FF] text-[#7B8494] hover:text-[#2563EB]"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              ) : (
                <div className="max-h-60 overflow-y-auto divide-y divide-[#E7EAF0] dark:divide-slate-800 text-xs">
                  {!rateData || rateData.logs.length === 0 ? (
                    <div className="py-6 text-center text-[#7B8494]">لا توجد تعديلات مسجلة في سجل الصرف بعد.</div>
                  ) : (
                    rateData.logs.map((log) => (
                      <div key={log.id} className="py-2.5 flex items-center justify-between gap-2">
                        <div>
                          <div className="font-bold">
                            تاريخ السعر: <span className="tabular-nums">{log.rate_date}</span>
                          </div>
                          <div className="text-[11px] text-[#7B8494]">
                            {log.created_at.slice(0, 16).replace('T', ' ')} · {log.updated_by} {log.notes ? `· ${log.notes}` : ''}
                          </div>
                        </div>
                        <div className="text-left tabular-nums font-bold">
                          {log.old_rate !== null ? (
                            <span>
                              <span className="text-[#7B8494] line-through ml-1">{log.old_rate.toLocaleString('en-US')}</span>
                              ← <span className="text-[#2563EB] font-extrabold">{log.new_rate.toLocaleString('en-US')} ل.س</span>
                            </span>
                          ) : (
                            <span className="text-[#2563EB] font-extrabold">{log.new_rate.toLocaleString('en-US')} ل.س</span>
                          )}
                        </div>
                      </div>
                    ))
                  )}
                </div>
              )}
            </div>
          </div>
        )}

        {/* Categories Manager with Direct Barcode Scanner */}
        <div className="bg-white dark:bg-[#171E29] border border-[#E7EAF0] dark:border-slate-800 rounded-2xl p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-bold">{editingId ? 'تعديل التصنيف' : 'إضافة تصنيف جديد'}</h2>
            {editingId && (
              <button
                type="button"
                onClick={() => {
                  setEditingId(null);
                  setCatName('');
                  setCatBarcode('');
                  setCatPrice('0');
                  setCatDesc('');
                }}
                className="text-xs font-bold text-[#7B8494] underline"
              >
                إلغاء التعديل
              </button>
            )}
          </div>

          <form onSubmit={handleSaveCategory} className="grid grid-cols-1 sm:grid-cols-4 gap-2.5 text-xs">
            <input
              required
              value={catName}
              onChange={(e) => setCatName(e.target.value)}
              placeholder="اسم التصنيف *"
              className="sm:col-span-2 px-3 py-2 rounded-xl border border-[#E7EAF0] dark:border-slate-700 bg-[#F7F8FA] dark:bg-slate-800"
            />
            <input
              type="number"
              step="0.01"
              value={catPrice}
              onChange={(e) => setCatPrice(e.target.value)}
              placeholder="السعر الافتراضي"
              className="px-3 py-2 rounded-xl border border-[#E7EAF0] dark:border-slate-700 bg-[#F7F8FA] dark:bg-slate-800 tabular-nums"
            />
            <select
              value={catCurrency}
              onChange={(e) => setCatCurrency(e.target.value as 'SYP' | 'USD')}
              className="px-3 py-2 rounded-xl border border-[#E7EAF0] dark:border-slate-700 bg-[#F7F8FA] dark:bg-slate-800"
            >
              <option value="SYP">ل.س</option>
              <option value="USD">USD</option>
            </select>

            {/* Category Barcode Input + Camera/USB Scanner Button */}
            <div className="sm:col-span-2 flex items-center gap-1.5">
              <input
                value={catBarcode}
                onChange={(e) => setCatBarcode(e.target.value)}
                placeholder="باركود التصنيف (أو امسح بالكاميرا / USB)"
                className="flex-1 px-3 py-2 rounded-xl border border-[#E7EAF0] dark:border-slate-700 bg-[#F7F8FA] dark:bg-slate-800 tabular-nums"
              />
              <button
                type="button"
                onClick={() => setScannerOpen(true)}
                title="مسح باركود بالكاميرا أو قارئ USB لإضافته للتصنيف مباشرة"
                className="px-3 py-2 rounded-xl bg-[#EAF2FF] hover:bg-blue-100 text-[#2563EB] font-bold flex items-center gap-1 shrink-0"
              >
                <ScanBarcode className="w-4 h-4" />
                <span>مسح</span>
              </button>
            </div>

            <input
              value={catDesc}
              onChange={(e) => setCatDesc(e.target.value)}
              placeholder="وصف مختصر (اختياري)"
              className="px-3 py-2 rounded-xl border border-[#E7EAF0] dark:border-slate-700 bg-[#F7F8FA] dark:bg-slate-800"
            />
            <button
              type="submit"
              className="py-2 px-3 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white font-bold flex items-center justify-center gap-1"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{editingId ? 'تحديث' : 'إضافة'}</span>
            </button>
          </form>

          <div className="border-t border-[#E7EAF0] dark:border-slate-800 pt-3 max-h-72 overflow-y-auto divide-y divide-[#E7EAF0] dark:divide-slate-800 text-xs">
            {categories.length === 0 ? (
              <div className="py-8 text-center text-[#7B8494]">لا توجد تصنيفات بعد.</div>
            ) : (
              categories.map((c) => (
                <div key={c.id} className="py-2.5 flex items-center justify-between gap-2">
                  <div>
                    <div className="font-bold flex items-center gap-2">
                      <span>{c.name}</span>
                      {c.barcode && (
                        <span className="text-[10px] font-bold text-[#2563EB] bg-[#EAF2FF] px-2 py-0.5 rounded-md tabular-nums">
                          باركود: {c.barcode}
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-[#7B8494]">
                      عدد الأصناف: {c.product_count} · السعر الافتراضي: {formatCurrencyValue(c.default_price_minor, c.currency)}
                    </div>
                  </div>
                  <div className="flex items-center gap-1">
                    <button
                      onClick={() => {
                        setEditingId(c.id);
                        setCatName(c.name);
                        setCatBarcode(c.barcode || '');
                        setCatPrice(String(c.default_price_minor / 100));
                        setCatCurrency(c.currency);
                        setCatDesc(c.description || '');
                      }}
                      className="p-1.5 rounded-lg hover:bg-[#F7F8FA] dark:hover:bg-[#141D36] text-[#7B8494] hover:text-[#2563EB]"
                    >
                      <Edit3 className="w-4 h-4" />
                    </button>
                    <button
                      onClick={() => handleDeleteCat(c.id)}
                      className="p-1.5 rounded-lg hover:bg-[#F7F8FA] dark:hover:bg-[#141D36] text-[#7B8494] hover:text-red-600"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {scannerOpen && (
        <BarcodeScannerModal
          title="مسح باركود للتصنيف"
          subtitle="وجّه الكاميرا أو مرّر قارئ الباركود USB لإدراج الرمز في حقل باركود التصنيف مباشرة."
          onDetected={(code) => {
            setCatBarcode(code);
            setScannerOpen(false);
          }}
          onClose={() => setScannerOpen(false)}
        />
      )}
    </div>
  );
};
