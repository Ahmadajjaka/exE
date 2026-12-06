import React, { useCallback, useEffect, useState } from 'react';
import {
  Plus,
  Search,
  Trash2,
  Printer,
  UserPlus,
  CheckCircle2,
  ShoppingBag,
  Ban,
  ScanBarcode,
} from 'lucide-react';
import type { Category, Customer, PrintInvoicePayload, Product, UserSession } from '../types';
import { apiFetch, formatSyp, getPaymentMethodLabel } from '../lib/api';
import { BarcodeScannerModal } from './BarcodeScannerModal';

interface CartLine {
  product: Product;
  qty: number;
  unitPriceSyp: number;
  costUnitSyp: number;
  discountSyp: number;
}

interface SalesInvoiceRow {
  id: number;
  invoice_number: string;
  invoice_date: string;
  invoice_time: string;
  customer_name: string;
  total_syp_minor: number;
  paid_syp_minor: number;
  remaining_syp_minor: number;
  total_profit_syp_minor?: number;
  realized_profit_syp_minor?: number;
  exchange_rate_used?: number;
  payment_method: string;
  payment_status: string;
  is_voided: number;
}

export const SalesPosView: React.FC<{
  user: UserSession;
  todayRate: number;
  onOpenPrint: (payload: PrintInvoicePayload) => void;
}> = ({ user, todayRate, onOpenPrint }) => {
  const isAdmin = user.roleName === 'admin';
  const [tab, setTab] = useState<'pos' | 'history'>('pos');
  const [categories, setCategories] = useState<Category[]>([]);
  const [selectedCat, setSelectedCat] = useState<string>('');
  const [catalogSearch, setCatalogSearch] = useState('');
  const [catalog, setCatalog] = useState<Product[]>([]);
  const [catalogPage, setCatalogPage] = useState(1);
  const [catalogHasMore, setCatalogHasMore] = useState(false);

  const [customers, setCustomers] = useState<Customer[]>([]);
  const [selectedCustomerId, setSelectedCustomerId] = useState<string>('');
  const [cart, setCart] = useState<CartLine[]>([]);
  const [invoiceDiscountSyp, setInvoiceDiscountSyp] = useState('0');
  const [paymentMethod, setPaymentMethod] = useState<'cash' | 'bank' | 'partial' | 'credit'>('cash');
  const [paidSypInput, setPaidSypInput] = useState('0');
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [scannerOpen, setScannerOpen] = useState(false);

  // Mandatory Customer Guard Modal for credit/partial invoices
  const [customerGuardOpen, setCustomerGuardOpen] = useState(false);
  const [quickCustName, setQuickCustName] = useState('');
  const [quickCustPhone, setQuickCustPhone] = useState('');
  const [quickCustAddress, setQuickCustAddress] = useState('');

  // Invoice History State (Progressive Loading)
  const [invoices, setInvoices] = useState<SalesInvoiceRow[]>([]);
  const [invPage, setInvPage] = useState(1);
  const [invTotal, setInvTotal] = useState(0);
  const [invHasMore, setInvHasMore] = useState(false);
  const [invSearch, setInvSearch] = useState('');

  useEffect(() => {
    apiFetch<Category[]>('/api/categories').then(setCategories).catch(() => {});
    apiFetch<{ items: Customer[] }>('/api/customers?limit=100')
      .then((res) => setCustomers(res.items))
      .catch(() => {});
  }, []);

  const loadCatalog = useCallback(
    async (pageNum: number, append: boolean) => {
      const p = new URLSearchParams({ page: String(pageNum), limit: '40' });
      if (catalogSearch.trim()) p.set('search', catalogSearch.trim());
      if (selectedCat) p.set('categoryId', selectedCat);
      const res = await apiFetch<{ items: Product[]; hasMore: boolean }>(`/api/products?${p.toString()}`);
      setCatalog((prev) => (append ? [...prev, ...res.items] : res.items));
      setCatalogPage(pageNum);
      setCatalogHasMore(res.hasMore);
    },
    [catalogSearch, selectedCat]
  );

  useEffect(() => {
    const t = setTimeout(() => loadCatalog(1, false), 200);
    return () => clearTimeout(t);
  }, [loadCatalog]);

  const loadHistory = useCallback(
    async (pageNum: number, append: boolean) => {
      const p = new URLSearchParams({ page: String(pageNum), limit: '50' });
      if (invSearch.trim()) p.set('search', invSearch.trim());
      const res = await apiFetch<{ items: SalesInvoiceRow[]; total: number; hasMore: boolean }>(
        `/api/sales?${p.toString()}`
      );
      setInvoices((prev) => (append ? [...prev, ...res.items] : res.items));
      setInvPage(pageNum);
      setInvTotal(res.total);
      setInvHasMore(res.hasMore);
    },
    [invSearch]
  );

  useEffect(() => {
    if (tab === 'history') {
      const t = setTimeout(() => loadHistory(1, false), 220);
      return () => clearTimeout(t);
    }
  }, [tab, loadHistory]);

  const getProductSellSyp = useCallback(
    (product: Product) => {
      if (typeof product.sell_price_syp_minor === 'number' && product.sell_price_syp_minor > 0) {
        return Math.round(product.sell_price_syp_minor / 100);
      }
      return product.currency === 'USD'
        ? Math.round((product.sell_price_minor / 100) * (todayRate || 0))
        : Math.round(product.sell_price_minor / 100);
    },
    [todayRate]
  );

  const addToCart = useCallback(
    (product: Product) => {
      if (product.stock_qty <= 0) {
        setErrorMsg(`الصنف "${product.name}" نفد من المخزون.`);
        return;
      }
      setErrorMsg('');
      const unitSellSyp = getProductSellSyp(product);
      const unitCostSyp =
        product.cost_avg_syp_minor > 0
          ? Math.round(product.cost_avg_syp_minor / 100)
          : typeof product.buy_price_syp_minor === 'number'
          ? Math.round(product.buy_price_syp_minor / 100)
          : product.currency === 'USD'
          ? Math.round((product.buy_price_minor / 100) * (todayRate || 0))
          : Math.round(product.buy_price_minor / 100);

      setCart((prev) => {
        const existing = prev.find((l) => l.product.id === product.id);
        if (existing) {
          if (existing.qty + 1 > product.stock_qty) {
            setErrorMsg(`الكمية المتوفرة من "${product.name}" هي ${product.stock_qty} فقط.`);
            return prev;
          }
          return prev.map((l) => (l.product.id === product.id ? { ...l, qty: l.qty + 1 } : l));
        }
        return [...prev, { product, qty: 1, unitPriceSyp: unitSellSyp, costUnitSyp: unitCostSyp, discountSyp: 0 }];
      });
    },
    [getProductSellSyp, todayRate]
  );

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
        }>(`/api/barcode/lookup?code=${encodeURIComponent(code)}`);

        if (res.matchType === 'product' && res.product) {
          addToCart(res.product);
          setFeedback(`تمت إضافة الصنف "${res.product.name}" عبر الباركود (${code}).`);
        } else if (res.matchType === 'category' && res.category) {
          setSelectedCat(String(res.category.id));
          setCatalogSearch('');
          setFeedback(`تمت تصفية تصنيف "${res.category.name}" عبر باركود التصنيف (${code}).`);
        } else {
          setErrorMsg(`لم يتم العثور على صنف أو تصنيف مطابق للباركود: ${code}`);
        }
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'تعذر البحث عن الباركود.');
      }
    },
    [addToCart]
  );

  // Global USB barcode scanner wedge listener while on POS tab
  useEffect(() => {
    if (tab !== 'pos' || scannerOpen || customerGuardOpen) return;
    let buffer = '';
    let lastTime = 0;

    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) {
        return;
      }
      const now = Date.now();
      if (now - lastTime > 120) buffer = '';
      lastTime = now;

      if (e.key === 'Enter') {
        if (buffer.trim().length >= 3) {
          e.preventDefault();
          handleBarcodeLookup(buffer.trim());
        }
        buffer = '';
      } else if (e.key.length === 1) {
        buffer += e.key;
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [tab, scannerOpen, customerGuardOpen, handleBarcodeLookup]);

  const subtotalSyp = cart.reduce(
    (sum, l) => sum + Math.max(0, Math.round(l.qty * l.unitPriceSyp - l.discountSyp)),
    0
  );
  const discVal = Math.max(0, Number(invoiceDiscountSyp) || 0);
  const grandTotalSyp = Math.max(0, subtotalSyp - discVal);
  const totalCostSyp = cart.reduce((sum, l) => sum + Math.round(l.qty * l.costUnitSyp), 0);
  const totalProfitSyp = grandTotalSyp - totalCostSyp;

  const effectivePaidSyp =
    paymentMethod === 'cash' || paymentMethod === 'bank'
      ? grandTotalSyp
      : paymentMethod === 'credit'
      ? 0
      : Math.min(grandTotalSyp, Math.max(0, Number(paidSypInput) || 0));
  const remainingSyp = Math.max(0, grandTotalSyp - effectivePaidSyp);
  const realizedProfitPreview =
    grandTotalSyp > 0 ? Math.round((totalProfitSyp * effectivePaidSyp) / grandTotalSyp) : 0;

  const openInvoicePrint = async (invoiceId: number) => {
    const detail = await apiFetch<{
      invoice: {
        id: number;
        invoice_number: string;
        invoice_date: string;
        invoice_time: string;
        customer_name: string;
        customer_phone?: string;
        customer_address?: string;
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
        unit_price_syp_minor: number;
        discount_syp_minor: number;
        line_total_syp_minor: number;
      }>;
    }>(`/api/sales/${invoiceId}`);

    onOpenPrint({
      kind: 'sales',
      invoice: {
        ...detail.invoice,
        party_name: detail.invoice.customer_name,
        party_phone: detail.invoice.customer_phone,
        party_address: detail.invoice.customer_address,
      },
      items: detail.items.map((it) => ({
        id: it.id,
        product_name: it.product_name,
        product_code: it.product_code,
        qty: it.qty,
        unit: it.unit,
        unit_syp_minor: it.unit_price_syp_minor,
        discount_syp_minor: it.discount_syp_minor,
        line_total_syp_minor: it.line_total_syp_minor,
      })),
    });
  };

  const submitSale = async (overrideCustomerId?: number) => {
    setErrorMsg('');
    if (cart.length === 0) {
      setErrorMsg('أضف صنفاً واحداً على الأقل إلى الفاتورة.');
      return;
    }

    const custId = overrideCustomerId ?? (selectedCustomerId ? Number(selectedCustomerId) : null);

    // Mandatory Customer Guard if remaining debt > 0!
    if (remainingSyp > 0 && !custId) {
      setCustomerGuardOpen(true);
      return;
    }

    setSubmitting(true);
    try {
      const res = await apiFetch<{ invoiceId: number; invoiceNumber: string }>('/api/sales', {
        method: 'POST',
        body: JSON.stringify({
          customerId: custId,
          items: cart.map((l) => ({
            productId: l.product.id,
            qty: l.qty,
            unitPriceSypMinor: Math.round(l.unitPriceSyp * 100),
            discountSypMinor: Math.round(l.discountSyp * 100),
          })),
          discountSyp: discVal,
          taxSyp: 0,
          paidSyp: effectivePaidSyp,
          paymentMethod,
          notes,
        }),
      });

      setCart([]);
      setInvoiceDiscountSyp('0');
      setPaidSypInput('0');
      setNotes('');
      setFeedback(`تم ترحيل فاتورة المبيعات رقم ${res.invoiceNumber} بنجاح.`);
      loadCatalog(1, false);
      await openInvoicePrint(res.invoiceId);
    } catch (err) {
      const e = err as Error & { code?: string };
      if (e.code === 'CUSTOMER_REQUIRED_FOR_CREDIT') {
        setCustomerGuardOpen(true);
      } else {
        setErrorMsg(e.message);
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleQuickCreateCustomerAndFinish = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!quickCustName.trim()) return;
    const created = await apiFetch<{ id: number; name: string; phone: string; address: string }>('/api/customers', {
      method: 'POST',
      body: JSON.stringify({
        name: quickCustName.trim(),
        phone: quickCustPhone.trim(),
        address: quickCustAddress.trim(),
      }),
    });
    setCustomers((prev) => [
      {
        id: created.id,
        name: created.name,
        phone: created.phone,
        address: created.address,
        notes: '',
        total_purchases_syp_minor: 0,
        total_paid_syp_minor: 0,
        remaining_debt_syp_minor: 0,
      },
      ...prev,
    ]);
    setSelectedCustomerId(String(created.id));
    setCustomerGuardOpen(false);
    setQuickCustName('');
    setQuickCustPhone('');
    setQuickCustAddress('');
    await submitSale(created.id);
  };

  const handleVoidInvoice = async (inv: SalesInvoiceRow) => {
    await apiFetch(`/api/sales/${inv.id}/void`, {
      method: 'POST',
      body: JSON.stringify({ reason: 'إلغاء فاتورة بقرار إداري' }),
    });
    loadHistory(1, false);
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-extrabold">المبيعات وفواتير البيع</h1>
          <p className="text-xs text-[#7B8494] mt-0.5">
            إضافة أصناف من عدة تصنيفات في فاتورة واحدة، حساب الربح المحقق بدقة، وإلزام تسجيل العميل عند البيع الآجل
          </p>
        </div>
        <div className="flex items-center gap-1 p-1 bg-white dark:bg-[#171E29] border border-[#E7EAF0] dark:border-slate-800 rounded-xl">
          <button
            onClick={() => setTab('pos')}
            className={`px-4 py-1.5 rounded-lg text-xs font-bold transition-colors ${
              tab === 'pos' ? 'bg-[#2563EB] text-white' : 'text-[#7B8494] hover:text-[#202938]'
            }`}
          >
            فاتورة مبيعات جديدة
          </button>
          <button
            onClick={() => setTab('history')}
            className={`px-4 py-1.5 rounded-lg text-xs font-bold transition-colors ${
              tab === 'history' ? 'bg-[#2563EB] text-white' : 'text-[#7B8494] hover:text-[#202938]'
            }`}
          >
            سجل الفواتير ({invTotal.toLocaleString('en-US')})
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

      {tab === 'pos' ? (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
          {/* Right Panel: Multi-Category Product Picker */}
          <div className="xl:col-span-5 bg-white dark:bg-[#171E29] border border-[#E7EAF0] dark:border-slate-800 rounded-2xl p-4 flex flex-col gap-3 h-[640px]">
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
                  placeholder="ابحث بالاسم أو الكود أو امسح الباركود + Enter..."
                  className="w-full pr-9 pl-3 py-2 rounded-xl border border-[#E7EAF0] dark:border-slate-700 bg-[#F7F8FA] dark:bg-slate-800 text-xs"
                />
              </div>
              <button
                type="button"
                onClick={() => setScannerOpen(true)}
                title="مسح الباركود بالكاميرا أو قارئ USB"
                className="px-3 py-2 rounded-xl bg-[#EAF2FF] hover:bg-blue-100 text-[#2563EB] text-xs font-bold flex items-center gap-1.5 shrink-0"
              >
                <ScanBarcode className="w-4 h-4" />
                <span className="hidden sm:inline">باركود</span>
              </button>
            </div>

            {/* Category Multi-Filter Pills */}
            <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
              <button
                onClick={() => setSelectedCat('')}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold whitespace-nowrap shrink-0 transition-colors ${
                  selectedCat === '' ? 'bg-[#2563EB] text-white' : 'bg-[#F7F8FA] dark:bg-slate-800 text-[#7B8494]'
                }`}
              >
                كل التصنيفات
              </button>
              {categories.map((c) => (
                <button
                  key={c.id}
                  onClick={() => setSelectedCat(String(c.id))}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold whitespace-nowrap shrink-0 transition-colors ${
                    selectedCat === String(c.id)
                      ? 'bg-[#2563EB] text-white'
                      : 'bg-[#F7F8FA] dark:bg-slate-800 text-[#7B8494]'
                  }`}
                >
                  {c.name}
                </button>
              ))}
            </div>

            {/* Product Grid */}
            <div className="flex-1 overflow-y-auto space-y-2 pr-0.5">
              {catalog.length === 0 ? (
                <div className="py-12 text-center text-xs text-[#7B8494]">
                  لا توجد أصناف متاحة في هذا التصنيف.
                </div>
              ) : (
                catalog.map((p) => {
                  const sypPrice = getProductSellSyp(p);
                  const isLow = p.stock_qty <= p.min_stock_alert;
                  return (
                    <button
                      key={p.id}
                      onClick={() => addToCart(p)}
                      className={`w-full text-right p-3 rounded-xl border transition-all flex items-center justify-between gap-2 ${
                        isLow
                          ? 'border-red-200 bg-red-50/40 hover:bg-red-50'
                          : 'border-[#E7EAF0] dark:border-slate-800 bg-[#F7F8FA]/60 dark:bg-slate-800/50 hover:border-[#2563EB]'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-bold truncate">{p.name}</div>
                        <div className="text-[11px] text-[#7B8494] mt-0.5">
                          {p.category_name} · {p.code} · المتوفر:{' '}
                          <span className={isLow ? 'text-red-600 font-bold' : 'font-semibold'}>
                            {p.stock_qty} {p.unit}
                          </span>
                        </div>
                      </div>
                      <div className="text-left shrink-0">
                        <div className="text-xs font-extrabold text-[#2563EB] tabular-nums">
                          {sypPrice.toLocaleString('en-US')} ل.س
                        </div>
                        <div className="text-[10px] text-[#7B8494]">+ إدراج</div>
                      </div>
                    </button>
                  );
                })
              )}
              {catalogHasMore && (
                <button
                  onClick={() => loadCatalog(catalogPage + 1, true)}
                  className="w-full py-2 rounded-xl border border-[#E7EAF0] text-xs font-bold text-[#2563EB]"
                >
                  تحميل أصناف إضافية...
                </button>
              )}
            </div>
          </div>

          {/* Left Panel: Active Invoice Cart & Totals */}
          <div className="xl:col-span-7 bg-white dark:bg-[#171E29] border border-[#E7EAF0] dark:border-slate-800 rounded-2xl p-5 flex flex-col justify-between gap-4">
            <div className="space-y-4">
              {/* Customer Selection */}
              <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[#E7EAF0] dark:border-slate-800">
                <div className="flex-1 min-w-52">
                  <label className="block text-[11px] font-bold text-[#7B8494] mb-1">العميل</label>
                  <select
                    value={selectedCustomerId}
                    onChange={(e) => setSelectedCustomerId(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-[#E7EAF0] dark:border-slate-700 bg-[#F7F8FA] dark:bg-slate-800 text-xs font-bold"
                  >
                    <option value="">عميل نقدي (بدون حساب آجل)</option>
                    {customers.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name} {c.phone ? `(${c.phone})` : ''}
                      </option>
                    ))}
                  </select>
                </div>
                <button
                  type="button"
                  onClick={() => setCustomerGuardOpen(true)}
                  className="mt-4 px-3 py-2 rounded-xl bg-[#EAF2FF] text-[#2563EB] text-xs font-bold flex items-center gap-1.5"
                >
                  <UserPlus className="w-3.5 h-3.5" />
                  <span>عميل جديد</span>
                </button>
              </div>

              {/* Cart Lines */}
              <div className="max-h-72 overflow-y-auto border border-[#E7EAF0] dark:border-slate-800 rounded-xl">
                <table className="w-full text-xs">
                  <thead className="bg-[#F7F8FA] dark:bg-slate-800 text-[#7B8494] border-b border-[#E7EAF0] dark:border-slate-800">
                    <tr>
                      <th className="p-2.5 text-right">الصنف</th>
                      <th className="p-2.5 text-center">الكمية</th>
                      <th className="p-2.5 text-center">السعر (ل.س)</th>
                      {isAdmin && <th className="p-2.5 text-center">الربح المتوقع</th>}
                      <th className="p-2.5 text-center">الإجمالي</th>
                      <th className="p-2.5"></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E7EAF0] dark:divide-slate-800">
                    {cart.length === 0 ? (
                      <tr>
                        <td colSpan={isAdmin ? 6 : 5} className="p-8 text-center text-[#7B8494]">
                          <ShoppingBag className="w-7 h-7 mx-auto mb-1.5 text-slate-300" />
                          اختر أصنافاً من القائمة لإدراجها في الفاتورة (يمكنك المزج بين عدة تصنيفات)
                        </td>
                      </tr>
                    ) : (
                      cart.map((line) => {
                        const lineTotal = Math.round(line.qty * line.unitPriceSyp - line.discountSyp);
                        const lineProfit = lineTotal - Math.round(line.qty * line.costUnitSyp);
                        return (
                          <tr key={line.product.id}>
                            <td className="p-2.5">
                              <div className="font-bold">{line.product.name}</div>
                              <div className="text-[10px] text-[#7B8494]">{line.product.category_name}</div>
                            </td>
                            <td className="p-2.5 text-center">
                              <input
                                type="number"
                                min={0.1}
                                step="any"
                                max={line.product.stock_qty}
                                value={line.qty}
                                onChange={(e) => {
                                  const q = Math.max(0.1, Number(e.target.value) || 0.1);
                                  setCart((prev) =>
                                    prev.map((x) =>
                                      x.product.id === line.product.id ? { ...x, qty: Math.min(q, line.product.stock_qty) } : x
                                    )
                                  );
                                }}
                                className="w-16 px-2 py-1 text-center rounded-lg border border-[#E7EAF0] bg-[#F7F8FA] dark:bg-slate-800 font-bold tabular-nums"
                              />
                            </td>
                            <td className="p-2.5 text-center">
                              <input
                                type="number"
                                min={0}
                                value={line.unitPriceSyp}
                                onChange={(e) => {
                                  const pr = Math.max(0, Number(e.target.value) || 0);
                                  setCart((prev) =>
                                    prev.map((x) => (x.product.id === line.product.id ? { ...x, unitPriceSyp: pr } : x))
                                  );
                                }}
                                className="w-24 px-2 py-1 text-center rounded-lg border border-[#E7EAF0] bg-[#F7F8FA] dark:bg-slate-800 font-bold tabular-nums"
                              />
                            </td>
                            {isAdmin && (
                              <td className="p-2.5 text-center font-bold text-emerald-600 tabular-nums">
                                {lineProfit.toLocaleString('en-US')}
                              </td>
                            )}
                            <td className="p-2.5 text-center font-extrabold tabular-nums">
                              {lineTotal.toLocaleString('en-US')}
                            </td>
                            <td className="p-2.5 text-left">
                              <button
                                onClick={() => setCart((prev) => prev.filter((x) => x.product.id !== line.product.id))}
                                className="text-red-500 hover:text-red-700"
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

            {/* Payment & Summary */}
            <div className="bg-[#F7F8FA] dark:bg-slate-800/60 border border-[#E7EAF0] dark:border-slate-700 rounded-2xl p-4 space-y-3">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                <div>
                  <label className="block font-bold mb-1">طريقة الدفع</label>
                  <select
                    value={paymentMethod}
                    onChange={(e) => setPaymentMethod(e.target.value as typeof paymentMethod)}
                    className="w-full px-3 py-2 rounded-xl border border-[#E7EAF0] bg-white dark:bg-slate-900 font-bold"
                  >
                    <option value="cash">نقدي كامل</option>
                    <option value="bank">تحويل بنكي</option>
                    <option value="partial">دفع جزئي</option>
                    <option value="credit">آجل (دين بالكامل)</option>
                  </select>
                </div>
                <div>
                  <label className="block font-bold mb-1">خصم إضافي (ل.س)</label>
                  <input
                    type="number"
                    min={0}
                    value={invoiceDiscountSyp}
                    onChange={(e) => setInvoiceDiscountSyp(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-[#E7EAF0] bg-white dark:bg-slate-900 tabular-nums"
                  />
                </div>
                {paymentMethod === 'partial' && (
                  <div>
                    <label className="block font-bold mb-1">المبلغ المدفوع (ل.س)</label>
                    <input
                      type="number"
                      min={0}
                      max={grandTotalSyp}
                      value={paidSypInput}
                      onChange={(e) => setPaidSypInput(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl border border-[#2563EB] bg-white dark:bg-slate-900 font-bold tabular-nums"
                    />
                  </div>
                )}
                <div className={paymentMethod === 'partial' ? '' : 'sm:col-span-2'}>
                  <label className="block font-bold mb-1">ملاحظات الفاتورة</label>
                  <input
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="اختياري..."
                    className="w-full px-3 py-2 rounded-xl border border-[#E7EAF0] bg-white dark:bg-slate-900"
                  />
                </div>
              </div>

              <div className={`grid grid-cols-2 ${isAdmin ? 'sm:grid-cols-4' : 'sm:grid-cols-3'} gap-3 pt-2 border-t border-[#E7EAF0] dark:border-slate-700 text-xs`}>
                <div>
                  <span className="text-[#7B8494]">الإجمالي النهائي</span>
                  <div className="text-base font-black text-[#202938] dark:text-white tabular-nums">
                    {grandTotalSyp.toLocaleString('en-US')} ل.س
                  </div>
                </div>
                <div>
                  <span className="text-[#7B8494]">المدفوع الآن</span>
                  <div className="text-base font-extrabold text-emerald-600 tabular-nums">
                    {effectivePaidSyp.toLocaleString('en-US')} ل.س
                  </div>
                </div>
                <div>
                  <span className="text-[#7B8494]">المتبقي (دين)</span>
                  <div className="text-base font-extrabold text-red-600 tabular-nums">
                    {remainingSyp.toLocaleString('en-US')} ل.س
                  </div>
                </div>
                {isAdmin && (
                  <div>
                    <span className="text-[#7B8494]">الربح المحقق الآن</span>
                    <div className="text-base font-extrabold text-[#2563EB] tabular-nums">
                      {realizedProfitPreview.toLocaleString('en-US')} ل.س
                    </div>
                  </div>
                )}
              </div>

              <button
                onClick={() => submitSale()}
                disabled={submitting || cart.length === 0}
                className="w-full py-3 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white font-bold text-sm flex items-center justify-center gap-2 disabled:opacity-50 transition-colors"
              >
                <Printer className="w-4 h-4" />
                <span>{submitting ? 'جارٍ ترحيل الفاتورة...' : 'حفظ وترحيل الفاتورة وفتح المعاينة للطباعة'}</span>
              </button>
            </div>
          </div>
        </div>
      ) : (
        /* Progressive Sales History */
        <div className="bg-white dark:bg-[#171E29] border border-[#E7EAF0] dark:border-slate-800 rounded-2xl overflow-hidden">
          <div className="p-4 border-b border-[#E7EAF0] dark:border-slate-800 flex items-center justify-between gap-3">
            <div className="relative w-full max-w-sm">
              <Search className="w-4 h-4 text-[#7B8494] absolute right-3 top-1/2 -translate-y-1/2" />
              <input
                value={invSearch}
                onChange={(e) => setInvSearch(e.target.value)}
                placeholder="بحث برقم الفاتورة أو اسم العميل..."
                className="w-full pr-9 pl-3 py-2 rounded-xl border border-[#E7EAF0] dark:border-slate-700 bg-[#F7F8FA] dark:bg-slate-800 text-xs"
              />
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-[#F7F8FA] dark:bg-slate-800 text-[#7B8494] border-b border-[#E7EAF0]">
                <tr>
                  <th className="p-3 text-right">رقم الفاتورة</th>
                  <th className="p-3 text-right">التاريخ</th>
                  <th className="p-3 text-right">العميل</th>
                  <th className="p-3 text-center">الإجمالي</th>
                  <th className="p-3 text-center">المدفوع</th>
                  <th className="p-3 text-center">المتبقي</th>
                  {isAdmin && <th className="p-3 text-center">الربح المحقق</th>}
                  {isAdmin && <th className="p-3 text-center">سعر الصرف</th>}
                  <th className="p-3 text-center">الحالة</th>
                  <th className="p-3 text-left">إجراءات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E7EAF0] dark:divide-slate-800">
                {invoices.length === 0 ? (
                  <tr>
                    <td colSpan={isAdmin ? 10 : 8} className="p-10 text-center text-[#7B8494]">
                      لا توجد فواتير مبيعات مسجلة بعد.
                    </td>
                  </tr>
                ) : (
                  invoices.map((inv) => (
                    <tr key={inv.id} className={inv.is_voided ? 'opacity-50 bg-red-50/30' : 'hover:bg-[#F7F8FA]'}>
                      <td className="p-3 font-bold tabular-nums">{inv.invoice_number}</td>
                      <td className="p-3 tabular-nums">{inv.invoice_date}</td>
                      <td className="p-3 font-semibold">{inv.customer_name}</td>
                      <td className="p-3 text-center font-bold tabular-nums">{formatSyp(inv.total_syp_minor)}</td>
                      <td className="p-3 text-center text-emerald-600 font-bold tabular-nums">{formatSyp(inv.paid_syp_minor)}</td>
                      <td className="p-3 text-center text-red-600 font-bold tabular-nums">{formatSyp(inv.remaining_syp_minor)}</td>
                      {isAdmin && (
                        <td className="p-3 text-center text-[#2563EB] font-bold tabular-nums">
                          {formatSyp(inv.realized_profit_syp_minor ?? 0)}
                        </td>
                      )}
                      {isAdmin && (
                        <td className="p-3 text-center text-[#7B8494] tabular-nums">
                          {typeof inv.exchange_rate_used === 'number' ? inv.exchange_rate_used.toLocaleString('en-US') : '—'}
                        </td>
                      )}
                      <td className="p-3 text-center">
                        {inv.is_voided ? (
                          <span className="text-red-600 font-bold">ملغاة</span>
                        ) : (
                          <span>{getPaymentMethodLabel(inv.payment_method)}</span>
                        )}
                      </td>
                      <td className="p-3 text-left flex items-center justify-end gap-1.5">
                        <button
                          onClick={() => openInvoicePrint(inv.id)}
                          className="px-2.5 py-1 rounded-lg bg-[#EAF2FF] text-[#2563EB] font-bold flex items-center gap-1"
                        >
                          <Printer className="w-3.5 h-3.5" />
                          <span>معاينة</span>
                        </button>
                        {!inv.is_voided && (user.roleName === 'admin' || user.permissions.void_invoices) && (
                          <button
                            onClick={() => handleVoidInvoice(inv)}
                            title="إلغاء بقيد عكسي"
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
          </div>

          {invHasMore && (
            <div className="p-3 text-center border-t border-[#E7EAF0]">
              <button
                onClick={() => loadHistory(invPage + 1, true)}
                className="px-4 py-1.5 rounded-xl bg-[#EAF2FF] text-[#2563EB] text-xs font-bold"
              >
                تحميل الدفعة التالية ({invoices.length} من {invTotal})
              </button>
            </div>
          )}
        </div>
      )}

      {/* Mandatory Customer Guard Modal for Credit Sales */}
      {customerGuardOpen && (
        <div className="fixed inset-0 z-50 bg-black/45 flex items-center justify-center p-4">
          <div className="w-full max-w-lg bg-white dark:bg-[#171E29] border border-[#E7EAF0] dark:border-slate-700 rounded-2xl p-6 shadow-xl space-y-4">
            <h3 className="text-base font-extrabold text-[#202938] dark:text-white">
              تسجيل أو اختيار العميل لفاتورة الدين
            </h3>
            <p className="text-xs text-[#7B8494]">
              تحتوي الفاتورة على مبلغ متبقٍ (آجل/جزئي). اختر عميلاً حالياً أو سجّل عميلاً جديداً للعودة مباشرة وإتمام الفاتورة دون فقدان الأصناف.
            </p>

            {customers.length > 0 && (
              <div className="space-y-1.5">
                <label className="block text-xs font-bold">اختيار عميل مسجل:</label>
                <div className="flex gap-2">
                  <select
                    value={selectedCustomerId}
                    onChange={(e) => setSelectedCustomerId(e.target.value)}
                    className="flex-1 px-3 py-2 rounded-xl border border-[#E7EAF0] bg-[#F7F8FA] dark:bg-slate-800 text-xs font-bold"
                  >
                    <option value="">-- اختر العميل --</option>
                    {customers.map((c) => (
                      <option key={c.id} value={c.id}>{c.name} ({c.phone || 'بدون هاتف'})</option>
                    ))}
                  </select>
                  <button
                    type="button"
                    disabled={!selectedCustomerId}
                    onClick={async () => {
                      setCustomerGuardOpen(false);
                      if (remainingSyp > 0 && cart.length > 0) {
                        await submitSale(Number(selectedCustomerId));
                      }
                    }}
                    className="px-4 py-2 rounded-xl bg-emerald-600 text-white text-xs font-bold disabled:opacity-40"
                  >
                    اعتماد والعودة للفاتورة
                  </button>
                </div>
              </div>
            )}

            <form onSubmit={handleQuickCreateCustomerAndFinish} className="pt-3 border-t border-[#E7EAF0] space-y-3">
              <div className="text-xs font-bold text-[#2563EB]">أو تسجيل عميل جديد بسرعة:</div>
              <input
                required
                value={quickCustName}
                onChange={(e) => setQuickCustName(e.target.value)}
                placeholder="اسم العميل الكامل *"
                className="w-full px-3 py-2 rounded-xl border border-[#E7EAF0] bg-[#F7F8FA] dark:bg-slate-800 text-xs"
              />
              <div className="grid grid-cols-2 gap-2">
                <input
                  value={quickCustPhone}
                  onChange={(e) => setQuickCustPhone(e.target.value)}
                  placeholder="رقم الهاتف"
                  className="px-3 py-2 rounded-xl border border-[#E7EAF0] bg-[#F7F8FA] dark:bg-slate-800 text-xs"
                />
                <input
                  value={quickCustAddress}
                  onChange={(e) => setQuickCustAddress(e.target.value)}
                  placeholder="العنوان"
                  className="px-3 py-2 rounded-xl border border-[#E7EAF0] bg-[#F7F8FA] dark:bg-slate-800 text-xs"
                />
              </div>
              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setCustomerGuardOpen(false)}
                  className="px-4 py-2 rounded-xl border text-xs font-bold"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-xl bg-[#2563EB] text-white text-xs font-bold"
                >
                  حفظ العميل وإتمام الفاتورة
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      {scannerOpen && (
        <BarcodeScannerModal
          title="مسح باركود الصنف أو التصنيف لنقطة البيع"
          subtitle="امسح بالكاميرا أو قارئ USB لإضافة الصنف مباشرة للفاتورة أو تصفية التصنيف."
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
