import React, { useEffect, useState } from 'react';
import {
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  PieChart,
  Pie,
  Cell,
} from 'recharts';
import {
  TrendingUp,
  Package,
  Truck,
  ShoppingCart,
  AlertTriangle,
  ArrowUpLeft,
  Plus,
} from 'lucide-react';
import type { RouteKey } from '../types';
import { apiFetch, formatSyp } from '../lib/api';

interface DashboardData {
  isAdmin: boolean;
  totalSalesSypMinor: number;
  totalPurchasesSypMinor: number;
  realizedGrossProfitSypMinor: number | null;
  netOperatingProfitSypMinor: number | null;
  totalExpensesSypMinor: number;
  todayExpensesSypMinor: number;
  monthExpensesSypMinor: number;
  monthWithdrawalsSypMinor: number;
  customerDebtsSypMinor: number;
  supplierDebtsSypMinor: number;
  supplierPaidSypMinor: number;
  cashboxBalanceSypMinor: number;
  stockStats: {
    item_count: number;
    total_units: number;
    inventory_value_syp_minor: number;
    low_stock_count: number;
  };
  last7Days: Array<{ date: string; salesSyp: number; realizedProfitSyp?: number }>;
  salesByCategory: Array<{ name: string; value: number }>;
}

const CHART_COLORS = ['#2563EB', '#60A5FA', '#94A3B8', '#3B82F6', '#CBD5E1', '#1D4ED8'];

export const DashboardView: React.FC<{ onNavigate: (r: RouteKey) => void }> = ({ onNavigate }) => {
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    apiFetch<DashboardData>('/api/dashboard')
      .then((res) => {
        if (active) setData(res);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  if (loading) {
    return (
      <div className="space-y-6 animate-pulse">
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-32 rounded-2xl bg-white dark:bg-[#171E29] border border-[#E7EAF0] dark:border-slate-800" />
          ))}
        </div>
        <div className="h-72 rounded-2xl bg-white dark:bg-[#171E29] border border-[#E7EAF0] dark:border-slate-800" />
      </div>
    );
  }

  if (!data) return null;

  const isBrandNewEmpty =
    data.stockStats.item_count === 0 &&
    data.totalSalesSypMinor === 0 &&
    data.totalPurchasesSypMinor === 0;

  return (
    <div className="space-y-6">
      {/* Header Row */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-extrabold text-[#202938] dark:text-white">لوحة التحكم الرئيسية</h1>
          <p className="text-xs text-[#7B8494] mt-0.5">
            مؤشرات مالية ومخزنية حية مباشرة من قاعدة بيانات SQLite المحلية
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => onNavigate('sales')}
            className="px-4 py-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-bold flex items-center gap-1.5 transition-colors whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            <span>فاتورة مبيعات جديدة</span>
          </button>
          <button
            onClick={() => onNavigate('products')}
            className="px-4 py-2 rounded-xl bg-white dark:bg-[#171E29] border border-[#E7EAF0] dark:border-slate-700 hover:bg-[#EAF2FF]/60 text-xs font-bold transition-colors whitespace-nowrap"
          >
            إدارة المنتجات
          </button>
        </div>
      </div>

      {/* Empty Start Guidance Banner */}
      {isBrandNewEmpty && (
        <div className="bg-white dark:bg-[#171E29] border border-[#2563EB]/30 rounded-2xl p-6 flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1">
            <h2 className="text-base font-bold text-[#202938] dark:text-white">
              مرحباً بك في متجر خردوات المامو — قاعدة البيانات جاهزة ونظيفة
            </h2>
            <p className="text-xs text-[#7B8494]">
              ابدأ بتثبيت سعر صرف الدولار لليوم، ثم أضف التصنيفات والمنتجات يدوياً أو عبر استيراد قالب Excel.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={() => onNavigate('categories')}
              className="px-4 py-2 rounded-xl bg-[#EAF2FF] text-[#2563EB] text-xs font-bold hover:bg-blue-100 transition-colors"
            >
              التصنيفات وأسعار الصرف
            </button>
            <button
              onClick={() => onNavigate('products')}
              className="px-4 py-2 rounded-xl bg-[#2563EB] text-white text-xs font-bold hover:bg-[#1D4ED8] transition-colors"
            >
              إضافة أو استيراد منتجات
            </button>
          </div>
        </div>
      )}

      {/* Primary 4 KPI Cards (Matches Attached Screenshot Layout) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        {/* Highlighted Royal Blue Card: Net Profit (Admin Only) OR Cashbox Balance (Employee) */}
        {data.isAdmin ? (
          <div className="rounded-2xl bg-[#2563EB] text-white p-5 shadow-sm flex flex-col justify-between">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-blue-100">صافي الربح التشغيلي المحقق</span>
              <div className="w-9 h-9 rounded-xl bg-white/15 flex items-center justify-center">
                <TrendingUp className="w-4 h-4 text-white" />
              </div>
            </div>
            <div className="mt-4">
              <div className="text-2xl font-black tabular-nums">
                {formatSyp(data.netOperatingProfitSypMinor ?? 0)}
              </div>
              <div className="text-[11px] text-blue-100 mt-1">
                يُحتسب من المبالغ المحصلة فعلياً فقط (دون الديون)
              </div>
            </div>
          </div>
        ) : (
          <div className="rounded-2xl bg-[#2563EB] text-white p-5 shadow-sm flex flex-col justify-between">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-blue-100">رصيد الصندوق الحالي</span>
              <div className="w-9 h-9 rounded-xl bg-white/15 flex items-center justify-center">
                <ShoppingCart className="w-4 h-4 text-white" />
              </div>
            </div>
            <div className="mt-4">
              <div className="text-2xl font-black tabular-nums">
                {formatSyp(data.cashboxBalanceSypMinor)}
              </div>
              <div className="text-[11px] text-blue-100 mt-1">
                نقدي + تحويل بنكي (خاص بصلاحيات الموظف)
              </div>
            </div>
          </div>
        )}

        {/* Inventory Card */}
        <div className="rounded-2xl bg-white dark:bg-[#171E29] border border-[#E7EAF0] dark:border-slate-800 p-5 flex flex-col justify-between">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-[#7B8494]">المخزون الحالي</span>
            <div className="w-9 h-9 rounded-xl bg-[#EAF2FF] dark:bg-slate-800 flex items-center justify-center">
              <Package className="w-4 h-4 text-[#2563EB]" />
            </div>
          </div>
          <div className="mt-4">
            <div className="text-2xl font-black text-[#202938] dark:text-white tabular-nums">
              {data.stockStats.item_count.toLocaleString('en-US')} <span className="text-sm font-bold text-[#7B8494]">صنف</span>
            </div>
            <div className="flex items-center justify-between text-[11px] mt-1">
              <span className="text-[#7B8494] tabular-nums">
                القيمة: {formatSyp(data.stockStats.inventory_value_syp_minor)}
              </span>
              {data.stockStats.low_stock_count > 0 && (
                <button
                  onClick={() => onNavigate('products')}
                  className="text-red-600 font-bold flex items-center gap-1 hover:underline"
                >
                  <AlertTriangle className="w-3 h-3" />
                  <span>{data.stockStats.low_stock_count} نقص</span>
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Purchases Card */}
        <div className="rounded-2xl bg-white dark:bg-[#171E29] border border-[#E7EAF0] dark:border-slate-800 p-5 flex flex-col justify-between">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-[#7B8494]">إجمالي المشتريات</span>
            <div className="w-9 h-9 rounded-xl bg-[#EAF2FF] dark:bg-slate-800 flex items-center justify-center">
              <Truck className="w-4 h-4 text-[#2563EB]" />
            </div>
          </div>
          <div className="mt-4">
            <div className="text-2xl font-black text-[#202938] dark:text-white tabular-nums">
              {formatSyp(data.totalPurchasesSypMinor)}
            </div>
            <div className="text-[11px] text-[#7B8494] mt-1 tabular-nums">
              المدفوع للموردين: {formatSyp(data.supplierPaidSypMinor)}
            </div>
          </div>
        </div>

        {/* Sales Card */}
        <div className="rounded-2xl bg-white dark:bg-[#171E29] border border-[#E7EAF0] dark:border-slate-800 p-5 flex flex-col justify-between">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-[#7B8494]">إجمالي المبيعات</span>
            <div className="w-9 h-9 rounded-xl bg-[#EAF2FF] dark:bg-slate-800 flex items-center justify-center">
              <ShoppingCart className="w-4 h-4 text-[#2563EB]" />
            </div>
          </div>
          <div className="mt-4">
            <div className="text-2xl font-black text-[#202938] dark:text-white tabular-nums">
              {formatSyp(data.totalSalesSypMinor)}
            </div>
            {data.isAdmin && data.realizedGrossProfitSypMinor !== null ? (
              <div className="text-[11px] text-emerald-600 font-semibold mt-1 tabular-nums">
                إجمالي ربح البيع المحصل: {formatSyp(data.realizedGrossProfitSypMinor)}
              </div>
            ) : (
              <div className="text-[11px] text-[#7B8494] mt-1">حركة المبيعات المسجلة</div>
            )}
          </div>
        </div>
      </div>

      {/* Financial Strip: Debts, Expenses, Withdrawals, Cashbox */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <button
          onClick={() => onNavigate('debts')}
          className="text-right p-4 rounded-xl bg-white dark:bg-[#171E29] border border-[#E7EAF0] dark:border-slate-800 hover:border-[#2563EB]/40 transition-colors"
        >
          <div className="text-[11px] font-semibold text-[#7B8494] flex items-center justify-between">
            <span>ديون العملاء</span>
            <ArrowUpLeft className="w-3.5 h-3.5 text-[#7B8494]" />
          </div>
          <div className="text-base font-extrabold text-amber-600 mt-1 tabular-nums">
            {formatSyp(data.customerDebtsSypMinor)}
          </div>
        </button>

        <button
          onClick={() => onNavigate('suppliers')}
          className="text-right p-4 rounded-xl bg-white dark:bg-[#171E29] border border-[#E7EAF0] dark:border-slate-800 hover:border-[#2563EB]/40 transition-colors"
        >
          <div className="text-[11px] font-semibold text-[#7B8494] flex items-center justify-between">
            <span>ديون الموردين</span>
            <ArrowUpLeft className="w-3.5 h-3.5 text-[#7B8494]" />
          </div>
          <div className="text-base font-extrabold text-red-600 mt-1 tabular-nums">
            {formatSyp(data.supplierDebtsSypMinor)}
          </div>
        </button>

        <button
          onClick={() => onNavigate('expenses')}
          className="text-right p-4 rounded-xl bg-white dark:bg-[#171E29] border border-[#E7EAF0] dark:border-slate-800 hover:border-[#2563EB]/40 transition-colors"
        >
          <div className="text-[11px] font-semibold text-[#7B8494] flex items-center justify-between">
            <span>مصاريف اليوم / الشهر</span>
            <ArrowUpLeft className="w-3.5 h-3.5 text-[#7B8494]" />
          </div>
          <div className="text-base font-extrabold text-[#202938] dark:text-white mt-1 tabular-nums">
            {formatSyp(data.monthExpensesSypMinor)}
          </div>
          <div className="text-[10px] text-[#7B8494] tabular-nums">
            اليوم: {formatSyp(data.todayExpensesSypMinor)}
          </div>
        </button>

        <button
          onClick={() => onNavigate('withdrawals')}
          className="text-right p-4 rounded-xl bg-white dark:bg-[#171E29] border border-[#E7EAF0] dark:border-slate-800 hover:border-[#2563EB]/40 transition-colors"
        >
          <div className="text-[11px] font-semibold text-[#7B8494] flex items-center justify-between">
            <span>سحوبات المالك (الشهر)</span>
            <ArrowUpLeft className="w-3.5 h-3.5 text-[#7B8494]" />
          </div>
          <div className="text-base font-extrabold text-[#202938] dark:text-white mt-1 tabular-nums">
            {formatSyp(data.monthWithdrawalsSypMinor)}
          </div>
        </button>

        <button
          onClick={() => onNavigate('cashbox')}
          className="text-right p-4 rounded-xl bg-white dark:bg-[#171E29] border border-[#E7EAF0] dark:border-slate-800 hover:border-[#2563EB]/40 transition-colors col-span-2 lg:col-span-1"
        >
          <div className="text-[11px] font-semibold text-[#7B8494] flex items-center justify-between">
            <span>رصيد الصندوق الحالي</span>
            <ArrowUpLeft className="w-3.5 h-3.5 text-[#7B8494]" />
          </div>
          <div className="text-base font-extrabold text-emerald-600 mt-1 tabular-nums">
            {formatSyp(data.cashboxBalanceSypMinor)}
          </div>
        </button>
      </div>

      {/* Charts Row */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* 7-Day Sales Line/Area Chart */}
        <div className="lg:col-span-2 bg-white dark:bg-[#171E29] border border-[#E7EAF0] dark:border-slate-800 rounded-2xl p-5">
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-sm font-bold text-[#202938] dark:text-white">
              {data.isAdmin ? 'المبيعات والأرباح المحققة خلال آخر 7 أيام' : 'المبيعات خلال آخر 7 أيام'}
            </h3>
            <span className="text-xs text-[#7B8494]">بالليرة السورية (ل.س)</span>
          </div>
          <div className="h-64 w-full" dir="ltr">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={data.last7Days}>
                <defs>
                  <linearGradient id="mamoSalesGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#2563EB" stopOpacity={0.25} />
                    <stop offset="95%" stopColor="#2563EB" stopOpacity={0.02} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="#E7EAF0" />
                <XAxis dataKey="date" tick={{ fontSize: 11, fill: '#7B8494' }} />
                <YAxis tick={{ fontSize: 11, fill: '#7B8494' }} />
                <Tooltip
                  formatter={(val, name) => [
                    `${Number(val ?? 0).toLocaleString('en-US')} ل.س`,
                    name === 'salesSyp' ? 'المبيعات' : 'الربح المحقق',
                  ]}
                />
                <Area
                  type="monotone"
                  dataKey="salesSyp"
                  stroke="#2563EB"
                  strokeWidth={2.5}
                  fill="url(#mamoSalesGrad)"
                />
                {data.isAdmin && (
                  <Area
                    type="monotone"
                    dataKey="realizedProfitSyp"
                    stroke="#16A34A"
                    strokeWidth={2}
                    fillOpacity={0}
                  />
                )}
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Category Sales Donut Chart */}
        <div className="bg-white dark:bg-[#171E29] border border-[#E7EAF0] dark:border-slate-800 rounded-2xl p-5 flex flex-col">
          <h3 className="text-sm font-bold text-[#202938] dark:text-white mb-4">
            توزيع المبيعات حسب الفئة
          </h3>
          {data.salesByCategory.length === 0 ? (
            <div className="flex-1 flex items-center justify-center text-xs text-[#7B8494] text-center py-12">
              لا توجد مبيعات مسجلة بعد لعرض التوزيع حسب التصنيف.
            </div>
          ) : (
            <div className="flex-1 flex flex-col justify-between">
              <div className="h-48 w-full" dir="ltr">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={data.salesByCategory}
                      dataKey="value"
                      nameKey="name"
                      cx="50%"
                      cy="50%"
                      innerRadius={48}
                      outerRadius={76}
                      paddingAngle={2}
                    >
                      {data.salesByCategory.map((_entry, idx) => (
                        <Cell key={idx} fill={CHART_COLORS[idx % CHART_COLORS.length]} />
                      ))}
                    </Pie>
                    <Tooltip formatter={(val) => `${Number(val ?? 0).toLocaleString('en-US')} ل.س`} />
                  </PieChart>
                </ResponsiveContainer>
              </div>
              <div className="space-y-1.5 mt-2">
                {data.salesByCategory.map((cat, idx) => (
                  <div key={cat.name} className="flex items-center justify-between text-xs">
                    <div className="flex items-center gap-2">
                      <span
                        className="w-2.5 h-2.5 rounded-sm shrink-0"
                        style={{ backgroundColor: CHART_COLORS[idx % CHART_COLORS.length] }}
                      />
                      <span className="text-[#202938] dark:text-slate-200 font-medium">{cat.name}</span>
                    </div>
                    <span className="font-bold tabular-nums text-[#7B8494]">
                      {cat.value.toLocaleString('en-US')} ل.س
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
