import React, { useEffect, useRef, useState } from 'react';
import { BrowserMultiFormatReader, type IScannerControls } from '@zxing/browser';
import { Camera, Usb, X, RefreshCw, CheckCircle2, ScanBarcode, AlertCircle } from 'lucide-react';

interface BarcodeScannerModalProps {
  title?: string;
  subtitle?: string;
  onDetected: (code: string) => void;
  onClose: () => void;
}

export const BarcodeScannerModal: React.FC<BarcodeScannerModalProps> = ({
  title = 'مسح الباركود بالكاميرا أو قارئ USB',
  subtitle = 'وجّه الكاميرا نحو الباركود أو امسحه مباشرة بقارئ الباركود الموصول بالـ USB.',
  onDetected,
  onClose,
}) => {
  const [mode, setMode] = useState<'camera' | 'usb'>('camera');
  const [usbCode, setUsbCode] = useState('');
  const [cameras, setCameras] = useState<MediaDeviceInfo[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>('');
  const [cameraError, setCameraError] = useState('');
  const [cameraReady, setCameraReady] = useState(false);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const controlsRef = useRef<IScannerControls | null>(null);
  const usbInputRef = useRef<HTMLInputElement | null>(null);
  const detectedOnceRef = useRef(false);

  useEffect(() => {
    if (mode === 'usb') {
      setTimeout(() => usbInputRef.current?.focus(), 60);
      return;
    }

    let cancelled = false;
    detectedOnceRef.current = false;
    setCameraError('');
    setCameraReady(false);

    const startCamera = async () => {
      try {
        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
          setCameraError('المتصفح أو الجهاز الحالي لا يدعم الوصول المباشر للكاميرا؛ يمكنك استخدام قارئ USB أو الإدخال اليدوي.');
          return;
        }

        const devices = await BrowserMultiFormatReader.listVideoInputDevices();
        if (cancelled) return;
        setCameras(devices);

        const preferredId =
          selectedDeviceId ||
          devices.find((d) => /back|rear|environment/i.test(d.label))?.deviceId ||
          devices[0]?.deviceId ||
          undefined;

        if (!selectedDeviceId && preferredId) {
          setSelectedDeviceId(preferredId);
        }

        if (!videoRef.current) return;
        const reader = new BrowserMultiFormatReader();
        const controls = await reader.decodeFromVideoDevice(
          preferredId,
          videoRef.current,
          (result, _err) => {
            if (cancelled || detectedOnceRef.current) return;
            if (result) {
              const text = result.getText().trim();
              if (text) {
                detectedOnceRef.current = true;
                controlsRef.current?.stop();
                onDetected(text);
              }
            }
          }
        );

        if (cancelled) {
          controls.stop();
          return;
        }
        controlsRef.current = controls;
        setCameraReady(true);
      } catch (err) {
        if (cancelled) return;
        const msg = err instanceof Error ? err.message : '';
        if (msg.toLowerCase().includes('permission') || msg.toLowerCase().includes('notallowed')) {
          setCameraError('تم رفض إذن الكاميرا. يرجى السماح بالوصول للكاميرا أو التبديل إلى وضع قارئ USB.');
        } else {
          setCameraError('تعذر تشغيل الكاميرا على هذا الجهاز. تأكد من توصيل كاميرا أو استخدم قارئ باركود USB.');
        }
      }
    };

    startCamera();

    return () => {
      cancelled = true;
      controlsRef.current?.stop();
      controlsRef.current = null;
    };
  }, [mode, selectedDeviceId, onDetected]);

  // Global USB wedge listener while modal is open
  useEffect(() => {
    let buffer = '';
    let lastTime = 0;

    const handleKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'SELECT')) {
        return;
      }
      const now = Date.now();
      if (now - lastTime > 120) {
        buffer = '';
      }
      lastTime = now;

      if (e.key === 'Enter') {
        if (buffer.trim().length >= 3) {
          e.preventDefault();
          controlsRef.current?.stop();
          onDetected(buffer.trim());
        }
        buffer = '';
      } else if (e.key.length === 1) {
        buffer += e.key;
      }
    };

    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [onDetected]);

  const handleUsbSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = usbCode.trim();
    if (!cleaned) return;
    controlsRef.current?.stop();
    onDetected(cleaned);
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-white dark:bg-[#171E29] rounded-2xl w-full max-w-lg border border-[#E7EAF0] dark:border-slate-800 shadow-2xl overflow-hidden">
        <div className="px-6 py-4 border-b border-[#E7EAF0] dark:border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-[#EAF2FF] text-[#2563EB] flex items-center justify-center">
              <ScanBarcode className="w-5 h-5" />
            </div>
            <div>
              <h3 className="font-extrabold text-sm">{title}</h3>
              <p className="text-[11px] text-[#7B8494]">{subtitle}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              controlsRef.current?.stop();
              onClose();
            }}
            className="p-2 rounded-xl border border-[#E7EAF0] dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Mode Switcher */}
        <div className="px-6 pt-4 flex items-center gap-2">
          <button
            type="button"
            onClick={() => setMode('camera')}
            className={`flex-1 py-2.5 rounded-xl text-xs font-bold flex items-center justify-center gap-2 border transition ${
              mode === 'camera'
                ? 'bg-[#2563EB] text-white border-[#2563EB]'
                : 'bg-[#F7F8FA] dark:bg-slate-800 border-[#E7EAF0] dark:border-slate-700 text-[#7B8494]'
            }`}
          >
            <Camera className="w-4 h-4" />
            <span>التصوير بالكاميرا</span>
          </button>
          <button
            type="button"
            onClick={() => setMode('usb')}
            className={`flex-1 py-2.5 rounded-xl text-xs font-bold flex items-center justify-center gap-2 border transition ${
              mode === 'usb'
                ? 'bg-[#2563EB] text-white border-[#2563EB]'
                : 'bg-[#F7F8FA] dark:bg-slate-800 border-[#E7EAF0] dark:border-slate-700 text-[#7B8494]'
            }`}
          >
            <Usb className="w-4 h-4" />
            <span>قارئ الباركود USB / يدوي</span>
          </button>
        </div>

        <div className="p-6 space-y-4">
          {mode === 'camera' ? (
            <div className="space-y-3">
              {cameras.length > 1 && (
                <div className="flex items-center gap-2">
                  <RefreshCw className="w-4 h-4 text-[#7B8494]" />
                  <select
                    value={selectedDeviceId}
                    onChange={(e) => setSelectedDeviceId(e.target.value)}
                    className="flex-1 px-3 py-2 rounded-xl border border-[#E7EAF0] dark:border-slate-700 bg-[#F7F8FA] dark:bg-slate-800 text-xs font-bold"
                  >
                    {cameras.map((cam, idx) => (
                      <option key={cam.deviceId || idx} value={cam.deviceId}>
                        {cam.label || `كاميرا ${idx + 1}`}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="relative rounded-2xl overflow-hidden bg-slate-950 aspect-video flex items-center justify-center border border-[#E7EAF0] dark:border-slate-800">
                <video ref={videoRef} className="w-full h-full object-cover" muted playsInline />

                {!cameraError && (
                  <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                    <div className="w-64 h-36 border-2 border-[#3B82F6] rounded-xl shadow-[0_0_0_9999px_rgba(0,0,0,0.35)] relative">
                      <div className="absolute inset-x-2 top-1/2 h-0.5 bg-red-500/80 animate-pulse" />
                    </div>
                  </div>
                )}

                {!cameraReady && !cameraError && (
                  <div className="absolute inset-0 bg-slate-950/80 flex flex-col items-center justify-center text-white text-xs gap-2">
                    <Camera className="w-7 h-7 text-blue-400 animate-pulse" />
                    <span>جارٍ تشغيل الكاميرا محلياً دون إنترنت...</span>
                  </div>
                )}

                {cameraError && (
                  <div className="absolute inset-0 bg-slate-950/90 p-6 flex flex-col items-center justify-center text-center gap-3">
                    <AlertCircle className="w-8 h-8 text-amber-400" />
                    <p className="text-xs text-slate-200 leading-relaxed">{cameraError}</p>
                    <button
                      type="button"
                      onClick={() => setMode('usb')}
                      className="px-4 py-2 rounded-xl bg-[#2563EB] text-white text-xs font-bold"
                    >
                      التبديل إلى قارئ USB
                    </button>
                  </div>
                )}
              </div>

              <div className="text-[11px] text-[#7B8494] text-center">
                يدعم القراءة الفورية لجميع معايير الباركود (EAN-13, Code 128, QR, UPC) محلياً 100% — ويمكنك أيضاً المسح بقارئ USB مباشرة.
              </div>
            </div>
          ) : (
            <form onSubmit={handleUsbSubmit} className="space-y-4">
              <div className="p-4 rounded-xl bg-[#EAF2FF]/60 dark:bg-slate-800/70 border border-[#CBD5E1] dark:border-slate-700 text-xs text-[#202938] dark:text-slate-200 space-y-1">
                <div className="font-bold flex items-center gap-1.5 text-[#2563EB]">
                  <Usb className="w-4 h-4" />
                  <span>جاهز لاستقبال قارئ الباركود USB</span>
                </div>
                <p className="text-[11px] text-[#7B8494]">
                  بمجرد تمرير القارئ على الباركود، سيتم إدخال الرمز وتنفيذ الإضافة تلقائياً عند ضغط Enter.
                </p>
              </div>

              <div>
                <label className="block text-xs font-bold mb-1.5">رمز الباركود</label>
                <input
                  ref={usbInputRef}
                  type="text"
                  value={usbCode}
                  onChange={(e) => setUsbCode(e.target.value)}
                  placeholder="امسح الباركود بالقارئ أو اكتبه يدوياً..."
                  className="w-full px-4 py-3 rounded-xl border border-[#2563EB] bg-[#F7F8FA] dark:bg-slate-800 text-sm font-bold tabular-nums tracking-wider"
                  autoFocus
                />
              </div>

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2.5 rounded-xl border border-[#E7EAF0] text-xs font-bold"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  className="px-5 py-2.5 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-bold flex items-center gap-1.5"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  <span>اعتماد الباركود</span>
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};
