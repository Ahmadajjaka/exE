import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import {
  Plus,
  Search,
  Download,
  Upload,
  AlertTriangle,
  Edit3,
  Trash2,
  ClipboardCheck,
  History,
  Image as ImageIcon,
  Package,
  ScanBarcode,
} from 'lucide-react';
import type { Category, Product } from '../types';
import {
  apiFetch,
  compressImageToWebp,
  downloadProtectedFile,
  formatCurrencyValue,
} from '../lib/api';
import { BarcodeScanner } from './BarcodeScanner';

interface ProductsResponse {
  items: Product[];
  total: number;
  page: number;
  hasMore: boolean;
}

export const ProductsView: React.FC<{ globalSearch: string }> = ({ globalSearch }) => {
  const [products, setProducts] = useState<Product[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);

  const [categories, setCategories] = useState<Category[]>([]);
  const [search, setSearch] = useState(globalSearch);
  const [selectedCat, setSelectedCat] = useState<string>('');
  const [lowStockOnly, setLowStockOnly] = useState(false);

  // Modals
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Product | null>(null);
  const [stocktakeProd, setStocktakeProd] = useState<Product | null>(null);
  const [stocktakeQty, setStocktakeQty] = useState('');
  const [stocktakeNotes, setStocktakeNotes] = useState('');
  const [movementsProd, setMovementsProd] = useState<Product | null>(null);
  const [movements, setMovements] = useState<Array<Record<string, unknown>>>([]);
  const [statusMsg, setStatusMsg] = useState('');
  const [scannerTarget, setScannerTarget] = useState<'search' | 'form' | null>(null);

  // Form fields
  const [form, setForm] = useState({
    name: '',
    code: '',
    barcode: '',
    categoryId: '',
    unit: 'قطعة',
    stockQty: '0',
    minStockAlert: '2',
    currency: 'SYP' as 'SYP' | 'USD',
    buyPrice: '0',
    sellPrice: '0',
    manufacturer: '',
    description: '',
  });
  const [imageFile, setImageFile] = useState<File | null>(null);

  const parentRef = useRef<HTMLDivElement>(null);
  const fileImportRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setSearch(globalSearch);
  }, [globalSearch]);

  useEffect(() => {
    apiFetch<Category[]>('/api/categories').then(setCategories).catch(() => {});
  }, []);

  const fetchProducts = useCallback(
    async (targetPage: number, append: boolean) => {
      if (append) setLoadingMore(true);
      else setLoading(true);

      try {
        const params = new URLSearchParams({
          page: String(targetPage),
          limit: '50',
        });
        if (search.trim()) params.set('search', search.trim());
        if (selectedCat) params.set('categoryId', selectedCat);
        if (lowStockOnly) params.set('lowStockOnly', '1');

        const res = await apiFetch<ProductsResponse>(`/api/products?${params.toString()}`);
        setTotal(res.total);
        setPage(res.page);
        setHasMore(res.hasMore);
        setProducts((prev) => (append ? [...prev, ...res.items] : res.items));
      } finally {
        setLoading(false);
        setLoadingMore(false);
      }
    },
    [search, selectedCat, lowStockOnly]
  );

  // Debounced SQL search
  useEffect(() => {
    const timer = setTimeout(() => {
      fetchProducts(1, false);
    }, 240);
    return () => clearTimeout(timer);
  }, [fetchProducts]);

  const rowVirtualizer = useVirtualizer({
    count: products.length,
    getScrollElement: () => parentRef.current,
    estimateSize: () => 60,
    overscan: 8,
  });

  const openAdd = () => {
    setEditing(null);
    setForm({
      name: '',
      code: `MAMO-${Math.floor(1000 + Math.random() * 9000)}`,
      barcode: '',
      categoryId: categories[0]?.id ? String(categories[0].id) : '',
      unit: 'قطعة',
      stockQty: '0',
      minStockAlert: '2',
      currency: 'SYP',
      buyPrice: '0',
      sellPrice: '0',
      manufacturer: '',
      description: '',
    });
    setImageFile(null);
    setModalOpen(true);
  };

  const openEdit = (p: Product) => {
    setEditing(p);
    setForm({
      name: p.name,
      code: p.code,
      barcode: p.barcode || '',
      categoryId: p.category_id ? String(p.category_id) : '',
      unit: p.unit,
      stockQty: String(p.stock_qty),
      minStockAlert: String(p.min_stock_alert),
      currency: p.currency,
      buyPrice: String(p.buy_price_minor / 100),
      sellPrice: String(p.sell_price_minor / 100),
      manufacturer: p.manufacturer || '',
      description: p.description || '',
    });
    setImageFile(null);
    setModalOpen(true);
  };

  const handleSaveProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    const payload = {
      name: form.name,
      code: form.code,
      barcode: form.barcode,
      categoryId: form.categoryId ? Number(form.categoryId) : null,
      unit: form.unit,
      stockQty: Number(form.stockQty),
      minStockAlert: Number(form.minStockAlert),
      currency: form.currency,
      buyPrice: Number(form.buyPrice),
      sellPrice: Number(form.sellPrice),
      manufacturer: form.manufacturer,
      description: form.description,
    };

    let productId = editing?.id;
    if (editing) {
      await apiFetch(`/api/products/${editing.id}`, { method: 'PUT', body: JSON.stringify(payload) });
    } else {
      const created = await apiFetch<{ id: number }>('/api/products', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      productId = created.id;
    }

    if (imageFile && productId) {
      const compressed = await compressImageToWebp(imageFile);
      const fd = new FormData();
      fd.append('file', compressed);
      await apiFetch(`/api/products/${productId}/image`, { method: 'POST', body: fd });
    }

    setModalOpen(false);
    fetchProducts(1, false);
  };

  const handleSoftDelete = async (p: Product) => {
    await apiFetch(`/api/products/${p.id}`, { method: 'DELETE' });
    fetchProducts(1, false);
  };

  const handleStocktakeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!stocktakeProd) return;
    await apiFetch('/api/stocktakes', {
      method: 'POST',
      body: JSON.stringify({
        productId: stocktakeProd.id,
        countedQty: Number(stocktakeQty),
        notes: stocktakeNotes || 'جرد يدوي',
      }),
    });
    setStocktakeProd(null);
    fetchProducts(1, false);
  };

  const handleViewMovements = async (p: Product) => {
    setMovementsProd(p);
    const list = await apiFetch<Array<Record<string, unknown>>>(`/api/products/${p.id}/movements`);
    setMovements(list);
  };

  const handleImportExcel = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const fd = new FormData();
    fd.append('file', file);
    try {
      const res = await apiFetch<{ importedCategories: number; importedProducts: number }>(
        '/api/import/categories-products',
        { method: 'POST', body: fd }
      );
      setStatusMsg(
        `تم استيراد ${res.importedProducts} صنف و${res.importedCategories} تصنيف جديد بنجاح.`
      );
      fetchProducts(1, false);
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'فشل استيراد الملف.');
    } finally {
      e.target.value = '';
    }
  };

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-extrabold text-[#202938] dark:text-white">المنتجات والمخزون</h1>
          <p className="text-xs text-[#7B8494] mt-0.5 tabular-nums">
            إجمالي الأصناف المسجلة: {total.toLocaleString('en-US')} · تحميل تدريجي وتمرير افتراضي سريع
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => downloadProtectedFile('/api/templates/categories-products?format=xlsx', 'mamo-import-template.xlsx')}
            className="px-3 py-2 rounded-xl bg-white dark:bg-[#171E29] border border-[#E7EAF0] dark:border-slate-700 text-xs font-bold flex items-center gap-1.5 hover:bg-[#EAF2FF]"
          >
            <Download className="w-3.5 h-3.5 text-[#2563EB]" />
            <span>تنزيل قالب Excel</span>
          </button>
          <button
            onClick={() => fileImportRef.current?.click()}
            className="px-3 py-2 rounded-xl bg-white dark:bg-[#171E29] border border-[#E7EAF0] dark:border-slate-700 text-xs font-bold flex items-center gap-1.5 hover:bg-[#EAF2FF]"
          >
            <Upload className="w-3.5 h-3.5 text-[#2563EB]" />
            <span>استيراد Excel / CSV</span>
          </button>
          <input
            ref={fileImportRef}
            type="file"
            accept=".xlsx,.xls,.csv"
            onChange={handleImportExcel}
            className="hidden"
          />
          <button
            onClick={() => downloadProtectedFile('/api/export/products?format=xlsx', 'mamo-products.xlsx')}
            className="px-3 py-2 rounded-xl bg-white dark:bg-[#171E29] border border-[#E7EAF0] dark:border-slate-700 text-xs font-bold flex items-center gap-1.5 hover:bg-[#EAF2FF]"
          >
            <Download className="w-3.5 h-3.5" />
            <span>تصدير</span>
          </button>
          <button
            onClick={openAdd}
            className="px-4 py-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-bold flex items-center gap-1.5"
          >
            <Plus className="w-4 h-4" />
            <span>إضافة منتج</span>
          </button>
        </div>
      </div>

      {statusMsg && (
        <div className="p-3 rounded-xl bg-[#EAF2FF] border border-[#2563EB]/25 text-[#2563EB] text-xs font-bold flex items-center justify-between">
          <span>{statusMsg}</span>
          <button onClick={() => setStatusMsg('')} className="underline">إغلاق</button>
        </div>
      )}

      {/* Filters */}
      <div className="bg-white dark:bg-[#171E29] border border-[#E7EAF0] dark:border-slate-800 rounded-2xl p-4 flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-56 flex items-center gap-2">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-[#7B8494] absolute right-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="بحث فوري بالاسم أو الكود أو الباركود..."
              className="w-full pr-9 pl-3 py-2 rounded-xl border border-[#E7EAF0] dark:border-slate-700 bg-[#F7F8FA] dark:bg-slate-800 text-xs"
            />
          </div>
          <BarcodeScanner
            open={scannerTarget === 'search'}
            onOpenChange={(isOpen) => {
              if (!isOpen && scannerTarget === 'search') setScannerTarget(null);
              if (isOpen) setScannerTarget('search');
            }}
            enableGlobalUsb={true}
            pauseGlobalUsb={modalOpen || Boolean(stocktakeProd) || Boolean(movementsProd)}
            buttonLabel="مسح باركود"
            showUsbReadyHint={true}
            title="بحث سريع في المخزون بالباركود (كاميرا / USB)"
            subtitle="امسح الباركود بالكاميرا أو قارئ USB لتصفية المنتجات والبحث عنها فوراً."
            onDetected={(code) => {
              setSearch(code);
              setStatusMsg(`تم البحث في المخزون بالباركود: ${code}`);
              setScannerTarget(null);
            }}
          />
        </div>

        <select
          value={selectedCat}
          onChange={(e) => setSelectedCat(e.target.value)}
          className="px-3 py-2 rounded-xl border border-[#E7EAF0] dark:border-slate-700 bg-[#F7F8FA] dark:bg-slate-800 text-xs font-semibold"
        >
          <option value="">جميع التصنيفات</option>
          {categories.map((c) => (
            <option key={c.id} value={c.id}>{c.name}</option>
          ))}
        </select>

        <button
          onClick={() => setLowStockOnly((v) => !v)}
          className={`px-3.5 py-2 rounded-xl border text-xs font-bold flex items-center gap-1.5 transition-colors ${
            lowStockOnly
              ? 'bg-red-600 text-white border-red-600'
              : 'bg-[#F7F8FA] dark:bg-slate-800 border-[#E7EAF0] dark:border-slate-700 text-red-600'
          }`}
        >
          <AlertTriangle className="w-3.5 h-3.5" />
          <span>الأصناف الناقصة فقط</span>
        </button>
      </div>

      {/* Virtualized Progressive Table */}
      <div className="bg-white dark:bg-[#171E29] border border-[#E7EAF0] dark:border-slate-800 rounded-2xl overflow-hidden">
        <div className="grid grid-cols-12 gap-2 px-4 py-3 bg-[#F7F8FA] dark:bg-slate-800/80 border-b border-[#E7EAF0] dark:border-slate-800 text-xs font-bold text-[#7B8494]">
          <div className="col-span-3">الصنف والكود</div>
          <div className="col-span-2">التصنيف</div>
          <div className="col-span-1 text-center">سعر الشراء</div>
          <div className="col-span-1 text-center">سعر البيع</div>
          <div className="col-span-2 text-center">المخزون وحد الإنذار</div>
          <div className="col-span-1 text-center">الحالة</div>
          <div className="col-span-2 text-left">إجراءات</div>
        </div>

        {loading ? (
          <div className="p-8 text-center text-xs text-[#7B8494]">جارٍ تحميل الدفعة الأولى من المخزون...</div>
        ) : products.length === 0 ? (
          <div className="p-12 text-center space-y-2">
            <Package className="w-10 h-10 text-slate-300 mx-auto" />
            <div className="text-sm font-bold">لا توجد منتجات مطابقة</div>
            <p className="text-xs text-[#7B8494]">يمكنك إضافة صنف جديد أو استيراد قائمة Excel جاهزة.</p>
          </div>
        ) : (
          <div ref={parentRef} className="max-h-[520px] overflow-y-auto">
            <div style={{ height: `${rowVirtualizer.getTotalSize()}px`, position: 'relative' }}>
              {rowVirtualizer.getVirtualItems().map((vRow) => {
                const p = products[vRow.index];
                const isLow = p.stock_qty <= p.min_stock_alert;
                return (
                  <div
                    key={p.id}
                    style={{
                      position: 'absolute',
                      top: 0,
                      left: 0,
                      right: 0,
                      height: `${vRow.size}px`,
                      transform: `translateY(${vRow.start}px)`,
                    }}
                    className={`grid grid-cols-12 gap-2 px-4 items-center border-b border-[#E7EAF0] dark:border-slate-800 text-xs transition-colors ${
                      isLow
                        ? 'bg-red-50/70 dark:bg-red-950/30 hover:bg-red-100/70'
                        : 'hover:bg-[#F7F8FA] dark:hover:bg-slate-800/50'
                    }`}
                  >
                    <div className="col-span-3 flex items-center gap-2.5 min-w-0">
                      {p.thumb_path ? (
                        <img
                          src={p.thumb_path}
                          alt={p.name}
                          className="w-9 h-9 rounded-lg object-cover border border-[#E7EAF0] shrink-0"
                          referrerPolicy="no-referrer"
                        />
                      ) : (
                        <div className="w-9 h-9 rounded-lg bg-[#F1F4F9] dark:bg-slate-800 flex items-center justify-center shrink-0">
                          <ImageIcon className="w-4 h-4 text-slate-400" />
                        </div>
                      )}
                      <div className="min-w-0">
                        <div className={`font-bold truncate ${isLow ? 'text-red-700 dark:text-red-400' : ''}`}>
                          {p.name}
                        </div>
                        <div className="text-[11px] text-[#7B8494] tabular-nums truncate">
                          {p.code} {p.manufacturer ? `· ${p.manufacturer}` : ''}
                        </div>
                      </div>
                    </div>

                    <div className="col-span-2 text-[#7B8494] truncate">{p.category_name}</div>

                    <div className="col-span-1 text-center font-semibold tabular-nums">
                      {formatCurrencyValue(p.buy_price_minor, p.currency)}
                    </div>

                    <div className="col-span-1 text-center font-bold text-[#2563EB] tabular-nums">
                      {formatCurrencyValue(p.sell_price_minor, p.currency)}
                    </div>

                    <div className="col-span-2 text-center tabular-nums">
                      <span className={`font-extrabold ${isLow ? 'text-red-600' : ''}`}>
                        {p.stock_qty} {p.unit}
                      </span>
                      <span className="text-[11px] text-[#7B8494] block">
                        حد الإنذار: {p.min_stock_alert}
                      </span>
                    </div>

                    <div className="col-span-1 text-center">
                      {isLow ? (
                        <span className="text-red-600 font-extrabold text-[11px]">نقص مخزون</span>
                      ) : (
                        <span className="text-emerald-600 font-bold text-[11px]">متوفر</span>
                      )}
                    </div>

                    <div className="col-span-2 flex items-center justify-end gap-1">
                      <button
                        onClick={() => handleViewMovements(p)}
                        title="سجل حركة الصنف"
                        className="p-1.5 rounded-lg hover:bg-white dark:hover:bg-slate-700 text-[#7B8494] hover:text-[#2563EB]"
                      >
                        <History className="w-4 h-4" />
                      </button>
                      <button
                        onClick={() => {
                          setStocktakeProd(p);
                          setStocktakeQty(String(p.stock_qty));
                          setStocktakeNotes('');
                        }}
                        title="جرد وتعديل الكمية"
                        className="p-1.5 rounded-lg hover:bg-white dark:hover:bg-slate-700 text-[#7B8494] hover:text-emerald-600"
                      >
                        <ClipboardCheck className="w-4 h-4" />
                      </button>
                      <button
                        onClick={() => openEdit(p)}
                        title="تعديل"
                        className="p-1.5 rounded-lg hover:bg-white dark:hover:bg-slate-700 text-[#7B8494] hover:text-[#2563EB]"
                      >
                        <Edit3 className="w-4 h-4" />
                      </button>
                      <button
                        onClick={() => handleSoftDelete(p)}
                        title="أرشفة الصنف"
                        className="p-1.5 rounded-lg hover:bg-white dark:hover:bg-slate-700 text-[#7B8494] hover:text-red-600"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {hasMore && (
          <div className="p-3 border-t border-[#E7EAF0] dark:border-slate-800 text-center bg-[#F7F8FA] dark:bg-slate-800/40">
            <button
              onClick={() => fetchProducts(page + 1, true)}
              disabled={loadingMore}
              className="px-5 py-2 rounded-xl bg-white dark:bg-[#171E29] border border-[#E7EAF0] dark:border-slate-700 text-xs font-bold text-[#2563EB] hover:bg-[#EAF2FF]"
            >
              {loadingMore
                ? 'جارٍ تحميل الدفعة التالية...'
                : `تحميل الدفعة التالية (${products.length} من ${total.toLocaleString('en-US')})`}
            </button>
          </div>
        )}
      </div>

      {/* Add/Edit Product Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveProduct}
            className="w-full max-w-2xl bg-white dark:bg-[#171E29] border border-[#E7EAF0] dark:border-slate-700 rounded-2xl p-6 shadow-xl space-y-4 max-h-[90vh] overflow-y-auto"
          >
            <h3 className="text-lg font-extrabold">{editing ? 'تعديل بيانات الصنف' : 'إضافة صنف جديد'}</h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block font-bold mb-1">اسم الصنف *</label>
                <input
                  required
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl border border-[#E7EAF0] dark:border-slate-700 bg-[#F7F8FA] dark:bg-slate-800"
                />
              </div>
              <div>
                <label className="block font-bold mb-1">كود الصنف *</label>
                <input
                  required
                  value={form.code}
                  onChange={(e) => setForm({ ...form, code: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl border border-[#E7EAF0] dark:border-slate-700 bg-[#F7F8FA] dark:bg-slate-800 tabular-nums"
                />
              </div>
              <div>
                <label className="block font-bold mb-1">التصنيف</label>
                <select
                  value={form.categoryId}
                  onChange={(e) => setForm({ ...form, categoryId: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl border border-[#E7EAF0] dark:border-slate-700 bg-[#F7F8FA] dark:bg-slate-800"
                >
                  <option value="">عام</option>
                  {categories.map((c) => (
                    <option key={c.id} value={c.id}>{c.name}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-bold mb-1">الباركود</label>
                <div className="flex items-center gap-1.5">
                  <input
                    value={form.barcode}
                    onChange={(e) => setForm({ ...form, barcode: e.target.value })}
                    placeholder="امسح أو أدخل الباركود..."
                    className="flex-1 px-3 py-2 rounded-xl border border-[#E7EAF0] dark:border-slate-700 bg-[#F7F8FA] dark:bg-slate-800 tabular-nums"
                  />
                  <button
                    type="button"
                    onClick={() => setScannerTarget('form')}
                    title="تصوير الباركود بالكاميرا أو قارئ USB"
                    className="p-2 rounded-xl bg-[#EAF2FF] hover:bg-blue-100 text-[#2563EB] shrink-0"
                  >
                    <ScanBarcode className="w-4 h-4" />
                  </button>
                </div>
              </div>
              <div>
                <label className="block font-bold mb-1">العملة</label>
                <select
                  value={form.currency}
                  onChange={(e) => setForm({ ...form, currency: e.target.value as 'SYP' | 'USD' })}
                  className="w-full px-3 py-2 rounded-xl border border-[#E7EAF0] dark:border-slate-700 bg-[#F7F8FA] dark:bg-slate-800"
                >
                  <option value="SYP">ليرة سورية (ل.س)</option>
                  <option value="USD">دولار أمريكي (USD)</option>
                </select>
              </div>
              <div>
                <label className="block font-bold mb-1">الوحدة</label>
                <input
                  value={form.unit}
                  onChange={(e) => setForm({ ...form, unit: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl border border-[#E7EAF0] dark:border-slate-700 bg-[#F7F8FA] dark:bg-slate-800"
                />
              </div>
              <div>
                <label className="block font-bold mb-1">سعر الشراء</label>
                <input
                  type="number"
                  step="0.01"
                  required
                  value={form.buyPrice}
                  onChange={(e) => setForm({ ...form, buyPrice: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl border border-[#E7EAF0] dark:border-slate-700 bg-[#F7F8FA] dark:bg-slate-800 tabular-nums"
                />
              </div>
              <div>
                <label className="block font-bold mb-1">سعر البيع</label>
                <input
                  type="number"
                  step="0.01"
                  required
                  value={form.sellPrice}
                  onChange={(e) => setForm({ ...form, sellPrice: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl border border-[#E7EAF0] dark:border-slate-700 bg-[#F7F8FA] dark:bg-slate-800 tabular-nums"
                />
              </div>
              {!editing && (
                <div>
                  <label className="block font-bold mb-1">الكمية الافتتاحية</label>
                  <input
                    type="number"
                    step="0.01"
                    value={form.stockQty}
                    onChange={(e) => setForm({ ...form, stockQty: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl border border-[#E7EAF0] dark:border-slate-700 bg-[#F7F8FA] dark:bg-slate-800 tabular-nums"
                  />
                </div>
              )}
              <div>
                <label className="block font-bold mb-1 text-red-600">حد الإنذار لنقص المخزون *</label>
                <input
                  type="number"
                  step="0.01"
                  min={0}
                  required
                  value={form.minStockAlert}
                  onChange={(e) => setForm({ ...form, minStockAlert: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl border border-red-200 bg-red-50/40 dark:bg-slate-800 tabular-nums"
                />
              </div>
              <div>
                <label className="block font-bold mb-1">الشركة المصنعة</label>
                <input
                  value={form.manufacturer}
                  onChange={(e) => setForm({ ...form, manufacturer: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl border border-[#E7EAF0] dark:border-slate-700 bg-[#F7F8FA] dark:bg-slate-800"
                />
              </div>
              <div>
                <label className="block font-bold mb-1">صورة الصنف (اختياري — تُحفظ محلياً بصيغة WebP)</label>
                <input
                  type="file"
                  accept="image/*"
                  onChange={(e) => setImageFile(e.target.files?.[0] || null)}
                  className="w-full text-xs"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block font-bold mb-1">وصف الصنف</label>
                <textarea
                  rows={2}
                  value={form.description}
                  onChange={(e) => setForm({ ...form, description: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl border border-[#E7EAF0] dark:border-slate-700 bg-[#F7F8FA] dark:bg-slate-800"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="px-4 py-2 rounded-xl border border-[#E7EAF0] dark:border-slate-700 text-xs font-bold"
              >
                إلغاء
              </button>
              <button
                type="submit"
                className="px-5 py-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-bold"
              >
                حفظ الصنف
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Stocktake Modal */}
      {stocktakeProd && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
          <form
            onSubmit={handleStocktakeSubmit}
            className="w-full max-w-md bg-white dark:bg-[#171E29] border border-[#E7EAF0] rounded-2xl p-6 space-y-4"
          >
            <h3 className="text-base font-extrabold">جرد المخزون: {stocktakeProd.name}</h3>
            <div className="text-xs text-[#7B8494]">
              الكمية المسجلة حالياً: <strong className="tabular-nums">{stocktakeProd.stock_qty}</strong> {stocktakeProd.unit}
            </div>
            <div>
              <label className="block text-xs font-bold mb-1">الكمية الفعلية المعدودة</label>
              <input
                type="number"
                step="0.01"
                min={0}
                required
                value={stocktakeQty}
                onChange={(e) => setStocktakeQty(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-[#E7EAF0] bg-[#F7F8FA] dark:bg-slate-800 text-sm font-bold tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs font-bold mb-1">ملاحظات الجرد</label>
              <input
                value={stocktakeNotes}
                onChange={(e) => setStocktakeNotes(e.target.value)}
                placeholder="سبب التعديل أو رقم محضر الجرد"
                className="w-full px-3 py-2 rounded-xl border border-[#E7EAF0] bg-[#F7F8FA] dark:bg-slate-800 text-xs"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setStocktakeProd(null)} className="px-4 py-2 rounded-xl border text-xs font-bold">
                إلغاء
              </button>
              <button type="submit" className="px-4 py-2 rounded-xl bg-[#2563EB] text-white text-xs font-bold">
                اعتماد الجرد
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Product Movements Modal */}
      {movementsProd && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
          <div className="w-full max-w-2xl bg-white dark:bg-[#171E29] border border-[#E7EAF0] rounded-2xl p-6 space-y-4 max-h-[85vh] flex flex-col">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-extrabold">سجل حركة الصنف: {movementsProd.name}</h3>
              <button onClick={() => setMovementsProd(null)} className="text-xs font-bold text-[#7B8494]">
                إغلاق
              </button>
            </div>
            <div className="flex-1 overflow-y-auto divide-y divide-[#E7EAF0] dark:divide-slate-800 text-xs">
              {movements.length === 0 ? (
                <div className="py-8 text-center text-[#7B8494]">لا توجد حركات مسجلة لهذا الصنف.</div>
              ) : (
                movements.map((m) => (
                  <div key={String(m.id)} className="py-2.5 flex items-center justify-between gap-4">
                    <div>
                      <div className="font-bold">{String(m.notes || m.movement_type)}</div>
                      <div className="text-[11px] text-[#7B8494]">{String(m.created_at).slice(0, 16).replace('T', ' ')}</div>
                    </div>
                    <div className="text-left tabular-nums">
                      <span className={`font-extrabold ${Number(m.qty_delta) >= 0 ? 'text-emerald-600' : 'text-red-600'}`}>
                        {Number(m.qty_delta) >= 0 ? `+${m.qty_delta}` : String(m.qty_delta)}
                      </span>
                      <div className="text-[11px] text-[#7B8494]">الرصيد بعد: {String(m.qty_after)}</div>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
      {scannerTarget === 'form' && (
        <BarcodeScanner
          open={true}
          enableGlobalUsb={false}
          showTriggerButton={false}
          title="إضافة باركود للصنف (كاميرا / USB)"
          onDetected={(code) => {
            setForm((prev) => ({ ...prev, barcode: code }));
            setScannerTarget(null);
          }}
          onOpenChange={(isOpen) => {
            if (!isOpen) setScannerTarget(null);
          }}
        />
      )}
    </div>
  );
};
