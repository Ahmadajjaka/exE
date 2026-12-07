import React, { useEffect, useState } from 'react';
import { Lock, ShieldCheck, Unlock, LogOut, HardDrive } from 'lucide-react';
import { apiFetch, formatArabicToday } from '../lib/api';
import type { UserSession } from '../types';

interface StandbySplashScreenProps {
  user: UserSession;
  requirePassword: boolean;
  customBackupDir?: string;
  onUnlock: () => void;
  onSwitchUser: () => void;
}

export const StandbySplashScreen: React.FC<StandbySplashScreenProps> = ({
  user,
  requirePassword,
  customBackupDir,
  onUnlock,
  onSwitchUser,
}) => {
  const [now, setNow] = useState(() => new Date());
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [verifying, setVerifying] = useState(false);

  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);

  const hours = String(now.getHours()).padStart(2, '0');
  const minutes = String(now.getMinutes()).padStart(2, '0');
  const seconds = String(now.getSeconds()).padStart(2, '0');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!requirePassword) {
      onUnlock();
      return;
    }
    setError('');
    setVerifying(true);
    try {
      await apiFetch('/api/auth/unlock', {
        method: 'POST',
        body: JSON.stringify({ password }),
      });
      setPassword('');
      onUnlock();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'كلمة المرور غير صحيحة.');
    } finally {
      setVerifying(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-[#06263A] text-white select-none overflow-hidden"
      role="dialog"
      aria-modal="true"
      aria-label="شاشة الوقوف وحماية البيانات"
    >
      {/* Attached Hardware Store Standby Artwork */}
      <img
        src="/assets/aistudio/Duck-ai-image-2026-12-06-21-08_88df7d99.jpeg"
        alt="شاشة وقوف متجر خردوات المامو"
        referrerPolicy="no-referrer"
        className="absolute inset-0 w-full h-full object-cover object-center pointer-events-none"
      />

      {/* Measured contrast scrim */}
      <div className="absolute inset-0 bg-gradient-to-b from-[#041D2E]/25 via-[#052337]/50 to-[#031826]/70 pointer-events-none" />

      {/* Live Center Panel positioned over the static clock zone */}
      <div className="relative z-10 w-full max-w-md mx-auto px-5 mt-28 sm:mt-32 flex flex-col items-center text-center">
        <div className="w-full rounded-2xl bg-[#062A40]/92 backdrop-blur-md border border-emerald-400/25 shadow-2xl px-6 py-5 space-y-4">
          {/* Live Clock & Arabic Date */}
          <div>
            <div className="text-4xl sm:text-5xl font-black tracking-wider tabular-nums text-white" dir="ltr">
              {hours}:{minutes}
              <span className="text-xl sm:text-2xl text-emerald-300/90 font-bold ml-1.5">:{seconds}</span>
            </div>
            <div className="mt-1.5 text-sm font-semibold text-slate-200">{formatArabicToday()}</div>
          </div>

          {/* Data Protection & Local Vault Info */}
          <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-[11px] font-semibold text-emerald-200 border-y border-white/10 py-2.5">
            <span className="inline-flex items-center gap-1">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
              <span>حماية البيانات مفعّلة (SQLite WAL)</span>
            </span>
            {customBackupDir && (
              <span className="inline-flex items-center gap-1 text-slate-300" title={customBackupDir}>
                <HardDrive className="w-3.5 h-3.5 text-emerald-400" />
                <span>النسخ الاحتياطي المحلي مرتبط</span>
              </span>
            )}
          </div>

          {/* Active Session & Unlock Form */}
          <form onSubmit={handleSubmit} className="space-y-3 text-right">
            <div className="flex items-center justify-between text-xs">
              <span className="text-slate-300">الجلسة المحمية:</span>
              <span className="font-extrabold text-white">
                {user.fullName} ({user.jobTitle})
              </span>
            </div>

            {requirePassword && (
              <div>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="password"
                    autoFocus
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="أدخل كلمة المرور للمتابعة..."
                    className="w-full pr-9 pl-3 py-2.5 rounded-xl bg-[#041B29] border border-white/20 text-white placeholder:text-slate-400 text-xs focus:outline-none focus:ring-2 focus:ring-emerald-400"
                  />
                </div>
              </div>
            )}

            {error && (
              <div className="p-2 rounded-lg bg-red-500/20 border border-red-400/40 text-red-200 text-xs font-bold text-center">
                {error}
              </div>
            )}

            <div className="flex items-center gap-2 pt-1">
              <button
                type="submit"
                disabled={verifying}
                className="flex-1 py-2.5 px-4 rounded-xl bg-emerald-500 hover:bg-emerald-600 text-slate-950 font-extrabold text-xs flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
              >
                <Unlock className="w-4 h-4" />
                <span>{verifying ? 'جارٍ التحقق...' : requirePassword ? 'فتح والعودة للعمل' : 'متابعة العمل'}</span>
              </button>
              <button
                type="button"
                onClick={onSwitchUser}
                className="py-2.5 px-3 rounded-xl bg-white/10 hover:bg-white/20 border border-white/15 text-white font-bold text-xs flex items-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer"
                title="تبديل الموظف أو الخروج لشاشة الدخول"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>تبديل الموظف</span>
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
};
