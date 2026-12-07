import React, { useEffect, useState } from 'react';
import {
  Printer,
  Wifi,
  Bluetooth,
  Usb,
  Plus,
  Trash2,
  CheckCircle2,
  X,
  RefreshCw,
  AlertCircle,
  Star,
  Send,
} from 'lucide-react';
import type { PrinterConnectionType, PrinterProfile } from '../types';
import { apiFetch } from '../lib/api';
import {
  fetchPrinterHubState,
  getActiveBleDeviceName,
  pairBluetoothThermalPrinter,
  printEscPosViaBluetooth,
  savePrinterHubState,
} from '../lib/printers';

interface PrinterHubModalProps {
  onClose: () => void;
  onUpdated?: () => void;
}

const DEFAULT_FORM = (): Omit<PrinterProfile, 'id'> => ({
  name: 'طابعة الفواتير الرئيسية',
  connectionType: 'usb_system',
  paperSize: '80mm',
  host: '192.168.1.100',
  port: 9100,
  bluetoothName: '',
  bluetoothComPort: '',
  copies: 1,
  autoPrintOnSale: false,
  openCashDrawer: false,
  cutPaper: true,
});

export const PrinterHubModal: React.FC<PrinterHubModalProps> = ({ onClose, onUpdated }) => {
  const [profiles, setProfiles] = useState<PrinterProfile[]>([]);
  const [defaultPrinterId, setDefaultPrinterId] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<Omit<PrinterProfile, 'id'>>(DEFAULT_FORM);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  useEffect(() => {
    fetchPrinterHubState()
      .then((res) => {
        setProfiles(res.profiles);
        setDefaultPrinterId(res.defaultPrinterId);
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  const persist = async (nextProfiles: PrinterProfile[], nextDefaultId: string) => {
    setSaving(true);
    setErr('');
    try {
      await savePrinterHubState({ profiles: nextProfiles, defaultPrinterId: nextDefaultId });
      setProfiles(nextProfiles);
      setDefaultPrinterId(nextDefaultId);
      onUpdated?.();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'تعذر حفظ إعدادات الطابعات.');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.name.trim()) return;
    setMsg('');
    setErr('');
    const id = editingId || `prt_${Date.now()}`;
    const entry: PrinterProfile = { ...form, id, name: form.name.trim() };
    const nextProfiles = editingId
      ? profiles.map((p) => (p.id === editingId ? entry : p))
      : [...profiles, entry];
    const nextDefault = defaultPrinterId || id;
    await persist(nextProfiles, nextDefault);
    setEditingId(null);
    setForm(DEFAULT_FORM());
    setMsg(editingId ? 'تم تحديث إعدادات الطابعة بنجاح.' : 'تمت إضافة الطابعة وحفظها بنجاح.');
  };

  const handleDeleteProfile = async (id: string) => {
    const nextProfiles = profiles.filter((p) => p.id !== id);
    const nextDefault = defaultPrinterId === id ? nextProfiles[0]?.id || '' : defaultPrinterId;
    await persist(nextProfiles, nextDefault);
    setMsg('تم حذف الطابعة من القائمة.');
  };

  const handlePairBluetooth = async () => {
    setErr('');
    setMsg('');
    try {
      const res = await pairBluetoothThermalPrinter();
      setForm((prev) => ({
        ...prev,
        bluetoothName: res.deviceName,
        name: prev.name === 'طابعة الفواتير الرئيسية' ? `طابعة بلوتوث - ${res.deviceName}` : prev.name,
      }));
      setMsg(res.message);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'تعذر الاقتران عبر Bluetooth.');
    }
  };

  const handleTestPrinter = async (profile: PrinterProfile) => {
    setTestingId(profile.id);
    setErr('');
    setMsg('');
    try {
      if (profile.connectionType === 'wifi_ip') {
        const res = await apiFetch<{ ok: boolean; message: string }>('/api/printers/test-wifi', {
          method: 'POST',
          body: JSON.stringify({
            host: profile.host,
            port: profile.port || 9100,
            paperWidth: profile.paperSize === '58mm' ? '58mm' : '80mm',
            printTestSlip: true,
          }),
        });
        setMsg(res.message);
      } else if (profile.connectionType === 'bluetooth') {
        const sentBle = await printEscPosViaBluetooth(
          [
            'MAMO HARDWARE',
            'Bluetooth Printer Test OK',
            `Printer: ${profile.name}`,
            `Time: ${new Date().toISOString().slice(0, 19).replace('T', ' ')}`,
          ],
          profile.cutPaper,
          profile.openCashDrawer
        );
        if (sentBle) {
          setMsg(`تم إرسال ورقة الاختبار مباشرة إلى طابعة البلوتوث (${getActiveBleDeviceName() || profile.bluetoothName}).`);
        } else {
          setMsg('تم توجيه طباعة الاختبار إلى طابعة البلوتوث المقترنة بنظام Windows.');
          window.print();
        }
      } else {
        setMsg('تم فتح نافذة طباعة نظام Windows للطابعة المحددة.');
        window.print();
      }
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'فشل اختبار الطابعة.');
    } finally {
      setTestingId(null);
    }
  };

  const handleTestFormWifi = async () => {
    setErr('');
    setMsg('');
    setTestingId('form_wifi');
    try {
      const res = await apiFetch<{ ok: boolean; message: string }>('/api/printers/test-wifi', {
        method: 'POST',
        body: JSON.stringify({
          host: form.host,
          port: form.port || 9100,
          paperWidth: form.paperSize === '58mm' ? '58mm' : '80mm',
          printTestSlip: true,
        }),
      });
      setMsg(res.message);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'تعذر الاتصال بطابعة Wi-Fi.');
    } finally {
      setTestingId(null);
    }
  };

  const connLabel = (t: PrinterConnectionType) =>
    t === 'wifi_ip' ? 'Wi-Fi / شبكة محلية' : t === 'bluetooth' ? 'بلوتوث (Bluetooth)' : 'USB / طابعة النظام';

  return (
    <div className="no-print fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="w-full max-w-4xl max-h-[90vh] bg-white dark:bg-[#171E29] border border-[#E7EAF0] dark:border-slate-700 rounded-2xl shadow-2xl flex flex-col overflow-hidden text-xs">
        {/* Header */}
        <div className="px-6 py-4 border-b border-[#E7EAF0] dark:border-slate-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-[#EAF2FF] dark:bg-blue-950/60 text-[#2563EB] flex items-center justify-center">
              <Printer className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-extrabold text-[#202938] dark:text-white">
                مركز توصيل وإعداد الطابعات (USB · Wi-Fi · Bluetooth)
              </h2>
              <p className="text-[11px] text-[#7B8494] mt-0.5">
                ربط طابعات الفواتير الحرارية (80mm / 58mm) وطابعات A4 عبر الكابل أو الشبكة اللاسلكية أو البلوتوث
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-xl border border-[#E7EAF0] dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
            aria-label="إغلاق"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-6 space-y-5">
          {msg && (
            <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200 font-bold flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{msg}</span>
            </div>
          )}
          {err && (
            <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 text-red-700 dark:text-red-200 font-bold flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{err}</span>
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            {/* Add / Edit Printer Form */}
            <form
              onSubmit={handleSaveProfile}
              className="lg:col-span-6 bg-[#F7F8FA] dark:bg-slate-800/50 border border-[#E7EAF0] dark:border-slate-700 rounded-2xl p-4 space-y-3.5"
            >
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-extrabold">
                  {editingId ? 'تعديل إعدادات الطابعة' : 'إضافة / وصل طابعة جديدة'}
                </h3>
                {editingId && (
                  <button
                    type="button"
                    onClick={() => {
                      setEditingId(null);
                      setForm(DEFAULT_FORM());
                    }}
                    className="text-[11px] font-bold text-[#2563EB] underline"
                  >
                    إلغاء التعديل
                  </button>
                )}
              </div>

              {/* Connection Type Switcher */}
              <div className="grid grid-cols-3 gap-1.5 p-1 bg-white dark:bg-slate-900 border border-[#E7EAF0] dark:border-slate-700 rounded-xl">
                {[
                  { key: 'usb_system' as const, label: 'USB / ويندوز', icon: Usb },
                  { key: 'wifi_ip' as const, label: 'Wi-Fi / شبكة', icon: Wifi },
                  { key: 'bluetooth' as const, label: 'Bluetooth', icon: Bluetooth },
                ].map((item) => {
                  const Icon = item.icon;
                  const active = form.connectionType === item.key;
                  return (
                    <button
                      key={item.key}
                      type="button"
                      onClick={() => setForm((prev) => ({ ...prev, connectionType: item.key }))}
                      className={`py-2 px-2 rounded-lg font-bold flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap ${
                        active ? 'bg-[#2563EB] text-white' : 'text-[#7B8494] hover:text-[#202938] dark:hover:text-white'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5" />
                      <span>{item.label}</span>
                    </button>
                  );
                })}
              </div>

              <div>
                <label className="block font-bold mb-1">اسم الطابعة المخصص</label>
                <input
                  required
                  value={form.name}
                  onChange={(e) => setForm((prev) => ({ ...prev, name: e.target.value }))}
                  placeholder="مثال: طابعة الكاشير الرئيسية أو HP A4"
                  className="w-full px-3 py-2 rounded-xl border border-[#E7EAF0] dark:border-slate-700 bg-white dark:bg-slate-900"
                />
              </div>

              {/* Connection-specific settings */}
              {form.connectionType === 'wifi_ip' && (
                <div className="p-3 rounded-xl bg-white dark:bg-slate-900 border border-[#E7EAF0] dark:border-slate-700 space-y-2.5">
                  <div className="grid grid-cols-3 gap-2">
                    <div className="col-span-2">
                      <label className="block font-bold mb-1">عنوان الشبكة (Printer IP)</label>
                      <input
                        required
                        value={form.host || ''}
                        onChange={(e) => setForm((prev) => ({ ...prev, host: e.target.value }))}
                        placeholder="192.168.1.100"
                        dir="ltr"
                        className="w-full px-3 py-2 rounded-xl border border-[#E7EAF0] dark:border-slate-700 bg-[#F7F8FA] dark:bg-slate-800 font-mono"
                      />
                    </div>
                    <div>
                      <label className="block font-bold mb-1">المنفذ (Port)</label>
                      <input
                        type="number"
                        value={form.port || 9100}
                        onChange={(e) => setForm((prev) => ({ ...prev, port: Number(e.target.value) || 9100 }))}
                        dir="ltr"
                        className="w-full px-3 py-2 rounded-xl border border-[#E7EAF0] dark:border-slate-700 bg-[#F7F8FA] dark:bg-slate-800 font-mono text-center"
                      />
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={testingId === 'form_wifi'}
                    onClick={handleTestFormWifi}
                    className="w-full py-2 rounded-xl bg-[#EAF2FF] text-[#2563EB] hover:bg-blue-100 font-bold flex items-center justify-center gap-1.5"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>{testingId === 'form_wifi' ? 'جارٍ اختبار الاتصال...' : 'اختبار الاتصال وطباعة تجربة Wi-Fi'}</span>
                  </button>
                </div>
              )}

              {form.connectionType === 'bluetooth' && (
                <div className="p-3 rounded-xl bg-white dark:bg-slate-900 border border-[#E7EAF0] dark:border-slate-700 space-y-2.5">
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block font-bold mb-1">اسم جهاز البلوتوث</label>
                      <input
                        value={form.bluetoothName || ''}
                        onChange={(e) => setForm((prev) => ({ ...prev, bluetoothName: e.target.value }))}
                        placeholder="مثال: RPP-300 / Xprinter"
                        className="w-full px-3 py-2 rounded-xl border border-[#E7EAF0] dark:border-slate-700 bg-[#F7F8FA] dark:bg-slate-800"
                      />
                    </div>
                    <div>
                      <label className="block font-bold mb-1">منفذ COM (اختياري لـ Windows)</label>
                      <input
                        value={form.bluetoothComPort || ''}
                        onChange={(e) => setForm((prev) => ({ ...prev, bluetoothComPort: e.target.value }))}
                        placeholder="COM4"
                        dir="ltr"
                        className="w-full px-3 py-2 rounded-xl border border-[#E7EAF0] dark:border-slate-700 bg-[#F7F8FA] dark:bg-slate-800 font-mono"
                      />
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={handlePairBluetooth}
                    className="w-full py-2 rounded-xl bg-[#EAF2FF] text-[#2563EB] hover:bg-blue-100 font-bold flex items-center justify-center gap-1.5"
                  >
                    <Bluetooth className="w-3.5 h-3.5" />
                    <span>بحث واقتران طابعة Bluetooth</span>
                  </button>
                </div>
              )}

              {/* Paper & Behavior */}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold mb-1">مقاس الورق الافتراضي</label>
                  <select
                    value={form.paperSize}
                    onChange={(e) => setForm((prev) => ({ ...prev, paperSize: e.target.value as PrinterProfile['paperSize'] }))}
                    className="w-full px-3 py-2 rounded-xl border border-[#E7EAF0] dark:border-slate-700 bg-white dark:bg-slate-900 font-bold"
                  >
                    <option value="80mm">حرارية 80mm (كاشير)</option>
                    <option value="58mm">حرارية 58mm (صغيرة)</option>
                    <option value="a4">ورق A4 رسمي</option>
                  </select>
                </div>
                <div>
                  <label className="block font-bold mb-1">عدد النسخ</label>
                  <input
                    type="number"
                    min={1}
                    max={5}
                    value={form.copies}
                    onChange={(e) => setForm((prev) => ({ ...prev, copies: Math.max(1, Number(e.target.value) || 1) }))}
                    className="w-full px-3 py-2 rounded-xl border border-[#E7EAF0] dark:border-slate-700 bg-white dark:bg-slate-900 font-bold tabular-nums text-center"
                  />
                </div>
              </div>

              <div className="space-y-2 pt-1">
                <label className="flex items-center gap-2 font-semibold cursor-pointer">
                  <input
                    type="checkbox"
                    checked={form.autoPrintOnSale}
                    onChange={(e) => setForm((prev) => ({ ...prev, autoPrintOnSale: e.target.checked }))}
                  />
                  <span>فتح/تشغيل الطباعة تلقائياً بعد حفظ فاتورة المبيعات</span>
                </label>
                <label className="flex items-center gap-2 font-semibold cursor-pointer">
                  <input
                    type="checkbox"
                    checked={form.cutPaper}
                    onChange={(e) => setForm((prev) => ({ ...prev, cutPaper: e.target.checked }))}
                  />
                  <span>قص الورق التلقائي للطابعات الحرارية (ESC/POS)</span>
                </label>
                <label className="flex items-center gap-2 font-semibold cursor-pointer">
                  <input
                    type="checkbox"
                    checked={form.openCashDrawer}
                    onChange={(e) => setForm((prev) => ({ ...prev, openCashDrawer: e.target.checked }))}
                  />
                  <span>فتح درج النقد تلقائياً عند الطباعة (Cash Drawer Kick)</span>
                </label>
              </div>

              <button
                type="submit"
                disabled={saving}
                className="w-full py-2.5 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white font-extrabold flex items-center justify-center gap-1.5"
              >
                <Plus className="w-4 h-4" />
                <span>{saving ? 'جارٍ الحفظ...' : editingId ? 'حفظ التعديلات' : 'إضافة وحفظ الطابعة'}</span>
              </button>
            </form>

            {/* Saved Printers List */}
            <div className="lg:col-span-6 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-extrabold">الطابعات المحفوظة ({profiles.length})</h3>
                <span className="text-[11px] text-[#7B8494]">اختر الطابعة الافتراضية للمتجر</span>
              </div>

              {loading ? (
                <div className="p-8 text-center text-[#7B8494]">
                  <RefreshCw className="w-5 h-5 animate-spin mx-auto mb-2" />
                  جارٍ تحميل الطابعات...
                </div>
              ) : profiles.length === 0 ? (
                <div className="p-6 rounded-2xl border border-dashed border-[#CBD5E1] dark:border-slate-700 text-center space-y-2 text-[#7B8494]">
                  <Printer className="w-7 h-7 mx-auto text-slate-400" />
                  <div className="font-bold text-[#202938] dark:text-slate-200">لم تُضف أي طابعة مخصصة بعد</div>
                  <p className="text-[11px] leading-relaxed">
                    يمكنك الطباعة مباشرة عبر طابعات Windows الافتراضية، أو إضافة طابعة USB / Wi-Fi / Bluetooth من النموذج لتخصيص المقاس واختبار الاتصال.
                  </p>
                </div>
              ) : (
                <div className="space-y-2.5">
                  {profiles.map((p) => {
                    const isDefault = defaultPrinterId === p.id;
                    return (
                      <div
                        key={p.id}
                        className={`p-3.5 rounded-2xl border transition-colors space-y-2.5 ${
                          isDefault
                            ? 'bg-[#EAF2FF]/60 dark:bg-blue-950/30 border-[#2563EB]/40'
                            : 'bg-white dark:bg-slate-900 border-[#E7EAF0] dark:border-slate-700'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <div className="font-extrabold text-sm flex items-center gap-1.5">
                              <span>{p.name}</span>
                              {isDefault && (
                                <span className="text-[10px] font-extrabold text-[#2563EB]">(الافتراضية)</span>
                              )}
                            </div>
                            <div className="text-[11px] text-[#7B8494] mt-0.5">
                              {connLabel(p.connectionType)} · مقاس {p.paperSize.toUpperCase()}
                              {p.connectionType === 'wifi_ip' && p.host ? ` · ${p.host}:${p.port || 9100}` : ''}
                              {p.connectionType === 'bluetooth' && p.bluetoothName ? ` · ${p.bluetoothName}` : ''}
                            </div>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            {!isDefault && (
                              <button
                                type="button"
                                onClick={() => persist(profiles, p.id)}
                                title="تعيين كطابعة افتراضية"
                                className="px-2 py-1 rounded-lg bg-[#F7F8FA] dark:bg-slate-800 border border-[#E7EAF0] dark:border-slate-700 hover:text-[#2563EB] font-bold flex items-center gap-1"
                              >
                                <Star className="w-3 h-3" />
                                <span>افتراضية</span>
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => handleDeleteProfile(p.id)}
                              className="p-1.5 rounded-lg text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40"
                              title="حذف الطابعة"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            disabled={testingId === p.id}
                            onClick={() => handleTestPrinter(p)}
                            className="px-3 py-1.5 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white font-bold flex items-center gap-1"
                          >
                            <Send className="w-3 h-3" />
                            <span>{testingId === p.id ? 'جارٍ الاختبار...' : 'اختبار الطباعة'}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setEditingId(p.id);
                              setForm({
                                name: p.name,
                                connectionType: p.connectionType,
                                paperSize: p.paperSize,
                                host: p.host || '192.168.1.100',
                                port: p.port || 9100,
                                bluetoothName: p.bluetoothName || '',
                                bluetoothComPort: p.bluetoothComPort || '',
                                copies: p.copies || 1,
                                autoPrintOnSale: Boolean(p.autoPrintOnSale),
                                openCashDrawer: Boolean(p.openCashDrawer),
                                cutPaper: p.cutPaper !== false,
                              });
                            }}
                            className="px-3 py-1.5 rounded-lg border border-[#E7EAF0] dark:border-slate-700 font-bold"
                          >
                            تعديل الإعدادات
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
