import React, { useState } from 'react';
import { Lock, ShieldCheck, UserCheck, Eye, EyeOff, ArrowRight } from 'lucide-react';
import type { AccountCard, AuthStatus, UserSession } from '../types';
import { apiFetch, setAuthToken } from '../lib/api';
import { MamoLogo } from './MamoLogo';

interface AuthScreenProps {
  status: AuthStatus;
  onAuthenticated: (session: UserSession) => void;
  onRefreshStatus: () => Promise<void>;
}

export const AuthScreen: React.FC<AuthScreenProps> = ({
  status,
  onAuthenticated,
  onRefreshStatus,
}) => {
  // Initial Admin Setup State
  const [setupFullName, setSetupFullName] = useState(status.managerName || 'أحمد نوار المامو');
  const [setupUsername, setSetupUsername] = useState('admin');
  const [setupPassword, setSetupPassword] = useState('');
  const [setupConfirm, setSetupConfirm] = useState('');

  // Account Switcher & Login State
  const [selectedAccount, setSelectedAccount] = useState<AccountCard | null>(
    status.accounts[0] || null
  );
  const [password, setPassword] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const handleSetupAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (setupPassword.length < 4) {
      setError('كلمة المرور يجب أن تكون 4 أحرف على الأقل.');
      return;
    }
    if (setupPassword !== setupConfirm) {
      setError('كلمتا المرور غير متطابقتين.');
      return;
    }
    setLoading(true);
    try {
      const res = await apiFetch<{ token: string; user: UserSession }>('/api/auth/setup-admin', {
        method: 'POST',
        body: JSON.stringify({
          fullName: setupFullName,
          username: setupUsername,
          password: setupPassword,
        }),
      });
      setAuthToken(res.token);
      await onRefreshStatus();
      onAuthenticated({ ...res.user, token: res.token });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر إنشاء حساب المدير.');
    } finally {
      setLoading(false);
    }
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedAccount) return;
    setError('');
    setLoading(true);
    try {
      const res = await apiFetch<{ token: string; user: UserSession }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({
          username: selectedAccount.username,
          password,
        }),
      });
      setAuthToken(res.token);
      setPassword('');
      onAuthenticated({ ...res.user, token: res.token });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'كلمة المرور غير صحيحة.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-[#F7F8FA] via-[#FFFFFF] to-[#EAF2FF] dark:bg-none milky-way-shell flex items-center justify-center p-6">
      <div className="w-full max-w-4xl bg-white dark:bg-[#0D1326]/92 dark:backdrop-blur-md border border-[#E7EAF0] dark:border-[#1E294B] rounded-2xl shadow-xl overflow-hidden grid grid-cols-1 lg:grid-cols-5">
        {/* Right Side Brand Panel (RTL) */}
        <div className="lg:col-span-2 bg-gradient-to-b from-[#EAF2FF]/70 to-[#F7F8FA] dark:from-[#121A35] dark:to-[#090E1E] p-8 flex flex-col justify-between border-b lg:border-b-0 lg:border-l border-[#E7EAF0] dark:border-[#1E294B]">
          <div>
            <MamoLogo customLogoPath={status.storeLogoPath} size="lg" showText />
            <div className="mt-8 space-y-2">
              <div className="text-xs font-semibold text-[#7B8494] dark:text-slate-400">إدارة المتجر</div>
              <div className="text-xl font-black metallic-text-3d">{status.managerName}</div>
              <div className="text-[11px] font-bold tracking-widest text-slate-400">
                AHMAD NAWAR AL MAMO
              </div>
            </div>
          </div>

          <div className="mt-8 pt-6 border-t border-[#E7EAF0] dark:border-[#1E294B] space-y-2 text-xs text-[#7B8494] dark:text-slate-400">
            <div className="flex items-center gap-2 font-semibold text-[#202938] dark:text-slate-200">
              <ShieldCheck className="w-4 h-4 text-[#2563EB] dark:text-sky-400" />
              <span>نظام محلي 100% — SQLite</span>
            </div>
            <p className="leading-relaxed">
              تُحفظ جميع الحسابات والفواتير والنسخ الاحتياطية محلياً على جهازك دون اتصال بالإنترنت.
            </p>
          </div>
        </div>

        {/* Left Side Form / Employee Switcher */}
        <div className="lg:col-span-3 p-8">
          {status.needsInitialSetup ? (
            <form onSubmit={handleSetupAdmin} className="space-y-4">
              <div>
                <h2 className="text-xl font-bold text-[#202938] dark:text-white">
                  تأسيس حساب المدير العام (التشغيل الأول)
                </h2>
                <p className="text-sm text-[#7B8494] mt-1">
                  قم بإنشاء اسم المستخدم وكلمة المرور لحساب المدير وحفظها في قاعدة البيانات المحلية.
                </p>
              </div>

              {error && (
                <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-red-700 text-sm">
                  {error}
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-[#202938] dark:text-slate-300 mb-1.5">
                  اسم المدير الظاهر في النظام والفواتير
                </label>
                <input
                  type="text"
                  required
                  value={setupFullName}
                  onChange={(e) => setSetupFullName(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-lg border border-[#E7EAF0] dark:border-slate-700 bg-[#F7F8FA] dark:bg-slate-800 text-sm focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#202938] dark:text-slate-300 mb-1.5">
                  اسم المستخدم للدخول
                </label>
                <input
                  type="text"
                  required
                  dir="ltr"
                  value={setupUsername}
                  onChange={(e) => setSetupUsername(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-lg border border-[#E7EAF0] dark:border-slate-700 bg-[#F7F8FA] dark:bg-slate-800 text-sm text-left focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[#202938] dark:text-slate-300 mb-1.5">
                    كلمة المرور
                  </label>
                  <input
                    type="password"
                    required
                    value={setupPassword}
                    onChange={(e) => setSetupPassword(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-lg border border-[#E7EAF0] dark:border-slate-700 bg-[#F7F8FA] dark:bg-slate-800 text-sm focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
                    placeholder="••••••"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#202938] dark:text-slate-300 mb-1.5">
                    تأكيد كلمة المرور
                  </label>
                  <input
                    type="password"
                    required
                    value={setupConfirm}
                    onChange={(e) => setSetupConfirm(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-lg border border-[#E7EAF0] dark:border-slate-700 bg-[#F7F8FA] dark:bg-slate-800 text-sm focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
                    placeholder="••••••"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={loading}
                className="w-full py-3 px-4 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white font-bold text-sm transition-colors disabled:opacity-60"
              >
                {loading ? 'جارٍ تهيئة قاعدة البيانات...' : 'حفظ حساب المدير وبدء العمل'}
              </button>
            </form>
          ) : (
            <div className="space-y-5">
              <div>
                <h2 className="text-xl font-bold text-[#202938] dark:text-white">
                  تسجيل الدخول والتبديل بين الحسابات
                </h2>
                <p className="text-sm text-[#7B8494] mt-1">
                  اختر اسمك من القائمة ثم أدخل كلمة المرور الخاصة بك للمتابعة.
                </p>
              </div>

              {/* Clickable Employee / Manager Cards */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 max-h-56 overflow-y-auto p-0.5">
                {status.accounts.map((acc) => {
                  const isSelected = selectedAccount?.id === acc.id;
                  return (
                    <button
                      key={acc.id}
                      type="button"
                      onClick={() => {
                        setSelectedAccount(acc);
                        setPassword('');
                        setError('');
                      }}
                      className={`text-right p-3 rounded-xl border transition-all flex items-center gap-3 ${
                        isSelected
                          ? 'border-[#2563EB] bg-[#EAF2FF]/70 dark:bg-blue-950/40 ring-1 ring-[#2563EB]'
                          : 'border-[#E7EAF0] dark:border-slate-700 bg-[#F7F8FA] dark:bg-slate-800/60 hover:border-slate-300'
                      }`}
                    >
                      <div
                        className={`w-10 h-10 rounded-full flex items-center justify-center font-bold text-sm shrink-0 ${
                          acc.roleName === 'admin'
                            ? 'bg-[#2563EB] text-white'
                            : 'bg-slate-200 dark:bg-slate-700 text-[#202938] dark:text-slate-100'
                        }`}
                      >
                        {acc.fullName.charAt(0)}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="text-sm font-bold text-[#202938] dark:text-white truncate">
                          {acc.fullName}
                        </div>
                        <div className="text-xs text-[#7B8494] truncate">
                          {acc.jobTitle} · @{acc.username}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>

              {selectedAccount && (
                <form
                  onSubmit={handleLogin}
                  className="p-4 rounded-xl bg-[#F7F8FA] dark:bg-slate-800/70 border border-[#E7EAF0] dark:border-slate-700 space-y-3"
                >
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <UserCheck className="w-4 h-4 text-[#2563EB]" />
                      <span className="text-sm font-bold text-[#202938] dark:text-white">
                        {selectedAccount.fullName}
                      </span>
                    </div>
                    <span className="text-xs text-[#7B8494]">{selectedAccount.jobTitle}</span>
                  </div>

                  {error && (
                    <div className="p-2.5 rounded-lg bg-red-50 border border-red-200 text-red-700 text-xs font-medium">
                      {error}
                    </div>
                  )}

                  <div className="relative">
                    <Lock className="w-4 h-4 text-[#7B8494] absolute right-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      type={showPass ? 'text' : 'password'}
                      required
                      autoFocus
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder={`أدخل كلمة المرور لحساب ${selectedAccount.fullName}`}
                      className="w-full pr-10 pl-10 py-2.5 rounded-lg border border-[#E7EAF0] dark:border-slate-700 bg-white dark:bg-slate-900 text-sm focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPass((p) => !p)}
                      className="absolute left-3 top-1/2 -translate-y-1/2 text-[#7B8494] hover:text-[#202938]"
                    >
                      {showPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>

                  <button
                    type="submit"
                    disabled={loading}
                    className="w-full py-2.5 px-4 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white font-bold text-sm flex items-center justify-center gap-2 transition-colors disabled:opacity-60"
                  >
                    <span>{loading ? 'جارٍ التحقق...' : 'دخول إلى الحساب'}</span>
                    <ArrowRight className="w-4 h-4 rotate-180" />
                  </button>
                </form>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
