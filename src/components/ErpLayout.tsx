import React, { useEffect, useState } from 'react';
import {
  LayoutDashboard,
  Package,
  Tags,
  ShoppingCart,
  Truck,
  Users,
  Building2,
  Receipt,
  Wallet,
  HandCoins,
  Landmark,
  BarChart3,
  UserCog,
  HardDriveDownload,
  Settings,
  Search,
  Bell,
  Lock,
  AlertTriangle,
  CheckCircle2,
  RefreshCw,
  Printer,
  MonitorPause,
  Moon,
  Sun,
} from 'lucide-react';
import type { NotificationItem, RouteKey, UserSession } from '../types';
import { apiFetch, formatArabicToday } from '../lib/api';
import { MamoLogo } from './MamoLogo';

interface ErpLayoutProps {
  user: UserSession;
  activeRoute: RouteKey;
  onNavigate: (route: RouteKey) => void;
  onLockLogout: () => void;
  storeLogoPath?: string;
  todayRate: number;
  isTodayRateUpdated: boolean;
  onRateUpdated: () => void;
  globalSearch: string;
  onGlobalSearchChange: (q: string) => void;
  onOpenPrinters: () => void;
  onEnterStandby: () => void;
  defaultPrinterName?: string;
  children: React.ReactNode;
}

const NAV_ITEMS: Array<{ key: RouteKey; label: string; icon: React.ComponentType<{ className?: string }>; perm?: string }> = [
  { key: 'dashboard', label: 'الرئيسية', icon: LayoutDashboard },
  { key: 'products', label: 'المنتجات والمخزون', icon: Package, perm: 'products' },
  { key: 'categories', label: 'التصنيفات والصرف', icon: Tags, perm: 'categories' },
  { key: 'sales', label: 'المبيعات', icon: ShoppingCart, perm: 'sales' },
  { key: 'purchases', label: 'المشتريات', icon: Truck, perm: 'purchases' },
  { key: 'customers', label: 'العملاء', icon: Users, perm: 'customers' },
  { key: 'suppliers', label: 'الموردون', icon: Building2, perm: 'suppliers' },
  { key: 'debts', label: 'الديون والدفعات', icon: HandCoins, perm: 'debts' },
  { key: 'expenses', label: 'المصاريف', icon: Receipt, perm: 'expenses' },
  { key: 'withdrawals', label: 'السحوبات والسلف', icon: Wallet, perm: 'withdrawals' },
  { key: 'cashbox', label: 'الصندوق والحركات', icon: Landmark, perm: 'cashbox' },
  { key: 'reports', label: 'التقارير المالية', icon: BarChart3, perm: 'reports' },
  { key: 'users', label: 'المستخدمون', icon: UserCog, perm: 'users' },
  { key: 'backups', label: 'النسخ الاحتياطي', icon: HardDriveDownload, perm: 'backup' },
  { key: 'settings', label: 'الإعدادات والأداء', icon: Settings, perm: 'settings' },
];

export const ErpLayout: React.FC<ErpLayoutProps> = ({
  user,
  activeRoute,
  onNavigate,
  onLockLogout,
  storeLogoPath,
  todayRate,
  isTodayRateUpdated,
  onRateUpdated,
  globalSearch,
  onGlobalSearchChange,
  onOpenPrinters,
  onEnterStandby,
  defaultPrinterName,
  children,
}) => {
  const [notifOpen, setNotifOpen] = useState(false);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [quickRateOpen, setQuickRateOpen] = useState(false);
  const [quickRateVal, setQuickRateVal] = useState(String(todayRate || 15000));
  const [savingRate, setSavingRate] = useState(false);
  const [isDarkTheme, setIsDarkTheme] = useState(() =>
    typeof document !== 'undefined' ? document.documentElement.classList.contains('dark') : true
  );

  const handleToggleTheme = async () => {
    const nextDark = !isDarkTheme;
    setIsDarkTheme(nextDark);
    document.documentElement.classList.toggle('dark', nextDark);
    if (user.roleName === 'admin' || user.permissions.settings) {
      try {
        await apiFetch('/api/settings', {
          method: 'PUT',
          body: JSON.stringify({ theme_mode: nextDark ? 'dark' : 'light' }),
        });
      } catch {
        // ignore if non-admin
      }
    }
  };

  const loadNotifications = async () => {
    try {
      const list = await apiFetch<NotificationItem[]>('/api/notifications');
      setNotifications(list);
    } catch {
      // ignore transient error
    }
  };

  useEffect(() => {
    loadNotifications();
    const timer = setInterval(loadNotifications, 30000);
    return () => clearInterval(timer);
  }, [activeRoute, isTodayRateUpdated]);

  useEffect(() => {
    setQuickRateVal(String(todayRate || 15000));
  }, [todayRate]);

  const unreadCount = notifications.filter((n) => n.is_read === 0).length;

  const handleMarkRead = async (n: NotificationItem) => {
    try {
      await apiFetch(`/api/notifications/${n.id}/read`, { method: 'POST' });
      setNotifications((prev) => prev.map((x) => (x.id === n.id ? { ...x, is_read: 1 } : x)));
      if (n.target_route) {
        onNavigate(n.target_route);
        setNotifOpen(false);
      }
    } catch {
      // ignore
    }
  };

  const handleMarkAllRead = async () => {
    await apiFetch('/api/notifications/read-all', { method: 'POST' });
    setNotifications((prev) => prev.map((x) => ({ ...x, is_read: 1 })));
  };

  const handleSaveQuickRate = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingRate(true);
    try {
      await apiFetch('/api/exchange-rates', {
        method: 'POST',
        body: JSON.stringify({ usdToSyp: Number(quickRateVal) }),
      });
      setQuickRateOpen(false);
      onRateUpdated();
      await loadNotifications();
    } finally {
      setSavingRate(false);
    }
  };

  const visibleNav = NAV_ITEMS.filter(
    (item) => !item.perm || user.roleName === 'admin' || Boolean(user.permissions[item.perm])
  );

  return (
    <div className="min-h-screen flex bg-[#F7F8FA] dark:bg-[#050816] milky-way-shell text-[#202938] dark:text-slate-100">
      {/* Right Sidebar (RTL) */}
      <aside className="no-print w-64 shrink-0 bg-white dark:bg-[#0D1326]/92 dark:backdrop-blur-md border-l border-[#E7EAF0] dark:border-[#1E294B] flex flex-col sticky top-0 h-screen">
        <div className="p-4 border-b border-[#E7EAF0] dark:border-[#1E294B]">
          <MamoLogo customLogoPath={storeLogoPath} size="md" showText />
          <div className="mt-2.5 text-[11px] font-semibold text-[#7B8494] dark:text-slate-400">
            إدارة: <span className="text-[#202938] dark:text-slate-100 font-bold">أحمد نوار المامو</span>
          </div>
        </div>

        <nav className="flex-1 overflow-y-auto p-3 space-y-1">
          {visibleNav.map((item) => {
            const Icon = item.icon;
            const active = activeRoute === item.key;
            const displayLabel =
              item.key === 'categories' && user.roleName !== 'admin' ? 'التصنيفات' : item.label;
            return (
              <button
                key={item.key}
                onClick={() => onNavigate(item.key)}
                className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm font-semibold transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-[#2563EB] text-white shadow-sm'
                    : 'text-[#202938] dark:text-slate-300 hover:bg-[#EAF2FF]/70 dark:hover:bg-[#141D36] hover:text-[#2563EB] dark:hover:text-sky-300'
                }`}
              >
                <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-white' : 'text-[#7B8494] dark:text-slate-400'}`} />
                <span className="truncate">{displayLabel}</span>
              </button>
            );
          })}
        </nav>

        <div className="p-3 border-t border-[#E7EAF0] dark:border-[#1E294B]">
          <button
            onClick={onLockLogout}
            className="w-full flex items-center justify-center gap-2 px-3 py-2.5 rounded-xl border border-[#E7EAF0] dark:border-[#1E294B] bg-[#F7F8FA] dark:bg-[#141D36] hover:bg-red-50 hover:border-red-200 hover:text-red-700 dark:hover:bg-red-950/40 text-xs font-bold transition-colors whitespace-nowrap"
          >
            <Lock className="w-4 h-4" />
            <span>قفل الحساب / تبديل الموظف</span>
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Bar */}
        <header className="no-print h-16 bg-white dark:bg-[#0D1326]/88 dark:backdrop-blur-md border-b border-[#E7EAF0] dark:border-[#1E294B] px-6 flex items-center justify-between gap-6 sticky top-0 z-30">
          {/* Search Input */}
          <div className="relative w-full max-w-md">
            <Search className="w-4 h-4 text-[#7B8494] dark:text-slate-400 absolute right-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={globalSearch}
              onChange={(e) => onGlobalSearchChange(e.target.value)}
              placeholder="ابحث عن منتج أو فاتورة أو عميل أو مورد..."
              className="w-full pr-10 pl-4 py-2 rounded-xl border border-[#E7EAF0] dark:border-[#1E294B] bg-[#F7F8FA] dark:bg-[#141D36] text-sm focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
            />
          </div>

          {/* Date, Exchange Rate, Notifications, User Profile */}
          <div className="flex items-center gap-4 shrink-0">
            <div className="hidden xl:block text-xs font-semibold text-[#7B8494] whitespace-nowrap">
              {formatArabicToday()}
            </div>

            {/* Daily USD Exchange Rate Button (Manager Only) */}
            {user.roleName === 'admin' && (
              <button
                onClick={() => setQuickRateOpen((v) => !v)}
                className={`flex items-center gap-2 px-3 py-1.5 rounded-xl border text-xs font-bold whitespace-nowrap transition-colors ${
                  isTodayRateUpdated
                    ? 'bg-[#EAF2FF] border-[#2563EB]/25 text-[#2563EB] dark:bg-blue-950/40 dark:text-blue-300'
                    : 'bg-amber-50 border-amber-300 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300'
                }`}
                title="سعر صرف الدولار لليوم (للمدير فقط)"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span className="tabular-nums">
                  1$ = {(todayRate || 15000).toLocaleString('en-US')} ل.س
                </span>
                {!isTodayRateUpdated && <span className="text-[11px] font-extrabold">(يحتاج تحديث)</span>}
              </button>
            )}

            {/* Printer Hub Icon Button (USB / Wi-Fi / Bluetooth) */}
            <button
              type="button"
              onClick={onOpenPrinters}
              className="flex items-center gap-1.5 px-2.5 py-2 rounded-xl border border-[#E7EAF0] dark:border-[#1E294B] bg-[#F7F8FA] dark:bg-[#141D36] hover:bg-[#EAF2FF] dark:hover:bg-[#1A2647] hover:text-[#2563EB] dark:hover:text-sky-300 transition-colors text-xs font-bold whitespace-nowrap"
              title={defaultPrinterName ? `إعدادات الطابعات — الافتراضية: ${defaultPrinterName}` : 'وصل الطابعة (USB / Wi-Fi / Bluetooth)'}
              aria-label="وصل وإعداد الطابعات"
            >
              <Printer className="w-4 h-4 text-[#2563EB] dark:text-sky-400" />
              <span className="hidden lg:inline">{defaultPrinterName || 'الطابعات'}</span>
            </button>

            {/* Standby Splash Lock Button */}
            <button
              type="button"
              onClick={onEnterStandby}
              className="flex items-center gap-1.5 px-2.5 py-2 rounded-xl border border-[#E7EAF0] dark:border-[#1E294B] bg-[#F7F8FA] dark:bg-[#141D36] hover:bg-[#EAF2FF] dark:hover:bg-[#1A2647] hover:text-[#2563EB] dark:hover:text-sky-300 transition-colors text-xs font-bold whitespace-nowrap"
              title="تفعيل شاشة الوقوف لحماية البيانات"
              aria-label="شاشة الوقوف"
            >
              <MonitorPause className="w-4 h-4 text-[#202938] dark:text-slate-200" />
              <span className="hidden xl:inline">شاشة الوقوف</span>
            </button>

            {/* Milky Way Night / Day Quick Switcher */}
            <button
              type="button"
              onClick={handleToggleTheme}
              className="p-2 rounded-xl border border-[#E7EAF0] dark:border-[#1E294B] bg-[#F7F8FA] dark:bg-[#141D36] hover:bg-[#EAF2FF] dark:hover:bg-[#1A2647] transition-colors"
              title={isDarkTheme ? 'التبديل إلى الوضع النهاري' : 'التبديل إلى ثيمة مجرة درب التبانة الليلية'}
              aria-label="تبديل الثيمة الليلية أو النهارية"
            >
              {isDarkTheme ? (
                <Sun className="w-4 h-4 text-amber-300" />
              ) : (
                <Moon className="w-4 h-4 text-[#2563EB]" />
              )}
            </button>

            {/* Notifications Bell */}
            <div className="relative">
              <button
                onClick={() => setNotifOpen((o) => !o)}
                className="relative p-2 rounded-xl border border-[#E7EAF0] dark:border-[#1E294B] bg-[#F7F8FA] dark:bg-[#141D36] hover:bg-[#EAF2FF] dark:hover:bg-[#1A2647] transition-colors"
                aria-label="الإشعارات"
              >
                <Bell className="w-4 h-4 text-[#202938] dark:text-slate-200" />
                {unreadCount > 0 && (
                  <span className="absolute -top-1.5 -left-1.5 min-w-5 h-5 px-1 rounded-full bg-red-600 text-white text-[10px] font-bold flex items-center justify-center tabular-nums">
                    {unreadCount}
                  </span>
                )}
              </button>

              {notifOpen && (
                <div className="absolute left-0 mt-2 w-96 bg-white dark:bg-[#171E29] border border-[#E7EAF0] dark:border-slate-700 rounded-2xl shadow-xl z-50 overflow-hidden">
                  <div className="p-3.5 border-b border-[#E7EAF0] dark:border-slate-800 flex items-center justify-between">
                    <span className="text-sm font-bold">مركز التنبيهات الذكية</span>
                    {notifications.length > 0 && (
                      <button
                        onClick={handleMarkAllRead}
                        className="text-xs font-semibold text-[#2563EB] hover:underline"
                      >
                        تحديد الكل كمقروء
                      </button>
                    )}
                  </div>
                  <div className="max-h-96 overflow-y-auto divide-y divide-[#E7EAF0] dark:divide-slate-800">
                    {notifications.length === 0 ? (
                      <div className="p-6 text-center text-xs text-[#7B8494]">
                        <CheckCircle2 className="w-6 h-6 text-emerald-600 mx-auto mb-2" />
                        لا توجد تنبيهات نشطة حالياً
                      </div>
                    ) : (
                      notifications.map((n) => (
                        <button
                          key={n.id}
                          onClick={() => handleMarkRead(n)}
                          className={`w-full text-right p-3.5 hover:bg-[#F7F8FA] dark:hover:bg-slate-800 transition-colors ${
                            n.is_read === 0 ? 'bg-[#EAF2FF]/40 dark:bg-blue-950/20' : ''
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span
                              className={`text-xs font-bold ${
                                n.severity === 'critical'
                                  ? 'text-red-600'
                                  : n.severity === 'warning'
                                  ? 'text-amber-600'
                                  : 'text-[#2563EB]'
                              }`}
                            >
                              {n.title}
                            </span>
                            {n.is_read === 0 && (
                              <span className="text-[10px] font-bold text-[#2563EB]">جديد</span>
                            )}
                          </div>
                          <p className="text-xs text-[#7B8494] mt-1 leading-relaxed">{n.message}</p>
                        </button>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Active User Badge */}
            <div className="flex items-center gap-2.5 pr-3 border-r border-[#E7EAF0] dark:border-slate-800">
              <div className="w-9 h-9 rounded-full bg-[#2563EB] text-white font-bold text-sm flex items-center justify-center shrink-0">
                {user.fullName.charAt(0)}
              </div>
              <div className="leading-tight hidden sm:block">
                <div className="text-xs font-bold text-[#202938] dark:text-white whitespace-nowrap">
                  {user.fullName}
                </div>
                <div className="text-[11px] text-[#7B8494] whitespace-nowrap">{user.jobTitle}</div>
              </div>
            </div>
          </div>
        </header>

        {/* Daily Exchange Rate Reminder Banner (Manager Only) */}
        {user.roleName === 'admin' && !isTodayRateUpdated && (
          <div className="no-print bg-amber-50 dark:bg-amber-950/40 border-b border-amber-200 dark:border-amber-800 px-6 py-2.5 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-xs font-bold text-amber-900 dark:text-amber-200">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
              <span>
                تذكير: لم يتم تحديث سعر صرف الدولار لليوم بعد! السعر المستخدم مؤقتاً هو{' '}
                {(todayRate || 15000).toLocaleString('en-US')} ل.س.
              </span>
            </div>
            <button
              onClick={() => setQuickRateOpen(true)}
              className="px-3 py-1 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold transition-colors whitespace-nowrap"
            >
              تحديث سعر صرف اليوم الآن
            </button>
          </div>
        )}

        {/* Quick Exchange Rate Modal (Manager Only) */}
        {user.roleName === 'admin' && quickRateOpen && (
          <div className="no-print fixed inset-0 z-50 bg-black/35 flex items-center justify-center p-4">
            <form
              onSubmit={handleSaveQuickRate}
              className="w-full max-w-md bg-white dark:bg-[#171E29] border border-[#E7EAF0] dark:border-slate-700 rounded-2xl p-6 shadow-xl space-y-4"
            >
              <h3 className="text-lg font-bold">تثبيت سعر صرف الدولار لليوم</h3>
              <p className="text-xs text-[#7B8494]">
                يُحفظ هذا السعر لتاريخ اليوم فقط ولا يؤثر على أسعار أو أرباح فواتير الأيام السابقة.
              </p>
              <div>
                <label className="block text-xs font-semibold mb-1.5">سعر 1 دولار أمريكي بالليرة السورية (ل.س)</label>
                <input
                  type="number"
                  required
                  min={1}
                  value={quickRateVal}
                  onChange={(e) => setQuickRateVal(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-[#E7EAF0] dark:border-slate-700 bg-[#F7F8FA] dark:bg-slate-800 text-sm font-bold tabular-nums"
                />
              </div>
              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setQuickRateOpen(false)}
                  className="px-4 py-2 rounded-xl border border-[#E7EAF0] dark:border-slate-700 text-xs font-bold"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  disabled={savingRate}
                  className="px-4 py-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-bold"
                >
                  {savingRate ? 'جارٍ الحفظ...' : 'تثبيت سعر اليوم'}
                </button>
              </div>
            </form>
          </div>
        )}

        {/* Viewport Content */}
        <main className="flex-1 p-6">{children}</main>
      </div>
    </div>
  );
};
