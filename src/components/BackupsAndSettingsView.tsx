import React, { useEffect, useRef, useState } from 'react';
import {
  HardDriveDownload,
  Upload,
  ShieldAlert,
  Database,
  Trash2,
  Sun,
  Moon,
  Activity,
  CheckCircle2,
  Image as ImageIcon,
  Monitor,
  Copy,
  Check,
  FolderOpen,
  ShieldCheck,
  RefreshCw,
} from 'lucide-react';
import type { BackupConfig, UserSession } from '../types';
import { apiFetch, compressImageToWebp, downloadProtectedFile, getAuthToken } from '../lib/api';

interface BackupHistoryRow {
  id: number;
  filename: string;
  backup_type: string;
  is_encrypted: number;
  file_size_bytes: number;
  integrity_ok: number;
  user_name: string;
  created_at: string;
}

export const BackupsView: React.FC<{
  user: UserSession;
  onDatabaseRestoredOrWiped: () => void;
  onConfigUpdated?: () => void;
}> = ({ user, onDatabaseRestoredOrWiped, onConfigUpdated }) => {
  const [history, setHistory] = useState<BackupHistoryRow[]>([]);
  const [backupPassword, setBackupPassword] = useState('');
  const [restorePassword, setRestorePassword] = useState('');
  const [wipePassword, setWipePassword] = useState('');
  const [wipeModal, setWipeModal] = useState(false);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const restoreInputRef = useRef<HTMLInputElement>(null);

  // Local backup folder & data protection state
  const [vaultConfig, setVaultConfig] = useState<BackupConfig | null>(null);
  const [customBackupDir, setCustomBackupDir] = useState('');
  const [autoBackupEnabled, setAutoBackupEnabled] = useState(true);
  const [autoBackupIntervalHours, setAutoBackupIntervalHours] = useState('12');
  const [autoBackupPassword, setAutoBackupPassword] = useState('');
  const [savingVault, setSavingVault] = useState(false);
  const [browserSyncFolderName, setBrowserSyncFolderName] = useState('');
  const browserDirHandleRef = useRef<{
    name: string;
    getFileHandle: (name: string, opts: { create: boolean }) => Promise<{
      createWritable: () => Promise<{ write: (data: Blob) => Promise<void>; close: () => Promise<void> }>;
    }>;
  } | null>(null);

  const loadHistory = async () => {
    const [list, cfg] = await Promise.all([
      apiFetch<BackupHistoryRow[]>('/api/backups'),
      apiFetch<BackupConfig>('/api/backups/config').catch(() => null),
    ]);
    setHistory(list);
    if (cfg) {
      setVaultConfig(cfg);
      setCustomBackupDir(cfg.customBackupDir || '');
      setAutoBackupEnabled(cfg.autoBackupEnabled);
      setAutoBackupIntervalHours(String(cfg.autoBackupIntervalHours || 12));
    }
  };

  useEffect(() => {
    loadHistory();
  }, []);

  const syncFileToBrowserFolder = async (filename: string, url: string) => {
    if (!browserDirHandleRef.current) return false;
    try {
      const headers = new Headers();
      const token = getAuthToken();
      if (token) headers.set('Authorization', `Bearer ${token}`);
      const res = await fetch(url, { headers });
      if (!res.ok) return false;
      const blob = await res.blob();
      const fh = await browserDirHandleRef.current.getFileHandle(filename, { create: true });
      const writable = await fh.createWritable();
      await writable.write(blob);
      await writable.close();
      return true;
    } catch {
      return false;
    }
  };

  const handlePickBrowserFolder = async () => {
    setErr('');
    const win = window as unknown as {
      showDirectoryPicker?: (opts?: { mode?: string }) => Promise<{
        name: string;
        getFileHandle: (name: string, opts: { create: boolean }) => Promise<{
          createWritable: () => Promise<{ write: (data: Blob) => Promise<void>; close: () => Promise<void> }>;
        }>;
      }>;
    };
    if (!win.showDirectoryPicker) {
      setErr('المتصفح لا يدعم نافذة اختيار المجلد المباشرة؛ اكتب مسار المجلد المحلي في الحقل أعلاه (مثل D:\\MamoBackups).');
      return;
    }
    try {
      const handle = await win.showDirectoryPicker({ mode: 'readwrite' });
      browserDirHandleRef.current = handle;
      setBrowserSyncFolderName(handle.name);
      setMsg(`تم ربط مجلد الكمبيوتر (${handle.name}) بنجاح لحفظ النسخ الاحتياطية مباشرة.`);
    } catch {
      // cancelled
    }
  };

  const handleSaveVaultConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingVault(true);
    setErr('');
    setMsg('');
    try {
      const res = await apiFetch<{ customBackupDir: string; customDirWritable: boolean }>('/api/backups/config', {
        method: 'POST',
        body: JSON.stringify({
          customBackupDir,
          autoBackupEnabled,
          autoBackupIntervalHours: Number(autoBackupIntervalHours) || 12,
          autoBackupPassword: autoBackupPassword || undefined,
        }),
      });
      setAutoBackupPassword('');
      setMsg(
        res.customBackupDir
          ? `تم ربط المجلد المحلي بنجاح: ${res.customBackupDir} وتفعيل الحماية والتخزين المزدوج.`
          : 'تم حفظ إعدادات الحماية والنسخ التلقائي في مجلد النظام الافتراضي.'
      );
      await loadHistory();
      onConfigUpdated?.();
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : 'تعذر حفظ إعدادات مجلد النسخ.');
    } finally {
      setSavingVault(false);
    }
  };

  const handleCreateBackup = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr('');
    setMsg('');
    try {
      const res = await apiFetch<{ filename: string; isEncrypted: boolean; mirroredPath?: string }>('/api/backups/create', {
        method: 'POST',
        body: JSON.stringify({ password: backupPassword || undefined }),
      });
      setBackupPassword('');
      const syncedBrowser = await syncFileToBrowserFolder(
        res.filename,
        `/api/backups/download/${encodeURIComponent(res.filename)}`
      );
      setMsg(
        `تم إنشاء النسخة الاحتياطية (${res.filename}) ${res.isEncrypted ? 'بصيغة مشفرة AES-256' : 'شاملة للصور وقاعدة البيانات'}${
          res.mirroredPath ? ` وحفظها في المجلد المحلي: ${res.mirroredPath}` : ''
        }${syncedBrowser ? ` + مزامنتها داخل مجلد (${browserSyncFolderName})` : ''}.`
      );
      loadHistory();
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : 'فشل إنشاء النسخة.');
    }
  };

  const handleRestoreFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setErr('');
    setMsg('');
    const fd = new FormData();
    fd.append('file', file);
    if (restorePassword) fd.append('password', restorePassword);
    try {
      await apiFetch('/api/backups/restore', { method: 'POST', body: fd });
      setRestorePassword('');
      setMsg('تم التحقق من سلامة النسخة الاحتياطية واستعادتها بنجاح.');
      onDatabaseRestoredOrWiped();
      loadHistory();
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : 'فشل استعادة النسخة الاحتياطية.');
    } finally {
      e.target.value = '';
    }
  };

  const handleWipeDatabase = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr('');
    try {
      await apiFetch('/api/admin/wipe-data', {
        method: 'POST',
        body: JSON.stringify({ password: wipePassword }),
      });
      setWipeModal(false);
      setWipePassword('');
      setMsg('تم حذف كافة البيانات التشغيلية والفواتير والتصنيفات مع الإبقاء على بيانات تسجيل الدخول.');
      onDatabaseRestoredOrWiped();
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : 'تعذر تنفيذ المسح.');
    }
  };

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-extrabold">النسخ الاحتياطي وتصدير قاعدة البيانات</h1>
        <p className="text-xs text-[#7B8494]">
          نسخ احتياطي متسق مع SQLite WAL يشمل الصور والمرفقات، مع التشفير بكلمة مرور وتصدير/استيراد ملف SQLite مباشرة
        </p>
      </div>

      {msg && <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-bold">{msg}</div>}
      {err && <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs font-bold">{err}</div>}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Create Encrypted / Full Backup */}
        <form onSubmit={handleCreateBackup} className="bg-white dark:bg-[#171E29] border border-[#E7EAF0] dark:border-slate-800 rounded-2xl p-5 space-y-4">
          <h2 className="text-sm font-extrabold">إنشاء نسخة احتياطية شاملة (.mamobak)</h2>
          <p className="text-xs text-[#7B8494]">
            تلتقط نسخة متسقة من قاعدة SQLite مع جميع صور المنتجات والفواتير والشعار المخصص.
          </p>
          <input
            type="password"
            value={backupPassword}
            onChange={(e) => setBackupPassword(e.target.value)}
            placeholder="كلمة مرور لتشفير النسخة (اختياري — موصى به)"
            className="w-full px-3.5 py-2.5 rounded-xl border border-[#E7EAF0] bg-[#F7F8FA] dark:bg-slate-800 text-xs"
          />
          <div className="flex flex-wrap gap-2">
            <button type="submit" className="px-4 py-2.5 rounded-xl bg-[#2563EB] text-white text-xs font-bold flex items-center gap-1.5">
              <HardDriveDownload className="w-4 h-4" />
              <span>إنشاء نسخة احتياطية الآن</span>
            </button>
            {user.roleName === 'admin' && (
              <button
                type="button"
                onClick={() => downloadProtectedFile('/api/backups/export-db', 'mamo_hardware.db')}
                className="px-4 py-2.5 rounded-xl bg-[#EAF2FF] text-[#2563EB] text-xs font-bold flex items-center gap-1.5"
              >
                <Database className="w-4 h-4" />
                <span>تصدير قاعدة SQLite (.db) للكمبيوتر</span>
              </button>
            )}
          </div>
        </form>

        {/* Restore & Manager Data Wipe */}
        {user.roleName === 'admin' && (
          <div className="bg-white dark:bg-[#171E29] border border-[#E7EAF0] dark:border-slate-800 rounded-2xl p-5 space-y-4">
            <h2 className="text-sm font-extrabold">استيراد / استعادة أو تصفير البيانات</h2>
            <input
              type="password"
              value={restorePassword}
              onChange={(e) => setRestorePassword(e.target.value)}
              placeholder="كلمة مرور فك التشفير (إن كانت النسخة محمية)"
              className="w-full px-3.5 py-2.5 rounded-xl border border-[#E7EAF0] bg-[#F7F8FA] dark:bg-slate-800 text-xs"
            />
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => restoreInputRef.current?.click()}
                className="px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1.5"
              >
                <Upload className="w-4 h-4" />
                <span>استيراد واستعادة (.mamobak / .db)</span>
              </button>
              <input ref={restoreInputRef} type="file" accept=".mamobak,.db" onChange={handleRestoreFile} className="hidden" />

              <button
                type="button"
                onClick={() => setWipeModal(true)}
                className="px-4 py-2.5 rounded-xl bg-red-50 border border-red-200 text-red-700 hover:bg-red-100 text-xs font-bold flex items-center gap-1.5"
              >
                <Trash2 className="w-4 h-4" />
                <span>حذف البيانات (مع إبقاء تسجيل الدخول)</span>
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Custom Local Backup Folder & Data Protection Vault */}
      {user.roleName === 'admin' && (
        <form
          onSubmit={handleSaveVaultConfig}
          className="bg-white dark:bg-[#171E29] border border-[#E7EAF0] dark:border-slate-800 rounded-2xl p-5 space-y-4 text-xs"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-extrabold flex items-center gap-2 text-[#2563EB]">
              <ShieldCheck className="w-4 h-4" />
              <span>نظام حماية البيانات وتحديد المجلد المحلي للنسخ الاحتياطي</span>
            </h2>
            {vaultConfig && (
              <span className="text-[11px] font-bold text-emerald-600">
                {vaultConfig.customDirResolved
                  ? `مرتبط بالمجلد: ${vaultConfig.customDirResolved}`
                  : `المسار الافتراضي: ${vaultConfig.defaultBackupDir}`}
              </span>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
            <div className="md:col-span-6">
              <label className="block font-bold mb-1">مسار المجلد المحلي على الجهاز لحفظ النسخ الاحتياطية</label>
              <input
                type="text"
                value={customBackupDir}
                onChange={(e) => setCustomBackupDir(e.target.value)}
                placeholder="مثال على Windows: D:\MamoBackups أو E:\Backups\Mamo"
                dir="ltr"
                className="w-full px-3.5 py-2.5 rounded-xl border border-[#E7EAF0] dark:border-slate-700 bg-[#F7F8FA] dark:bg-slate-800 font-mono text-xs"
              />
            </div>

            <div className="md:col-span-3">
              <label className="block font-bold mb-1">دورية النسخ التلقائي (ساعات)</label>
              <select
                value={autoBackupIntervalHours}
                onChange={(e) => setAutoBackupIntervalHours(e.target.value)}
                className="w-full px-3 py-2.5 rounded-xl border border-[#E7EAF0] dark:border-slate-700 bg-[#F7F8FA] dark:bg-slate-800 font-bold"
              >
                <option value="6">كل 6 ساعات</option>
                <option value="12">كل 12 ساعة</option>
                <option value="24">يومياً (24 ساعة)</option>
                <option value="72">كل 3 أيام</option>
              </select>
            </div>

            <div className="md:col-span-3">
              <label className="block font-bold mb-1">
                كلمة مرور التشفير التلقائي {vaultConfig?.hasAutoBackupPassword ? '(مفعّلة)' : '(اختياري)'}
              </label>
              <input
                type="password"
                value={autoBackupPassword}
                onChange={(e) => setAutoBackupPassword(e.target.value)}
                placeholder={vaultConfig?.hasAutoBackupPassword ? 'اتركه فارغاً للإبقاء على الحالية' : 'كلمة سر لتشفير النسخ التلقائية'}
                className="w-full px-3 py-2.5 rounded-xl border border-[#E7EAF0] dark:border-slate-700 bg-[#F7F8FA] dark:bg-slate-800 text-xs"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <label className="flex items-center gap-2 font-bold cursor-pointer">
              <input
                type="checkbox"
                checked={autoBackupEnabled}
                onChange={(e) => setAutoBackupEnabled(e.target.checked)}
              />
              <span>تفعيل النسخ الاحتياطي التلقائي المشفّر عند الخمول ووفق الجدول الزمني</span>
            </label>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handlePickBrowserFolder}
                className="px-3.5 py-2 rounded-xl bg-[#EAF2FF] text-[#2563EB] hover:bg-blue-100 font-bold flex items-center gap-1.5"
              >
                <FolderOpen className="w-4 h-4" />
                <span>
                  {browserSyncFolderName ? `مجلد المتصفح: ${browserSyncFolderName}` : 'اختيار مجلد من الكمبيوتر (للمتصفح)'}
                </span>
              </button>

              <button
                type="button"
                onClick={async () => {
                  setErr('');
                  setMsg('');
                  try {
                    const out = await apiFetch<{ ran: boolean; result?: { filename: string; mirroredPath?: string } }>(
                      '/api/backups/auto-run',
                      { method: 'POST', body: JSON.stringify({ force: true }) }
                    );
                    if (out.ran && out.result) {
                      await syncFileToBrowserFolder(
                        out.result.filename,
                        `/api/backups/download/${encodeURIComponent(out.result.filename)}`
                      );
                      setMsg(
                        `تم تنفيذ النسخ الاحتياطي المحمي (${out.result.filename})${
                          out.result.mirroredPath ? ` داخل ${out.result.mirroredPath}` : ''
                        }.`
                      );
                      loadHistory();
                    }
                  } catch (e2) {
                    setErr(e2 instanceof Error ? e2.message : 'فشل النسخ الفوري.');
                  }
                }}
                className="px-3.5 py-2 rounded-xl border border-[#E7EAF0] dark:border-slate-700 font-bold flex items-center gap-1.5 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>مزامنة فورية الآن</span>
              </button>

              <button
                type="submit"
                disabled={savingVault}
                className="px-4 py-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white font-bold"
              >
                {savingVault ? 'جارٍ التحقق والحفظ...' : 'حفظ إعدادات الحماية والمجلد'}
              </button>
            </div>
          </div>
        </form>
      )}

      {/* Backup History */}
      <div className="bg-white dark:bg-[#171E29] border border-[#E7EAF0] dark:border-slate-800 rounded-2xl overflow-hidden">
        <div className="p-4 border-b font-bold text-sm">سجل النسخ الاحتياطية</div>
        <table className="w-full text-xs">
          <thead className="bg-[#F7F8FA] dark:bg-slate-800 text-[#7B8494] border-b">
            <tr>
              <th className="p-3 text-right">اسم الملف</th>
              <th className="p-3 text-center">التشفير</th>
              <th className="p-3 text-center">الحجم</th>
              <th className="p-3 text-center">التاريخ</th>
              <th className="p-3 text-left">تنزيل</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#E7EAF0]">
            {history.length === 0 ? (
              <tr><td colSpan={5} className="p-8 text-center text-[#7B8494]">لم تُنشأ نسخ احتياطية بعد.</td></tr>
            ) : (
              history.map((b) => (
                <tr key={b.id}>
                  <td className="p-3 font-bold tabular-nums">{b.filename}</td>
                  <td className="p-3 text-center">{b.is_encrypted ? 'مشفر AES-256' : 'قياسي'}</td>
                  <td className="p-3 text-center tabular-nums">{(b.file_size_bytes / 1024).toFixed(1)} KB</td>
                  <td className="p-3 text-center tabular-nums">{b.created_at.slice(0, 16).replace('T', ' ')}</td>
                  <td className="p-3 text-left">
                    <button
                      onClick={() => downloadProtectedFile(`/api/backups/download/${b.filename}`, b.filename)}
                      className="px-3 py-1 rounded-lg bg-[#EAF2FF] text-[#2563EB] font-bold"
                    >
                      تنزيل للكمبيوتر
                    </button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* Confirm Wipe Modal */}
      {wipeModal && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <form onSubmit={handleWipeDatabase} className="w-full max-w-md bg-white dark:bg-[#171E29] rounded-2xl p-6 space-y-4 text-xs">
            <div className="flex items-center gap-2 text-red-600 font-extrabold text-sm">
              <ShieldAlert className="w-5 h-5" />
              <span>تأكيد حذف قاعدة البيانات التشغيلية</span>
            </div>
            <p className="text-[#7B8494] leading-relaxed">
              سيتم حذف جميع التصنيفات، المنتجات، المبيعات، المشتريات، الفواتير، الديون، المصاريف والسحوبات بشكل نهائي مع{' '}
              <strong>الإبقاء على حسابات تسجيل الدخول فقط</strong>.
            </p>
            <input
              type="password"
              required
              value={wipePassword}
              onChange={(e) => setWipePassword(e.target.value)}
              placeholder="أدخل كلمة مرور المدير للتأكيد"
              className="w-full px-3 py-2 rounded-xl border bg-[#F7F8FA] dark:bg-slate-800"
            />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setWipeModal(false)} className="px-4 py-2 rounded-xl border font-bold">إلغاء</button>
              <button type="submit" className="px-4 py-2 rounded-xl bg-red-600 text-white font-bold">تأكيد المسح الشامل</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};

export const SettingsAndDiagnosticsView: React.FC<{
  onSettingsChanged: () => void;
}> = ({ onSettingsChanged }) => {
  const [settings, setSettings] = useState<Record<string, string>>({});
  const [diag, setDiag] = useState<Record<string, unknown> | null>(null);
  const [benchResult, setBenchResult] = useState<Record<string, unknown> | null>(null);
  const [benching, setBenching] = useState(false);
  const [auditLogs, setAuditLogs] = useState<Array<Record<string, unknown>>>([]);
  const [msg, setMsg] = useState('');
  const [copiedCmd, setCopiedCmd] = useState<string | null>(null);

  const copyCommand = (cmd: string) => {
    navigator.clipboard?.writeText(cmd).catch(() => {});
    setCopiedCmd(cmd);
    setTimeout(() => setCopiedCmd(null), 1800);
  };

  const loadAll = async () => {
    const [s, d, a] = await Promise.all([
      apiFetch<Record<string, string>>('/api/settings'),
      apiFetch<Record<string, unknown>>('/api/diagnostics'),
      apiFetch<Array<Record<string, unknown>>>('/api/audit-logs'),
    ]);
    setSettings(s);
    setDiag(d);
    setAuditLogs(a);
  };

  useEffect(() => {
    loadAll();
  }, []);

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    await apiFetch('/api/settings', { method: 'PUT', body: JSON.stringify(settings) });
    setMsg('تم حفظ إعدادات النظام وتحديث قواعد التنبيه بنجاح.');
    onSettingsChanged();
  };

  const handleLogoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const compressed = await compressImageToWebp(file, 400);
    const fd = new FormData();
    fd.append('file', compressed);
    await apiFetch('/api/settings/logo', { method: 'POST', body: fd });
    setMsg('تم تحديث شعار الشركة المخصص.');
    loadAll();
    onSettingsChanged();
  };

  const runStressBenchmark = async () => {
    setBenching(true);
    try {
      const res = await apiFetch<Record<string, unknown>>('/api/diagnostics/benchmark', { method: 'POST' });
      setBenchResult(res);
    } finally {
      setBenching(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-extrabold">إعدادات النظام وتشخيص الأداء</h1>
        <p className="text-xs text-[#7B8494]">
          تخصيص مدة تنبيه الديون، الشعار المخصص، الوضع النهاري/الليلي، وفحص سلامة وأداء قاعدة SQLite
        </p>
      </div>

      {msg && <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-bold">{msg}</div>}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Settings Form */}
        <form onSubmit={handleSaveSettings} className="bg-white dark:bg-[#171E29] border border-[#E7EAF0] dark:border-slate-800 rounded-2xl p-5 space-y-4 text-xs">
          <h2 className="text-sm font-extrabold">الإعدادات العامة والهوية والتنبيهات</h2>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-bold mb-1">اسم المتجر بالعربية</label>
              <input value={settings.store_name_ar || ''} onChange={(e) => setSettings({ ...settings, store_name_ar: e.target.value })} className="w-full px-3 py-2 rounded-xl border bg-[#F7F8FA] dark:bg-slate-800" />
            </div>
            <div>
              <label className="block font-bold mb-1">اسم المدير</label>
              <input value={settings.manager_name || ''} onChange={(e) => setSettings({ ...settings, manager_name: e.target.value })} className="w-full px-3 py-2 rounded-xl border bg-[#F7F8FA] dark:bg-slate-800" />
            </div>
            <div>
              <label className="block font-bold mb-1 text-red-600">مدة التنبيه على ديون الزبائن (أيام)</label>
              <input
                type="number"
                min={1}
                value={settings.debt_alert_days || '10'}
                onChange={(e) => setSettings({ ...settings, debt_alert_days: e.target.value })}
                className="w-full px-3 py-2 rounded-xl border border-red-200 bg-red-50/30 dark:bg-slate-800 font-bold tabular-nums"
              />
            </div>
            <div>
              <label className="block font-bold mb-1">القفل التلقائي عند الخمول (دقائق)</label>
              <input
                type="number"
                min={1}
                value={settings.auto_lock_minutes || '15'}
                onChange={(e) => setSettings({ ...settings, auto_lock_minutes: e.target.value })}
                className="w-full px-3 py-2 rounded-xl border bg-[#F7F8FA] dark:bg-slate-800 tabular-nums"
              />
            </div>
            <div>
              <label className="block font-bold mb-1">تفعيل شاشة الوقوف (Splash) بعد الخمول (دقائق)</label>
              <input
                type="number"
                min={1}
                value={settings.standby_splash_minutes || '5'}
                onChange={(e) => setSettings({ ...settings, standby_splash_minutes: e.target.value })}
                className="w-full px-3 py-2 rounded-xl border bg-[#F7F8FA] dark:bg-slate-800 tabular-nums"
              />
            </div>
            <div className="flex items-end">
              <label className="w-full flex items-center gap-2 p-2.5 rounded-xl border border-[#E7EAF0] dark:border-slate-700 bg-[#F7F8FA] dark:bg-slate-800 font-bold cursor-pointer">
                <input
                  type="checkbox"
                  checked={(settings.standby_require_password ?? '1') === '1'}
                  onChange={(e) =>
                    setSettings({ ...settings, standby_require_password: e.target.checked ? '1' : '0' })
                  }
                />
                <span>طلب كلمة المرور عند العودة من شاشة الوقوف</span>
              </label>
            </div>
          </div>

          {/* Theme Mode Toggle */}
          <div className="flex items-center justify-between p-3 rounded-xl bg-[#F7F8FA] dark:bg-[#0D1326] border border-[#E7EAF0] dark:border-[#1E294B]">
            <span className="font-bold">نمط الواجهة (ليلي — مجرة درب التبانة هو الافتراضي)</span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setSettings({ ...settings, theme_mode: 'light' })}
                className={`px-3 py-1.5 rounded-lg font-bold flex items-center gap-1 ${
                  settings.theme_mode === 'light' ? 'bg-[#2563EB] text-white' : 'text-[#7B8494] dark:text-slate-400'
                }`}
              >
                <Sun className="w-3.5 h-3.5" /> نهاري
              </button>
              <button
                type="button"
                onClick={() => setSettings({ ...settings, theme_mode: 'dark' })}
                className={`px-3 py-1.5 rounded-lg font-bold flex items-center gap-1 ${
                  (settings.theme_mode || 'dark') === 'dark' ? 'bg-[#2563EB] text-white' : 'text-[#7B8494] dark:text-slate-400'
                }`}
              >
                <Moon className="w-3.5 h-3.5" /> ليلي (مجرة درب التبانة)
              </button>
            </div>
          </div>

          {/* Custom Company Logo Upload */}
          <div className="p-3 rounded-xl border border-[#E7EAF0] dark:border-slate-700 space-y-2">
            <div className="font-bold flex items-center gap-1.5">
              <ImageIcon className="w-4 h-4 text-[#2563EB]" />
              <span>شعار الشركة المخصص في الفواتير والواجهة</span>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <input type="file" accept="image/*" onChange={handleLogoUpload} />
              {settings.store_logo_path && (
                <button
                  type="button"
                  onClick={async () => {
                    await apiFetch('/api/settings/logo', { method: 'DELETE' });
                    loadAll();
                    onSettingsChanged();
                  }}
                  className="text-red-600 font-bold underline"
                >
                  استعادة شعار MAMO الافتراضي
                </button>
              )}
            </div>
          </div>

          <button type="submit" className="w-full py-2.5 rounded-xl bg-[#2563EB] text-white font-bold">
            حفظ الإعدادات
          </button>
        </form>

        {/* Performance Diagnostics & 6,000 Products / 60,000 Invoices Stress Test */}
        <div className="bg-white dark:bg-[#171E29] border border-[#E7EAF0] dark:border-slate-800 rounded-2xl p-5 space-y-4 text-xs">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-extrabold flex items-center gap-2">
              <Activity className="w-4 h-4 text-[#2563EB]" />
              <span>مراقبة أداء قاعدة البيانات SQLite</span>
            </h2>
            {diag?.integrityOk ? (
              <span className="text-emerald-600 font-bold flex items-center gap-1">
                <CheckCircle2 className="w-4 h-4" /> قاعدة سليمة 100%
              </span>
            ) : null}
          </div>

          {diag && (
            <div className="grid grid-cols-2 gap-3">
              <div className="p-3 rounded-xl bg-[#F7F8FA] dark:bg-slate-800">
                <div className="text-[#7B8494]">عدد المنتجات</div>
                <div className="text-base font-black tabular-nums">{String(diag.productCount)}</div>
              </div>
              <div className="p-3 rounded-xl bg-[#F7F8FA] dark:bg-slate-800">
                <div className="text-[#7B8494]">عدد الفواتير</div>
                <div className="text-base font-black tabular-nums">{String(diag.invoiceCount)}</div>
              </div>
              <div className="p-3 rounded-xl bg-[#F7F8FA] dark:bg-slate-800">
                <div className="text-[#7B8494]">حجم قاعدة البيانات</div>
                <div className="text-base font-black tabular-nums">
                  {(Number(diag.dbSizeBytes) / 1024).toFixed(1)} KB
                </div>
              </div>
              <div className="p-3 rounded-xl bg-[#F7F8FA] dark:bg-slate-800">
                <div className="text-[#7B8494]">سرعة البحث المفهرس / الذاكرة</div>
                <div className="text-base font-black tabular-nums">
                  {String(diag.searchTimeMs)} ms · {String(diag.memoryUsageMb)} MB
                </div>
              </div>
              <div className="col-span-2 p-3 rounded-xl bg-[#F7F8FA] dark:bg-slate-800 flex justify-between">
                <span className="text-[#7B8494]">وضع القراءة/الكتابة: <strong className="uppercase">{String(diag.walMode)}</strong></span>
                <span className="text-[#7B8494]">
                  آخر نسخة: <strong>{diag.lastBackup ? String((diag.lastBackup as { created_at: string }).created_at).slice(0, 10) : 'لا يوجد'}</strong>
                </span>
              </div>
            </div>
          )}

          <div className="pt-2 border-t border-[#E7EAF0] space-y-2">
            <button
              type="button"
              disabled={benching}
              onClick={runStressBenchmark}
              className="w-full py-2.5 rounded-xl bg-[#EAF2FF] text-[#2563EB] hover:bg-blue-100 font-bold"
            >
              {benching
                ? 'جارٍ اختبار 6,000 صنف و60,000 فاتورة و180,000 بند في قاعدة معزولة...'
                : 'تشغيل اختبار الإجهاد المرجعي (6,000 صنف + 60,000 فاتورة)'}
            </button>

            {benchResult && (
              <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 space-y-1">
                <div className="font-bold">نتيجة الاختبار المرجعي الحقيقي على هذا الجهاز:</div>
                <div>
                  الأصناف: {String(benchResult.productsTested)} · الفواتير: {String(benchResult.invoicesTested)} · البنود:{' '}
                  {String(benchResult.invoiceItemsTested)}
                </div>
                <div>
                  زمن البحث المفهرس: <strong className="tabular-nums">{String(benchResult.indexedSearchMs)} ms</strong> (الهدف &lt; 200ms) ·{' '}
                  سلامة القاعدة: {benchResult.integrityOk ? 'سليمة OK' : 'فشل'}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Windows Build & Laptop Installation Guide */}
      <div className="bg-white dark:bg-[#171E29] border border-[#E7EAF0] dark:border-slate-800 rounded-2xl p-5 space-y-4 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-extrabold flex items-center gap-2 text-[#2563EB]">
            <Monitor className="w-4 h-4" />
            <span>دليل بناء وتثبيت التطبيق على نظام Windows (EXE / MSI) على اللابتوب</span>
          </h2>
          <span className="text-[11px] font-bold text-[#7B8494]">Tauri 2 Desktop · يعمل 100% دون إنترنت</span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div className="p-3.5 rounded-xl bg-[#F7F8FA] dark:bg-slate-800/70 border border-[#E7EAF0] dark:border-slate-700 space-y-1.5">
            <div className="font-extrabold text-[#202938] dark:text-white">1. تجهيز الأدوات المطلوبة على اللابتوب (مرة واحدة فقط)</div>
            <ul className="list-disc pr-4 space-y-1 text-[#7B8494] leading-relaxed">
              <li>تثبيت <strong>Node.js (LTS)</strong> من الموقع الرسمي <code>nodejs.org</code>.</li>
              <li>تثبيت <strong>Rust</strong> عبر أداة <code>rustup-init.exe</code> من <code>rustup.rs</code>.</li>
              <li>تثبيت <strong>Microsoft Visual Studio C++ Build Tools</strong> (اختر Desktop development with C++).</li>
              <li>تأكد من وجود <strong>WebView2 Runtime</strong> (مثبت افتراضياً في Windows 10/11).</li>
            </ul>
          </div>

          <div className="p-3.5 rounded-xl bg-[#F7F8FA] dark:bg-slate-800/70 border border-[#E7EAF0] dark:border-slate-700 space-y-2">
            <div className="font-extrabold text-[#202938] dark:text-white">2. أوامر البناء داخل مجلد المشروع (PowerShell / CMD)</div>
            {[
              { label: 'تثبيت الحزم والاعتماديات', cmd: 'npm install' },
              { label: 'بناء ملف التثبيت EXE / MSI لنظام Windows', cmd: 'npm run tauri build' },
            ].map((item) => (
              <div key={item.cmd} className="space-y-1">
                <div className="text-[11px] text-[#7B8494]">{item.label}:</div>
                <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-white dark:bg-slate-900 border border-[#E7EAF0] dark:border-slate-700 font-mono text-[11px]" dir="ltr">
                  <span className="truncate">{item.cmd}</span>
                  <button
                    type="button"
                    onClick={() => copyCommand(item.cmd)}
                    className="px-2 py-1 rounded bg-[#EAF2FF] text-[#2563EB] font-sans font-bold flex items-center gap-1 shrink-0"
                  >
                    {copiedCmd === item.cmd ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                    <span>{copiedCmd === item.cmd ? 'تم النسخ' : 'نسخ'}</span>
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="p-3.5 rounded-xl bg-[#EAF2FF]/60 dark:bg-slate-800/50 border border-[#2563EB]/20 space-y-1 text-[#202938] dark:text-slate-200 leading-relaxed">
          <div className="font-extrabold text-[#2563EB]">3. مكان ملف التثبيت وموقع قاعدة البيانات بعد التنزيل:</div>
          <p>
            • بعد انتهاء البناء ستجد ملف التثبيت الجاهز في المسار:{' '}
            <code className="px-1.5 py-0.5 rounded bg-white dark:bg-slate-900 font-mono" dir="ltr">src-tauri\target\release\bundle\msi\*.msi</code>{' '}
            أو{' '}
            <code className="px-1.5 py-0.5 rounded bg-white dark:bg-slate-900 font-mono" dir="ltr">src-tauri\target\release\bundle\nsis\*-setup.exe</code>.
          </p>
          <p>
            • شغّل الملف كـ «تثبيت عادي»، وسيعمل التطبيق كبرنامج Windows مستقل بأيقونة <strong>MAMO HARDWARE</strong> دون متصفح، وتُحفظ قاعدة البيانات محلياً في مجلد بيانات المستخدم{' '}
            <code className="px-1.5 py-0.5 rounded bg-white dark:bg-slate-900 font-mono" dir="ltr">%APPDATA%\com.mamo.hardware</code>.
          </p>
          <p>
            • أو ارفع المشروع إلى <strong>GitHub</strong> ليعمل ملف{' '}
            <code className="px-1.5 py-0.5 rounded bg-white dark:bg-slate-900 font-mono" dir="ltr">.github/workflows/build-windows.yml</code>{' '}
            تلقائياً عبر <strong>GitHub Actions</strong> ويُجهّز لك ملفات <code dir="ltr">.exe</code> و<code dir="ltr">.msi</code> للتحميل المباشر دون الحاجة لتثبيت أدوات البناء على جهازك.
          </p>
        </div>
      </div>

      {/* Audit Logs */}
      <div className="bg-white dark:bg-[#171E29] border border-[#E7EAF0] dark:border-slate-800 rounded-2xl overflow-hidden">
        <div className="p-4 border-b font-bold text-sm">سجل التدقيق الأمني والمحاسبي</div>
        <div className="max-h-64 overflow-y-auto divide-y divide-[#E7EAF0] text-xs">
          {auditLogs.map((log) => (
            <div key={String(log.id)} className="px-4 py-2.5 flex items-center justify-between gap-4">
              <div>
                <span className="font-bold">{String(log.user_name)}</span>{' '}
                <span className="text-[#7B8494]">({String(log.action)})</span> — {String(log.details)}
              </div>
              <span className="text-[11px] text-[#7B8494] tabular-nums shrink-0">
                {String(log.created_at).slice(0, 19).replace('T', ' ')}
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
