import React, { useEffect, useState } from 'react';
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from 'recharts';
import { Printer, Download, Calendar } from 'lucide-react';
import * as XLSX from 'xlsx';
import type { UserSession } from '../types';
import { apiFetch, formatSyp } from '../lib/api';

interface ReportResponse {
  isAdmin: boolean;
  period: string;
  startDate: string;
  endDate: string;
  salesSummary: {
    invoice_count: number;
    total_sales_syp_minor: number;
    total_collected_syp_minor: number;
    unpaid_debts_syp_minor: number;
    total_cost_syp_minor?: number;
    accrual_profit_syp_minor?: number;
    realized_profit_syp_minor?: number;
  };
  purchaseSummary: {
    invoice_count: number;
    total_purchases_syp_minor: number;
    total_paid_syp_minor: number;
    remaining_syp_minor: number;
  };
  expensesTotalSypMinor: number;
  withdrawalsTotalSypMinor: number;
  netOperatingProfitSypMinor: number | null;
  salesProfitBreakdown: Array<{
    id: number;
    invoice_number: string;
    invoice_date: string;
    customer_name: string;
    payment_status: string;
    total_syp_minor: number;
    paid_syp_minor: number;
    remaining_syp_minor: number;
    total_profit_syp_minor?: number;
    realized_profit_syp_minor?: number;
    exchange_rate_used?: number;
  }>;
  productPerformance: Array<{
    product_id: number;
    product_name: string;
    product_code: string;
    category_name: string;
    qty_sold: number;
    revenue_syp_minor: number;
    total_profit_syp_minor?: number;
    realized_profit_syp_minor?: number;
  }>;
  categoryProfit: Array<{
    category_name: string;
    revenue_syp_minor: number;
    total_profit_syp_minor?: number;
    realized_profit_syp_minor?: number;
  }>;
  stagnantProducts: Array<{
    id: number;
    name: string;
    code: string;
    stock_qty: number;
    unit: string;
    tied_value_syp_minor: number;
  }>;
  dailySeries: Array<{ date: string; salesSyp: number; realizedProfitSyp?: number }>;
}

export const ReportsView: React.FC<{ user: UserSession }> = ({ user }) => {
  const [period, setPeriod] = useState<'daily' | 'weekly' | 'monthly' | 'yearly' | 'custom'>('monthly');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [subTab, setSubTab] = useState<'invoices' | 'products' | 'categories' | 'stagnant'>('invoices');
  const [data, setData] = useState<ReportResponse | null>(null);
  const [loading, setLoading] = useState(true);

  const isAdmin = data ? data.isAdmin : user.roleName === 'admin';

  const loadReport = async () => {
    setLoading(true);
    try {
      const p = new URLSearchParams({ period });
      if (period === 'custom' && startDate && endDate) {
        p.set('startDate', startDate);
        p.set('endDate', endDate);
      }
      const res = await apiFetch<ReportResponse>(`/api/reports?${p.toString()}`);
      setData(res);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (period !== 'custom') {
      loadReport();
    }
  }, [period]);

  const handleExportExcel = () => {
    if (!data) return;
    const wb = XLSX.utils.book_new();
    const invRows = data.salesProfitBreakdown.map((s) => {
      const base: Record<string, string | number> = {
        'رقم الفاتورة': s.invoice_number,
        التاريخ: s.invoice_date,
        العميل: s.customer_name,
        'إجمالي الفاتورة': Math.round(s.total_syp_minor / 100),
        المدفوع: Math.round(s.paid_syp_minor / 100),
        'الدين المتبقي': Math.round(s.remaining_syp_minor / 100),
      };
      if (isAdmin) {
        base['الربح المحقق على المبيع'] = Math.round((s.realized_profit_syp_minor ?? 0) / 100);
        base['سعر الصرف وقت البيع'] = s.exchange_rate_used ?? '';
      }
      return base;
    });
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(invRows), isAdmin ? 'أرباح_المبيعات' : 'سجل_المبيعات');

    const prodRows = data.productPerformance.map((p) => {
      const base: Record<string, string | number> = {
        الصنف: p.product_name,
        الكود: p.product_code,
        التصنيف: p.category_name,
        'الكمية المباعة': p.qty_sold,
        'الإيرادات (ل.س)': Math.round(p.revenue_syp_minor / 100),
      };
      if (isAdmin) {
        base['الربح المحقق (ل.س)'] = Math.round((p.realized_profit_syp_minor ?? 0) / 100);
      }
      return base;
    });
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(prodRows), 'أداء_الأصناف');
    XLSX.writeFile(wb, `mamo-financial-report-${data.startDate}-to-${data.endDate}.xlsx`);
  };

  return (
    <div className="space-y-5">
      <div className="no-print flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-extrabold">
            {isAdmin ? 'التقارير المالية والأرباح الذكية' : 'التقارير اليومية والشهرية للمبيعات'}
          </h1>
          <p className="text-xs text-[#7B8494]">
            {isAdmin
              ? 'جرد تفصيلي للمبيعات والمشتريات والمصاريف والديون وسعر الصرف وقت كل فاتورة (كل يوم بسعر صرفه الخاص دون خلط)'
              : 'جرد تفصيلي لفواتير المبيعات والمشتريات والمصاريف والديون خلال الفترة المحددة'}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={handleExportExcel}
            className="px-3.5 py-2 rounded-xl bg-white dark:bg-[#0D1326] border border-[#E7EAF0] dark:border-[#1E294B] text-xs font-bold flex items-center gap-1.5"
          >
            <Download className="w-3.5 h-3.5 text-[#2563EB]" />
            <span>تصدير Excel</span>
          </button>
          <button
            onClick={() => window.print()}
            className="px-4 py-2 rounded-xl bg-[#2563EB] text-white text-xs font-bold flex items-center gap-1.5"
          >
            <Printer className="w-3.5 h-3.5" />
            <span>تصدير PDF / طباعة التقرير</span>
          </button>
        </div>
      </div>

      {/* Period Selector */}
      <div className="no-print bg-white dark:bg-[#171E29] border border-[#E7EAF0] dark:border-slate-800 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {[
            { k: 'daily', l: 'تقرير يومي' },
            { k: 'weekly', l: 'تقرير أسبوعي' },
            { k: 'monthly', l: 'تقرير شهري' },
            { k: 'yearly', l: 'تقرير سنوي' },
            { k: 'custom', l: 'فترة مخصصة (تقويم)' },
          ].map((p) => (
            <button
              key={p.k}
              onClick={() => setPeriod(p.k as typeof period)}
              className={`px-3.5 py-2 rounded-xl text-xs font-bold transition-colors ${
                period === p.k ? 'bg-[#2563EB] text-white' : 'bg-[#F7F8FA] dark:bg-slate-800 text-[#7B8494]'
              }`}
            >
              {p.l}
            </button>
          ))}
        </div>

        {period === 'custom' && (
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <Calendar className="w-4 h-4 text-[#2563EB]" />
            <input
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              className="px-3 py-1.5 rounded-xl border bg-[#F7F8FA] dark:bg-slate-800"
            />
            <span>إلى</span>
            <input
              type="date"
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
              className="px-3 py-1.5 rounded-xl border bg-[#F7F8FA] dark:bg-slate-800"
            />
            <button
              onClick={loadReport}
              className="px-4 py-1.5 rounded-xl bg-[#2563EB] text-white font-bold"
            >
              عرض التقرير
            </button>
          </div>
        )}
      </div>

      {/* Printable Header for PDF Export */}
      <div className="hidden print-only border-b-2 border-[#2563EB] pb-4 mb-4">
        <div className="flex justify-between items-center">
          <div>
            <h2 className="text-xl font-black text-[#2563EB]">MAMO HARDWARE — متجر خردوات المامو</h2>
            <p className="text-xs text-slate-600">إدارة: أحمد نوار المامو</p>
          </div>
          <div className="text-left text-xs">
            <div className="font-bold">{isAdmin ? 'التقرير المالي والأرباح' : 'تقرير المبيعات والحركة'}</div>
            <div className="tabular-nums">الفترة: {data?.startDate} إلى {data?.endDate}</div>
          </div>
        </div>
      </div>

      {loading || !data ? (
        <div className="p-10 text-center text-xs text-[#7B8494]">جارٍ احتساب التقرير المالي من SQLite...</div>
      ) : (
        <>
          {/* Summary Grid */}
          <div className={`grid grid-cols-1 ${isAdmin ? 'sm:grid-cols-2 lg:grid-cols-4' : 'sm:grid-cols-3'} gap-4`}>
            {isAdmin && (
              <div className="bg-[#2563EB] text-white rounded-2xl p-4">
                <div className="text-xs text-blue-100">صافي الربح التشغيلي المحقق</div>
                <div className="text-xl font-black mt-1 tabular-nums">
                  {formatSyp(data.netOperatingProfitSypMinor ?? 0)}
                </div>
                <div className="text-[10px] text-blue-100 mt-1">بعد خصم المصاريف (كل فاتورة بسعر صرف يومها دون خلط)</div>
              </div>
            )}
            <div className="bg-white dark:bg-[#171E29] border border-[#E7EAF0] rounded-2xl p-4">
              <div className="text-xs text-[#7B8494]">إجمالي المبيعات ({data.salesSummary.invoice_count} فاتورة)</div>
              <div className="text-xl font-black mt-1 tabular-nums">{formatSyp(data.salesSummary.total_sales_syp_minor)}</div>
              <div className="text-[11px] text-emerald-600 font-bold mt-1 tabular-nums">
                المحصّل نقداً: {formatSyp(data.salesSummary.total_collected_syp_minor)}
              </div>
            </div>
            <div className="bg-white dark:bg-[#171E29] border border-[#E7EAF0] rounded-2xl p-4">
              <div className="text-xs text-[#7B8494]">الديون غير المسددة في الفترة</div>
              <div className="text-xl font-black text-red-600 mt-1 tabular-nums">{formatSyp(data.salesSummary.unpaid_debts_syp_minor)}</div>
              <div className="text-[10px] text-[#7B8494] mt-1">لا تُحتسب ربحاً إلا بعد التحصيل الفعلي</div>
            </div>
            <div className="bg-white dark:bg-[#171E29] border border-[#E7EAF0] rounded-2xl p-4">
              <div className="text-xs text-[#7B8494]">المشتريات / المصاريف / السحوبات</div>
              <div className="text-sm font-extrabold mt-1 tabular-nums">
                مشتريات: {formatSyp(data.purchaseSummary.total_purchases_syp_minor)}
              </div>
              <div className="text-xs text-amber-600 font-bold tabular-nums">
                مصاريف: {formatSyp(data.expensesTotalSypMinor)}
              </div>
              <div className="text-xs text-[#7B8494] tabular-nums">
                السحوبات والسلف: {formatSyp(data.withdrawalsTotalSypMinor)}
              </div>
            </div>
          </div>

          {/* Bar Chart */}
          <div className="no-print bg-white dark:bg-[#171E29] border border-[#E7EAF0] dark:border-slate-800 rounded-2xl p-5">
            <h3 className="text-sm font-bold mb-4">
              {isAdmin ? `المبيعات مقابل الأرباح المحققة (${data.startDate} ← ${data.endDate})` : `حركة المبيعات اليومية (${data.startDate} ← ${data.endDate})`}
            </h3>
            <div className="h-64 w-full" dir="ltr">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={data.dailySeries}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E7EAF0" />
                  <XAxis dataKey="date" tick={{ fontSize: 11, fill: '#7B8494' }} />
                  <YAxis tick={{ fontSize: 11, fill: '#7B8494' }} />
                  <Tooltip formatter={(val) => `${Number(val ?? 0).toLocaleString('en-US')} ل.س`} />
                  <Bar dataKey="salesSyp" name="المبيعات" fill="#2563EB" radius={[4, 4, 0, 0]} />
                  {isAdmin && <Bar dataKey="realizedProfitSyp" name="الربح المحقق" fill="#16A34A" radius={[4, 4, 0, 0]} />}
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Detailed Sub-Tabs */}
          <div className="bg-white dark:bg-[#171E29] border border-[#E7EAF0] dark:border-slate-800 rounded-2xl overflow-hidden">
            <div className="no-print p-3 border-b border-[#E7EAF0] flex flex-wrap gap-2">
              {[
                { k: 'invoices', l: isAdmin ? 'فواتير المبيعات (الربح وسعر الصرف)' : 'تفاصيل فواتير المبيعات' },
                { k: 'products', l: isAdmin ? 'الأرباح والأكثر مبيعاً حسب الصنف' : 'الأكثر مبيعاً حسب الصنف' },
                { k: 'categories', l: isAdmin ? 'الأرباح حسب التصنيف' : 'المبيعات حسب التصنيف' },
                { k: 'stagnant', l: 'الأصناف الراكدة' },
              ].map((t) => (
                <button
                  key={t.k}
                  onClick={() => setSubTab(t.k as typeof subTab)}
                  className={`px-3.5 py-1.5 rounded-xl text-xs font-bold ${
                    subTab === t.k ? 'bg-[#2563EB] text-white' : 'bg-[#F7F8FA] dark:bg-slate-800 text-[#7B8494]'
                  }`}
                >
                  {t.l}
                </button>
              ))}
            </div>

            {subTab === 'invoices' && (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="bg-[#F7F8FA] dark:bg-slate-800 text-[#7B8494] border-b border-[#E7EAF0]">
                    <tr>
                      <th className="p-3 text-right">رقم الفاتورة</th>
                      <th className="p-3 text-right">التاريخ</th>
                      <th className="p-3 text-right">العميل</th>
                      <th className="p-3 text-center">إجمالي البيع</th>
                      <th className="p-3 text-center">المدفوع</th>
                      <th className="p-3 text-center">الدين المتبقي</th>
                      {isAdmin && <th className="p-3 text-center">الربح المحقق</th>}
                      {isAdmin && <th className="p-3 text-center">سعر الصرف وقت البيع</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E7EAF0]">
                    {data.salesProfitBreakdown.map((s) => (
                      <tr key={s.id}>
                        <td className="p-3 font-bold tabular-nums">{s.invoice_number}</td>
                        <td className="p-3 tabular-nums">{s.invoice_date}</td>
                        <td className="p-3">{s.customer_name}</td>
                        <td className="p-3 text-center font-bold tabular-nums">{formatSyp(s.total_syp_minor)}</td>
                        <td className="p-3 text-center text-emerald-600 font-bold tabular-nums">{formatSyp(s.paid_syp_minor)}</td>
                        <td className="p-3 text-center text-red-600 tabular-nums">{formatSyp(s.remaining_syp_minor)}</td>
                        {isAdmin && (
                          <td className="p-3 text-center text-[#2563EB] font-extrabold tabular-nums">
                            {formatSyp(s.realized_profit_syp_minor ?? 0)}
                          </td>
                        )}
                        {isAdmin && (
                          <td className="p-3 text-center tabular-nums">
                            <span className="px-2 py-0.5 rounded-md bg-[#EAF2FF] text-[#2563EB] font-bold">
                              {typeof s.exchange_rate_used === 'number' ? `${s.exchange_rate_used.toLocaleString('en-US')} ل.س` : '—'}
                            </span>
                          </td>
                        )}
                      </tr>
                    ))}
                    {data.salesProfitBreakdown.length === 0 && (
                      <tr><td colSpan={isAdmin ? 8 : 6} className="p-8 text-center text-[#7B8494]">لا توجد مبيعات في هذه الفترة.</td></tr>
                    )}
                  </tbody>
                </table>
              </div>
            )}

            {subTab === 'products' && (
              <table className="w-full text-xs">
                <thead className="bg-[#F7F8FA] dark:bg-[#141D36] text-[#7B8494] dark:text-slate-400 border-b border-[#E7EAF0] dark:border-[#1E294B]">
                  <tr>
                    <th className="p-3 text-right">الصنف</th>
                    <th className="p-3 text-right">التصنيف</th>
                    <th className="p-3 text-center">الكمية المباعة</th>
                    <th className="p-3 text-center">الإيراد</th>
                    {isAdmin && <th className="p-3 text-center">الربح المحقق</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E7EAF0]">
                  {data.productPerformance.map((p) => (
                    <tr key={p.product_id}>
                      <td className="p-3 font-bold">{p.product_name} ({p.product_code})</td>
                      <td className="p-3 text-[#7B8494]">{p.category_name}</td>
                      <td className="p-3 text-center font-bold tabular-nums">{p.qty_sold}</td>
                      <td className="p-3 text-center tabular-nums">{formatSyp(p.revenue_syp_minor)}</td>
                      {isAdmin && (
                        <td className="p-3 text-center font-extrabold text-emerald-600 tabular-nums">
                          {formatSyp(p.realized_profit_syp_minor ?? 0)}
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            )}

            {subTab === 'categories' && (
              <table className="w-full text-xs">
                <thead className="bg-[#F7F8FA] dark:bg-[#141D36] text-[#7B8494] dark:text-slate-400 border-b border-[#E7EAF0] dark:border-[#1E294B]">
                  <tr>
                    <th className="p-3 text-right">التصنيف</th>
                    <th className="p-3 text-center">إيرادات المبيعات</th>
                    {isAdmin && <th className="p-3 text-center">الربح المحقق</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E7EAF0]">
                  {data.categoryProfit.map((c) => (
                    <tr key={c.category_name}>
                      <td className="p-3 font-bold">{c.category_name}</td>
                      <td className="p-3 text-center tabular-nums">{formatSyp(c.revenue_syp_minor)}</td>
                      {isAdmin && (
                        <td className="p-3 text-center font-extrabold text-[#2563EB] tabular-nums">
                          {formatSyp(c.realized_profit_syp_minor ?? 0)}
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            )}

            {subTab === 'stagnant' && (
              <table className="w-full text-xs">
                <thead className="bg-[#F7F8FA] dark:bg-[#141D36] text-[#7B8494] dark:text-slate-400 border-b border-[#E7EAF0] dark:border-[#1E294B]">
                  <tr>
                    <th className="p-3 text-right">الصنف الراكد</th>
                    <th className="p-3 text-center">الكمية بالمخزون</th>
                    <th className="p-3 text-center">القيمة المجمدة</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E7EAF0]">
                  {data.stagnantProducts.map((st) => (
                    <tr key={st.id}>
                      <td className="p-3 font-bold">{st.name} ({st.code})</td>
                      <td className="p-3 text-center tabular-nums">{st.stock_qty} {st.unit}</td>
                      <td className="p-3 text-center font-bold text-amber-600 tabular-nums">{formatSyp(st.tied_value_syp_minor)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </>
      )}
    </div>
  );
};
