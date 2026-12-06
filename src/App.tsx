import React, { useCallback, useEffect, useState } from 'react';
import type { AuthStatus, PrintInvoicePayload, RouteKey, UserSession } from './types';
import { apiFetch, setAuthToken } from './lib/api';
import { SplashScreen } from './components/SplashScreen';
import { AuthScreen } from './components/AuthScreen';
import { ErpLayout } from './components/ErpLayout';
import { DashboardView } from './components/DashboardView';
import { ProductsView } from './components/ProductsView';
import { CategoriesAndRatesView } from './components/CategoriesAndRatesView';
import { SalesPosView } from './components/SalesPosView';
import { PurchasesView } from './components/PurchasesView';
import { CustomersView, DebtsView } from './components/CustomersAndDebtsView';
import { SuppliersView } from './components/SuppliersView';
import { ExpensesView } from './components/ExpensesView';
import { CashboxView, WithdrawalsView } from './components/WithdrawalsAndCashboxView';
import { ReportsView } from './components/ReportsView';
import { UsersView } from './components/UsersView';
import { BackupsView, SettingsAndDiagnosticsView } from './components/BackupsAndSettingsView';
import { InvoicePrintModal } from './components/InvoicePrintModal';

export default function App() {
  const [showSplash, setShowSplash] = useState(true);
  const [authStatus, setAuthStatus] = useState<AuthStatus | null>(null);
  const [user, setUser] = useState<UserSession | null>(null);
  const [activeRoute, setActiveRoute] = useState<RouteKey>('dashboard');
  const [todayRate, setTodayRate] = useState(15000);
  const [isTodayRateUpdated, setIsTodayRateUpdated] = useState(false);
  const [globalSearch, setGlobalSearch] = useState('');
  const [printPayload, setPrintPayload] = useState<PrintInvoicePayload | null>(null);

  const loadAuthStatus = useCallback(async () => {
    const status = await apiFetch<AuthStatus>('/api/auth/status');
    setAuthStatus(status);
    document.documentElement.classList.toggle('dark', status.themeMode === 'dark');
  }, []);

  const refreshMe = useCallback(async () => {
    try {
      const me = await apiFetch<{
        user: UserSession;
        todayRate: number | null;
        isTodayRateUpdated: boolean;
      }>('/api/auth/me');
      setUser(me.user);
      setTodayRate(me.todayRate ?? 0);
      setIsTodayRateUpdated(me.isTodayRateUpdated);
    } catch {
      setUser(null);
      setAuthToken(null);
    }
  }, []);

  useEffect(() => {
    loadAuthStatus();
  }, [loadAuthStatus]);

  const handleLockLogout = useCallback(async () => {
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // ignore
    }
    setAuthToken(null);
    setUser(null);
    setActiveRoute('dashboard');
    await loadAuthStatus();
  }, [loadAuthStatus]);

  // Auto-lock on inactivity (15 mins default)
  useEffect(() => {
    if (!user) return;
    let timer: ReturnType<typeof setTimeout>;
    const resetTimer = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        handleLockLogout();
      }, 15 * 60 * 1000);
    };
    window.addEventListener('mousemove', resetTimer);
    window.addEventListener('keydown', resetTimer);
    resetTimer();
    return () => {
      clearTimeout(timer);
      window.removeEventListener('mousemove', resetTimer);
      window.removeEventListener('keydown', resetTimer);
    };
  }, [user, handleLockLogout]);

  if (showSplash) {
    return (
      <SplashScreen
        customLogoPath={authStatus?.storeLogoPath}
        managerName={authStatus?.managerName || 'أحمد نوار المامو'}
        onFinish={() => setShowSplash(false)}
      />
    );
  }

  if (!authStatus) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F7F8FA] text-sm font-bold text-[#7B8494]">
        جارٍ تشغيل النظام المحلي...
      </div>
    );
  }

  if (!user) {
    return (
      <AuthScreen
        status={authStatus}
        onAuthenticated={async (session) => {
          setUser(session);
          await refreshMe();
        }}
        onRefreshStatus={loadAuthStatus}
      />
    );
  }

  return (
    <>
      <ErpLayout
        user={user}
        activeRoute={activeRoute}
        onNavigate={(r) => setActiveRoute(r)}
        onLockLogout={handleLockLogout}
        storeLogoPath={authStatus.storeLogoPath}
        todayRate={todayRate}
        isTodayRateUpdated={isTodayRateUpdated}
        onRateUpdated={refreshMe}
        globalSearch={globalSearch}
        onGlobalSearchChange={(q) => {
          setGlobalSearch(q);
          if (q.trim() && activeRoute === 'dashboard') {
            setActiveRoute('products');
          }
        }}
      >
        {activeRoute === 'dashboard' && <DashboardView onNavigate={setActiveRoute} />}
        {activeRoute === 'products' && <ProductsView globalSearch={globalSearch} />}
        {activeRoute === 'categories' && <CategoriesAndRatesView user={user} onRateChanged={refreshMe} />}
        {activeRoute === 'sales' && (
          <SalesPosView user={user} todayRate={todayRate} onOpenPrint={setPrintPayload} />
        )}
        {activeRoute === 'purchases' && (
          <PurchasesView user={user} todayRate={todayRate} onOpenPrint={setPrintPayload} />
        )}
        {activeRoute === 'customers' && <CustomersView />}
        {activeRoute === 'suppliers' && <SuppliersView />}
        {activeRoute === 'debts' && <DebtsView />}
        {activeRoute === 'expenses' && <ExpensesView user={user} />}
        {activeRoute === 'withdrawals' && (
          <WithdrawalsView
            user={user}
            storeLogoPath={authStatus.storeLogoPath}
            managerName={authStatus.managerName}
          />
        )}
        {activeRoute === 'cashbox' && <CashboxView />}
        {activeRoute === 'reports' && <ReportsView user={user} />}
        {activeRoute === 'users' && <UsersView />}
        {activeRoute === 'backups' && (
          <BackupsView
            user={user}
            onDatabaseRestoredOrWiped={async () => {
              await loadAuthStatus();
              await refreshMe();
              setActiveRoute('dashboard');
            }}
          />
        )}
        {activeRoute === 'settings' && (
          <SettingsAndDiagnosticsView
            onSettingsChanged={async () => {
              await loadAuthStatus();
              await refreshMe();
            }}
          />
        )}
      </ErpLayout>

      {printPayload && (
        <InvoicePrintModal
          payload={printPayload}
          storeLogoPath={authStatus.storeLogoPath}
          managerName={authStatus.managerName}
          isAdmin={user.roleName === 'admin'}
          onClose={() => setPrintPayload(null)}
        />
      )}
    </>
  );
}
