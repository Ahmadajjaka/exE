import React, { useCallback, useEffect, useState } from 'react';
import type { AuthStatus, BackupConfig, PrintInvoicePayload, RouteKey, UserSession } from './types';
import { apiFetch, setAuthToken } from './lib/api';
import { fetchPrinterHubState } from './lib/printers';
import { SplashScreen } from './components/SplashScreen';
import { StandbySplashScreen } from './components/StandbySplashScreen';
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
import { PrinterHubModal } from './components/PrinterHubModal';

export default function App() {
  const [showSplash, setShowSplash] = useState(true);
  const [authStatus, setAuthStatus] = useState<AuthStatus | null>(null);
  const [user, setUser] = useState<UserSession | null>(null);
  const [activeRoute, setActiveRoute] = useState<RouteKey>('dashboard');
  const [todayRate, setTodayRate] = useState(15000);
  const [isTodayRateUpdated, setIsTodayRateUpdated] = useState(false);
  const [globalSearch, setGlobalSearch] = useState('');
  const [printPayload, setPrintPayload] = useState<PrintInvoicePayload | null>(null);

  // Standby Splash & Data Protection State
  const [standbyOpen, setStandbyOpen] = useState(false);
  const [standbyMinutes, setStandbyMinutes] = useState(5);
  const [standbyRequirePassword, setStandbyRequirePassword] = useState(true);
  const [autoLockMinutes, setAutoLockMinutes] = useState(15);
  const [customBackupDir, setCustomBackupDir] = useState('');

  // Printer Hub State
  const [printerHubOpen, setPrinterHubOpen] = useState(false);
  const [defaultPrinterName, setDefaultPrinterName] = useState('');

  const loadAuthStatus = useCallback(async () => {
    const status = await apiFetch<AuthStatus>('/api/auth/status');
    setAuthStatus(status);
    document.documentElement.classList.toggle('dark', status.themeMode !== 'light');
  }, []);

  const refreshPeripheralsAndVault = useCallback(async () => {
    try {
      const prt = await fetchPrinterHubState();
      const def = prt.profiles.find((p) => p.id === prt.defaultPrinterId);
      setDefaultPrinterName(def?.name || '');
    } catch {
      // ignore
    }
    try {
      const cfg = await apiFetch<BackupConfig>('/api/backups/config');
      setCustomBackupDir(cfg.customDirResolved || cfg.customBackupDir || '');
    } catch {
      // ignore if user lacks backup permission
    }
  }, []);

  const refreshMe = useCallback(async () => {
    try {
      const me = await apiFetch<{
        user: UserSession;
        todayRate: number | null;
        isTodayRateUpdated: boolean;
        standbySplashMinutes?: number;
        standbyRequirePassword?: boolean;
        autoLockMinutes?: number;
      }>('/api/auth/me');
      setUser(me.user);
      setTodayRate(me.todayRate ?? 0);
      setIsTodayRateUpdated(me.isTodayRateUpdated);
      if (me.standbySplashMinutes) setStandbyMinutes(me.standbySplashMinutes);
      if (typeof me.standbyRequirePassword === 'boolean') setStandbyRequirePassword(me.standbyRequirePassword);
      if (me.autoLockMinutes) setAutoLockMinutes(me.autoLockMinutes);
      await refreshPeripheralsAndVault();
    } catch {
      setUser(null);
      setAuthToken(null);
    }
  }, [refreshPeripheralsAndVault]);

  useEffect(() => {
    loadAuthStatus();
  }, [loadAuthStatus]);

  const handleLockLogout = useCallback(async () => {
    setStandbyOpen(false);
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

  const enterStandbySplash = useCallback(() => {
    setStandbyOpen(true);
    // Run automatic encrypted backup in background if due when workstation enters standby
    apiFetch('/api/backups/auto-run', {
      method: 'POST',
      body: JSON.stringify({ force: false }),
    }).catch(() => {});
  }, []);

  // Inactivity Watcher -> Standby Splash Screen & Full Session Lock
  useEffect(() => {
    if (!user) return;
    let standbyTimer: ReturnType<typeof setTimeout>;
    let lockTimer: ReturnType<typeof setTimeout>;

    const resetTimers = () => {
      clearTimeout(standbyTimer);
      clearTimeout(lockTimer);
      if (!standbyOpen) {
        standbyTimer = setTimeout(() => {
          enterStandbySplash();
        }, Math.max(1, standbyMinutes) * 60 * 1000);
      }
      lockTimer = setTimeout(() => {
        handleLockLogout();
      }, Math.max(2, autoLockMinutes) * 60 * 1000);
    };

    const events = ['mousemove', 'keydown', 'mousedown', 'touchstart', 'scroll'];
    for (const ev of events) {
      window.addEventListener(ev, resetTimers, { passive: true });
    }
    resetTimers();

    return () => {
      clearTimeout(standbyTimer);
      clearTimeout(lockTimer);
      for (const ev of events) {
        window.removeEventListener(ev, resetTimers);
      }
    };
  }, [user, standbyOpen, standbyMinutes, autoLockMinutes, enterStandbySplash, handleLockLogout]);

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
      <div className="min-h-screen flex items-center justify-center bg-[#F7F8FA] dark:bg-[#050816] milky-way-shell text-sm font-bold text-[#7B8494] dark:text-slate-300">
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
          setStandbyOpen(false);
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
        onOpenPrinters={() => setPrinterHubOpen(true)}
        onEnterStandby={enterStandbySplash}
        defaultPrinterName={defaultPrinterName}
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
            onConfigUpdated={refreshPeripheralsAndVault}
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
          onOpenPrinters={() => setPrinterHubOpen(true)}
          onClose={() => setPrintPayload(null)}
        />
      )}

      {printerHubOpen && (
        <PrinterHubModal
          onClose={() => setPrinterHubOpen(false)}
          onUpdated={refreshPeripheralsAndVault}
        />
      )}

      {standbyOpen && (
        <StandbySplashScreen
          user={user}
          requirePassword={standbyRequirePassword}
          customBackupDir={customBackupDir}
          onUnlock={() => setStandbyOpen(false)}
          onSwitchUser={handleLockLogout}
        />
      )}
    </>
  );
}
