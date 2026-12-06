import React, { useCallback, useEffect, useState } from 'react';
import { Plus, Search, Trash2, Printer, CheckCircle2, Ban, ScanBarcode } from 'lucide-react';
import type { PrintInvoicePayload, Product, Supplier, UserSession } from '../types';
import { apiFetch, formatSyp, getPaymentMethodLabel } from '../lib/api';
import { BarcodeScannerModal } from './BarcodeScannerModal';

interface PurchaseLine {
  product: Product;
  qty: number;
  unitCostOrig: number;
  currency: 'SYP' | 'USD';
  discountSyp: number;
}

interface PurchaseRow {
  id: number;
  invoice_number: string;
  supplier_invoice_no: string;
  invoice_date: string;
  supplier_name: string;
  total_syp_minor: number;
  paid_syp_minor: number;
  remaining_syp_minor: number;
  exchange_rate_used?: number;
  payment_method: string;
  is_voided: number;
}

export const PurchasesView: React.FC<{
  user: UserSession;
  todayRate: number;
  onOpenPrint: (payload: PrintInvoicePayload) => void;
}> = ({ user, todayRate, onOpenPrint }) => {
  const isAdmin = user.roleName === 'admin';
  const [tab, setTab] = useState<'new' | 'history'>('new');
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [supplierId, setSupplierId] = useState('');
  const [supplierInvoiceNo, setSupplierInvoiceNo] = useState('');
  const [catalogSearch, setCatalogSearch] = useState('');
  const [catalog, setCatalog] = useState<Product[]>([]);
  const [cart, setCart] = useState<PurchaseLine[]>([]);
  const [discountSyp, setDiscountSyp] = useState('0');
  const [paymentMethod, setPaymentMethod] = useState<'cash' | 'bank' | 'partial' | 'credit'>('cash');
  const [paidSypInput, setPaidSypInput] = useState('0');
  const [dueDays, setDueDays] = useState('14');
  const [notes, setNotes] = useState('');
  const [feedback, setFeedback] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [scannerOpen, setScannerOpen] = useState(false);

  const [history, setHistory] = useState<PurchaseRow[]>([]);
  const [histPage, setHistPage] = useState(1);
  const [histHasMore, setHistHasMore] = useState(false);

  useEffect(() => {
    apiFetch<{ items: Supplier[] }>('/api/suppliers').then((r) => setSuppliers(r.items)).catch(() => {});
  }, []);

  const searchCatalog = useCallback(async () => {
    const p = new URLSearchParams({ limit: '30', page: '1' });
    if (catalogSearch.trim()) p.set('search', catalogSearch.trim());
    const res = await apiFetch<{ items: Product[] }>(`/api/products?${p.toString()}`);
    setCatalog(res.items);
  }, [catalogSearch]);

  useEffect(() => {
    const t = setTimeout(searchCatalog, 220);
    return () => clearTimeout(t);
  }, [searchCatalog]);

  const loadHistory = async (pageNum: number, append: boolean) => {
    const res = await apiFetch<{ items: PurchaseRow[]; hasMore: boolean }>(`/api/purchases?page=${pageNum}&limit=50`);
    setHistory((prev) => (append ? [...prev, ...res.items] : res.items));
    setHistPage(pageNum);
    setHistHasMore(res.hasMore);
  };

  useEffect(() => {
    if (tab === 'history') loadHistory(1, false);
  }, [tab]);

  const addLine = useCallback((p: Product) => {
    setCart((prev) => {
      if (prev.some((x) => x.product.id === p.id)) {
        return prev.map((x) => (x.product.id === p.id ? { ...x, qty: x.qty + 1 } : x));
      }
      return [
        ...prev,
        {
          product: p,
          qty: 1,
          unitCostOrig: p.buy_price_minor / 100,
          currency: p.currency,
          discountSyp: 0,
        },
      ];
    });
  }, []);

  const handleBarcodeLookup = useCallback(
    async (rawCode: string) => {
      const code = rawCode.trim();
      if (!code) return;
      setErrorMsg('');
      try {
        const res = await apiFetch<{
          matchType: 'product' | 'category' | 'none';
          product?: Product;
          category?: { id: number; name: string };
          productsInCategory?: Product[];
        }>(`/api/barcode/lookup?code=${encodeURIComponent(code)}`);

        if (res.matchType === 'product' && res.product) {
          addLine(res.product);
          setFeedback(`تمت إضافة "${res.product.name}" إلى فاتورة المشتريات عبر الباركود.`);
        } else if (res.matchType === 'category' && res.category) {
          setCatalog(res.productsInCategory || []);
          setFeedback(`تم عرض أصناف تصنيف "${res.category.name}" حسب باركود التصنيف.`);
        } else {
          setErrorMsg(`لم يتم العثور على صنف أو تصنيف مطابق للباركود: ${code}`);
        }
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'تعذر البحث عن الباركود.');
      }
    },
    [addLine]
  );

  const hasUnpricedUsdForEmployee = !isAdmin && cart.some((l) => l.currency === 'USD');

  const getLineSypPreview = (l: PurchaseLine) => {
    if (l.currency === 'SYP') return Math.max(0, Math.round(l.qty * l.unitCostOrig - l.discountSyp));
    if (isAdmin && todayRate > 0) return Math.max(0, Math.round(l.qty * l.unitCostOrig * todayRate - l.discountSyp));
    if (typeof l.product.buy_price_syp_minor === 'number' && l.unitCostOrig === l.product.buy_price_minor / 100) {
      return Math.max(0, Math.round(l.qty * (l.product.buy_price_syp_minor / 100) - l.discountSyp));
    }
    return 0;
  };

  const subtotalSyp = cart.reduce((sum, l) => sum + getLineSypPreview(l), 0);

  const totalSyp = Math.max(0, subtotalSyp - (Number(discountSyp) || 0));
  const paidSyp =
    paymentMethod === 'cash' || paymentMethod === 'bank'
      ? totalSyp
      : paymentMethod === 'credit'
      ? 0
      : Math.min(totalSyp, Math.max(0, Number(paidSypInput) || 0));

  const handleSavePurchase = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    if (!supplierId) {
      setErrorMsg('يرجى اختيار المورد أولاً.');
      return;
    }
    if (cart.length === 0) {
      setErrorMsg('أضف صنفاً واحداً على الأقل.');
      return;
    }

    try {
      const res = await apiFetch<{ invoiceId: number; invoiceNumber: string }>('/api/purchases', {
        method: 'POST',
        body: JSON.stringify({
          supplierId: Number(supplierId),
          supplierInvoiceNo,
          items: cart.map((l) => ({
            productId: l.product.id,
            qty: l.qty,
            unitCostMinor: Math.round(l.unitCostOrig * 100),
            currency: l.currency,
            discountSypMinor: Math.round(l.discountSyp * 100),
          })),
          discountSyp: Number(discountSyp) || 0,
          taxSyp: 0,
          paidSyp,
          paymentMethod,
          dueDays: Number(dueDays) || 14,
          notes,
        }),
      });
      setCart([]);
      setSupplierInvoiceNo('');
      setNotes('');
      setFeedback(`تم حفظ فاتورة المشتريات ${res.invoiceNumber} وتحديث المخزون ومتوسط التكلفة.`);
      await openPrint(res.invoiceId);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'فشل حفظ فاتورة المشتريات.');
    }
  };

  const openPrint = async (id: number) => {
    const d = await apiFetch<{
      invoice: {
        id: number;
        invoice_number: string;
        supplier_invoice_no: string;
        invoice_date: string;
        invoice_time: string;
        supplier_name: string;
        supplier_phone?: string;
        supplier_address?: string;
        user_name: string;
        exchange_rate_used: number;
        subtotal_syp_minor: number;
        discount_syp_minor: number;
        tax_syp_minor: number;
        total_syp_minor: number;
        paid_syp_minor: number;
        remaining_syp_minor: number;
        payment_method: string;
        notes?: string;
      };
      items: Array<{
        id: number;
        product_name: string;
        product_code: string;
        qty: number;
        unit: string;
        unit_cost_syp_minor: number;
        discount_syp_minor: number;
        line_total_syp_minor: number;
      }>;
    }>(`/api/purchases/${id}`);

    onOpenPrint({
      kind: 'purchase',
      invoice: {
        ...d.invoice,
        party_name: d.invoice.supplier_name,
        party_phone: d.invoice.supplier_phone,
        party_address: d.invoice.supplier_address,
      },
      items: d.items.map((it) => ({
        id: it.id,
        product_name: it.product_name,
        product_code: it.product_code,
        qty: it.qty,
        unit: it.unit,
        unit_syp_minor: it.unit_cost_syp_minor,
        discount_syp_minor: it.discount_syp_minor,
        line_total_syp_minor: it.line_total_syp_minor,
      })),
    });
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-extrabold">المشتريات وفواتير الشراء</h1>
          <p className="text-xs text-[#7B8494] mt-0.5">
            تحديث الكميات ومتوسط التكلفة المرجح المتحرك وحساب الموردين ضمن معاملة SQLite واحدة
          </p>
        </div>
        <div className="flex items-center gap-1 p-1 bg-white dark:bg-[#171E29] border border-[#E7EAF0] rounded-xl">
          <button
            onClick={() => setTab('new')}
            className={`px-4 py-1.5 rounded-lg text-xs font-bold ${tab === 'new' ? 'bg-[#2563EB] text-white' : 'text-[#7B8494]'}`}
          >
            فاتورة مشتريات جديدة
          </button>
          <button
            onClick={() => setTab('history')}
            className={`px-4 py-1.5 rounded-lg text-xs font-bold ${tab === 'history' ? 'bg-[#2563EB] text-white' : 'text-[#7B8494]'}`}
          >
            سجل المشتريات
          </button>
        </div>
      </div>

      {feedback && (
        <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-bold flex items-center justify-between">
          <span className="flex items-center gap-2"><CheckCircle2 className="w-4 h-4" />{feedback}</span>
          <button onClick={() => setFeedback('')} className="underline">إغلاق</button>
        </div>
      )}
      {errorMsg && (
        <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs font-bold flex items-center justify-between">
          <span>{errorMsg}</span>
          <button onClick={() => setErrorMsg('')} className="underline">إغلاق</button>
        </div>
      )}

      {tab === 'new' ? (
        <form onSubmit={handleSavePurchase} className="grid grid-cols-1 xl:grid-cols-12 gap-5">
          <div className="xl:col-span-4 bg-white dark:bg-[#171E29] border border-[#E7EAF0] dark:border-slate-800 rounded-2xl p-4 space-y-3 h-[560px] flex flex-col">
            <div className="flex items-center gap-2">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-[#7B8494] absolute right-3 top-1/2 -translate-y-1/2" />
                <input
                  value={catalogSearch}
                  onChange={(e) => setCatalogSearch(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && catalogSearch.trim()) {
                      e.preventDefault();
                      handleBarcodeLookup(catalogSearch.trim());
                    }
                  }}
                  placeholder="اختر صنفاً أو امسح الباركود..."
                  className="w-full pr-9 pl-3 py-2 rounded-xl border border-[#E7EAF0] bg-[#F7F8FA] dark:bg-slate-800 text-xs"
                />
              </div>
              <button
                type="button"
                onClick={() => setScannerOpen(true)}
                title="مسح الباركود بالكاميرا أو USB"
                className="p-2 rounded-xl bg-[#EAF2FF] hover:bg-blue-100 text-[#2563EB] shrink-0"
              >
                <ScanBarcode className="w-4 h-4" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto space-y-2">
              {catalog.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => addLine(p)}
                  className="w-full text-right p-2.5 rounded-xl border border-[#E7EAF0] dark:border-slate-800 hover:border-[#2563EB] flex items-center justify-between text-xs"
                >
                  <div>
                    <div className="font-bold">{p.name}</div>
                    <div className="text-[11px] text-[#7B8494]">{p.code} · الحالي: {p.stock_qty}</div>
                  </div>
                  <Plus className="w-4 h-4 text-[#2563EB]" />
                </button>
              ))}
            </div>
          </div>

          <div className="xl:col-span-8 bg-white dark:bg-[#171E29] border border-[#E7EAF0] dark:border-slate-800 rounded-2xl p-5 space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
              <div>
                <label className="block font-bold mb-1">المورد *</label>
                <select
                  required
                  value={supplierId}
                  onChange={(e) => setSupplierId(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-[#E7EAF0] bg-[#F7F8FA] dark:bg-slate-800 font-bold"
                >
                  <option value="">-- اختر المورد --</option>
                  {suppliers.map((s) => (
                    <option key={s.id} value={s.id}>{s.name}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-bold mb-1">رقم فاتورة المورد الأصلي</label>
                <input
                  value={supplierInvoiceNo}
                  onChange={(e) => setSupplierInvoiceNo(e.target.value)}
                  placeholder="اختياري"
                  className="w-full px-3 py-2 rounded-xl border border-[#E7EAF0] bg-[#F7F8FA] dark:bg-slate-800"
                />
              </div>
              <div>
                <label className="block font-bold mb-1">طريقة الدفع</label>
                <select
                  value={paymentMethod}
                  onChange={(e) => setPaymentMethod(e.target.value as typeof paymentMethod)}
                  className="w-full px-3 py-2 rounded-xl border border-[#E7EAF0] bg-[#F7F8FA] dark:bg-slate-800 font-bold"
                >
                  <option value="cash">نقدي من الصندوق</option>
                  <option value="bank">تحويل بنكي</option>
                  <option value="partial">دفع جزئي</option>
                  <option value="credit">آجل على الحساب</option>
                </select>
              </div>
            </div>

            <div className="border border-[#E7EAF0] dark:border-slate-800 rounded-xl overflow-x-auto max-h-64">
              <table className="w-full text-xs">
                <thead className="bg-[#F7F8FA] dark:bg-slate-800 text-[#7B8494]">
                  <tr>
                    <th className="p-2.5 text-right">الصنف</th>
                    <th className="p-2.5 text-center">الكمية</th>
                    <th className="p-2.5 text-center">العملة</th>
                    <th className="p-2.5 text-center">سعر الشراء</th>
                    <th className="p-2.5 text-center">الإجمالي (ل.س)</th>
                    <th className="p-2.5"></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E7EAF0]">
                  {cart.map((l) => {
                    const lineSyp = getLineSypPreview(l);
                    const pendingRateForEmployee = !isAdmin && l.currency === 'USD' && lineSyp === 0;
                    return (
                      <tr key={l.product.id}>
                        <td className="p-2.5 font-bold">{l.product.name}</td>
                        <td className="p-2.5 text-center">
                          <input
                            type="number"
                            min={0.1}
                            step="any"
                            value={l.qty}
                            onChange={(e) => {
                              const q = Math.max(0.1, Number(e.target.value) || 0.1);
                              setCart((p) => p.map((x) => (x.product.id === l.product.id ? { ...x, qty: q } : x)));
                            }}
                            className="w-16 px-2 py-1 text-center rounded-lg border bg-[#F7F8FA] dark:bg-slate-800 tabular-nums"
                          />
                        </td>
                        <td className="p-2.5 text-center">
                          <select
                            value={l.currency}
                            onChange={(e) => {
                              const c = e.target.value as 'SYP' | 'USD';
                              setCart((p) => p.map((x) => (x.product.id === l.product.id ? { ...x, currency: c } : x)));
                            }}
                            className="px-2 py-1 rounded-lg border bg-[#F7F8FA] dark:bg-slate-800"
                          >
                            <option value="SYP">SYP</option>
                            <option value="USD">USD</option>
                          </select>
                        </td>
                        <td className="p-2.5 text-center">
                          <input
                            type="number"
                            min={0}
                            step="0.01"
                            value={l.unitCostOrig}
                            onChange={(e) => {
                              const v = Math.max(0, Number(e.target.value) || 0);
                              setCart((p) => p.map((x) => (x.product.id === l.product.id ? { ...x, unitCostOrig: v } : x)));
                            }}
                            className="w-24 px-2 py-1 text-center rounded-lg border bg-[#F7F8FA] dark:bg-slate-800 tabular-nums"
                          />
                        </td>
                        <td className="p-2.5 text-center font-bold tabular-nums">
                          {pendingRateForEmployee ? (
                            <span className="text-[11px] text-[#7B8494]">يُحسب تلقائياً</span>
                          ) : (
                            lineSyp.toLocaleString('en-US')
                          )}
                        </td>
                        <td className="p-2.5">
                          <button type="button" onClick={() => setCart((p) => p.filter((x) => x.product.id !== l.product.id))} className="text-red-500">
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 text-xs bg-[#F7F8FA] dark:bg-slate-800/50 p-4 rounded-xl">
              <div>
                <label className="block font-bold mb-1">خصم الفاتورة (ل.س)</label>
                <input
                  type="number"
                  min={0}
                  value={discountSyp}
                  onChange={(e) => setDiscountSyp(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border bg-white dark:bg-slate-900 tabular-nums"
                />
              </div>
              {paymentMethod === 'partial' && (
                <div>
                  <label className="block font-bold mb-1">المدفوع للمورد (ل.س)</label>
                  <input
                    type="number"
                    min={0}
                    max={totalSyp}
                    value={paidSypInput}
                    onChange={(e) => setPaidSypInput(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border bg-white dark:bg-slate-900 tabular-nums"
                  />
                </div>
              )}
              <div>
                <label className="block font-bold mb-1">مهلة الاستحقاق (أيام)</label>
                <input
                  type="number"
                  min={1}
                  value={dueDays}
                  onChange={(e) => setDueDays(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border bg-white dark:bg-slate-900 tabular-nums"
                />
              </div>
              <div>
                <label className="block font-bold mb-1">ملاحظات الاستلام</label>
                <input
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border bg-white dark:bg-slate-900"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-4 pt-2">
              <div className="flex items-center gap-6 text-xs">
                {hasUnpricedUsdForEmployee ? (
                  <div className="text-[#7B8494] font-semibold">
                    يتم احتساب القيمة النهائية بالليرة السورية تلقائياً عند الحفظ وفق سعر الصرف المعتمد من المدير.
                  </div>
                ) : (
                  <>
                    <div>
                      <span className="text-[#7B8494]">الإجمالي:</span>{' '}
                      <strong className="text-base tabular-nums">{totalSyp.toLocaleString('en-US')} ل.س</strong>
                    </div>
                    <div>
                      <span className="text-[#7B8494]">المدفوع:</span>{' '}
                      <strong className="text-emerald-600 tabular-nums">{paidSyp.toLocaleString('en-US')} ل.س</strong>
                    </div>
                    <div>
                      <span className="text-[#7B8494]">المتبقي للمورد:</span>{' '}
                      <strong className="text-red-600 tabular-nums">{(totalSyp - paidSyp).toLocaleString('en-US')} ل.س</strong>
                    </div>
                  </>
                )}
              </div>
              <button
                type="submit"
                className="px-6 py-2.5 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-bold"
              >
                ترحيل فاتورة المشتريات
              </button>
            </div>
          </div>
        </form>
      ) : (
        <div className="bg-white dark:bg-[#171E29] border border-[#E7EAF0] dark:border-slate-800 rounded-2xl overflow-hidden">
          <table className="w-full text-xs">
            <thead className="bg-[#F7F8FA] dark:bg-slate-800 text-[#7B8494] border-b border-[#E7EAF0]">
              <tr>
                <th className="p-3 text-right">رقم الفاتورة</th>
                <th className="p-3 text-right">التاريخ</th>
                <th className="p-3 text-right">المورد</th>
                <th className="p-3 text-center">الإجمالي</th>
                <th className="p-3 text-center">المدفوع</th>
                <th className="p-3 text-center">المتبقي</th>
                {isAdmin && <th className="p-3 text-center">سعر الصرف</th>}
                <th className="p-3 text-center">الدفع</th>
                <th className="p-3 text-left">إجراءات</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E7EAF0]">
              {history.length === 0 ? (
                <tr>
                  <td colSpan={isAdmin ? 9 : 8} className="p-10 text-center text-[#7B8494]">لا توجد فواتير مشتريات بعد.</td>
                </tr>
              ) : (
                history.map((h) => (
                  <tr key={h.id} className={h.is_voided ? 'opacity-50 bg-red-50/30' : ''}>
                    <td className="p-3 font-bold tabular-nums">{h.invoice_number}</td>
                    <td className="p-3 tabular-nums">{h.invoice_date}</td>
                    <td className="p-3 font-semibold">{h.supplier_name}</td>
                    <td className="p-3 text-center font-bold tabular-nums">{formatSyp(h.total_syp_minor)}</td>
                    <td className="p-3 text-center text-emerald-600 font-bold tabular-nums">{formatSyp(h.paid_syp_minor)}</td>
                    <td className="p-3 text-center text-red-600 font-bold tabular-nums">{formatSyp(h.remaining_syp_minor)}</td>
                    {isAdmin && (
                      <td className="p-3 text-center text-[#7B8494] tabular-nums">
                        {typeof h.exchange_rate_used === 'number' ? h.exchange_rate_used.toLocaleString('en-US') : '—'}
                      </td>
                    )}
                    <td className="p-3 text-center">{h.is_voided ? 'ملغاة' : getPaymentMethodLabel(h.payment_method)}</td>
                    <td className="p-3 text-left flex justify-end gap-1.5">
                      <button
                        onClick={() => openPrint(h.id)}
                        className="px-2.5 py-1 rounded-lg bg-[#EAF2FF] text-[#2563EB] font-bold flex items-center gap-1"
                      >
                        <Printer className="w-3.5 h-3.5" />
                        <span>معاينة</span>
                      </button>
                      {!h.is_voided && (user.roleName === 'admin' || user.permissions.void_invoices) && (
                        <button
                          onClick={async () => {
                            await apiFetch(`/api/purchases/${h.id}/void`, { method: 'POST', body: JSON.stringify({ reason: 'إلغاء' }) });
                            loadHistory(1, false);
                          }}
                          className="p-1.5 rounded-lg text-red-600 hover:bg-red-50"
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
          {histHasMore && (
            <div className="p-3 text-center border-t">
              <button onClick={() => loadHistory(histPage + 1, true)} className="text-xs font-bold text-[#2563EB]">
                تحميل المزيد
              </button>
            </div>
          )}
        </div>
      )}

      {scannerOpen && (
        <BarcodeScannerModal
          title="مسح باركود الصنف أو التصنيف للمشتريات"
          onDetected={(code) => {
            setScannerOpen(false);
            handleBarcodeLookup(code);
          }}
          onClose={() => setScannerOpen(false)}
        />
      )}
    </div>
  );
};
