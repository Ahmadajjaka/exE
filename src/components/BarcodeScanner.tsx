import React, { useEffect, useRef, useState } from 'react';
import { BrowserMultiFormatReader, type IScannerControls } from '@zxing/browser';
import { Camera, Usb, X, RefreshCw, CheckCircle2, ScanBarcode, AlertCircle } from 'lucide-react';

export interface BarcodeScannerProps {
  /** Called whenever a barcode is detected via USB keyboard-emulated reader or device camera */
  onDetected: (code: string, source: 'usb' | 'camera' | 'manual') => void;
  /** Listen globally for USB HID keyboard-emulated barcode scanners when mounted */
  enableGlobalUsb?: boolean;
  /** Disable global USB capture temporarily (e.g., when a child form modal is open) */
  pauseGlobalUsb?: boolean;
  /** Controlled modal open state (optional; if omitted, renders a trigger button + internal modal) */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** Trigger button label when used inline inside POS or Inventory toolbars */
  buttonLabel?: string;
  showTriggerButton?: boolean;
  showUsbReadyHint?: boolean;
  title?: string;
  subtitle?: string;
  className?: string;
}

function playBeepFeedback() {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(1080, ctx.currentTime);
    gain.gain.setValueAtTime(0.06, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.11);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.12);
    setTimeout(() => {
      ctx.close().catch(() => {});
    }, 200);
  } catch {
    // Audio feedback is optional
  }
}

export const BarcodeScanner: React.FC<BarcodeScannerProps> = ({
  onDetected,
  enableGlobalUsb = true,
  pauseGlobalUsb = false,
  open: controlledOpen,
  onOpenChange,
  buttonLabel = 'مسح باركود (كاميرا / USB)',
  showTriggerButton = true,
  showUsbReadyHint = false,
  title = 'مسح الباركود بالكاميرا أو قارئ USB',
  subtitle = 'وجّه الكاميرا نحو الباركود أو امسحه مباشرة بقارئ الباركود الموصول بالـ USB.',
  className = '',
}) => {
  const [internalOpen, setInternalOpen] = useState(false);
  const isModalOpen = controlledOpen !== undefined ? controlledOpen : internalOpen;
  const setModalOpen = (next: boolean) => {
    if (controlledOpen === undefined) setInternalOpen(next);
    onOpenChange?.(next);
  };

  const [mode, setMode] = useState<'camera' | 'usb'>('camera');
  const [usbCode, setUsbCode] = useState('');
  const [lastScanned, setLastScanned] = useState<{ code: string; source: string } | null>(null);
  const [cameras, setCameras] = useState<MediaDeviceInfo[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>('');
  const [cameraError, setCameraError] = useState('');
  const [cameraReady, setCameraReady] = useState(false);
  const [permissionState, setPermissionState] = useState<'checking' | 'prompt' | 'granted' | 'denied' | 'unsupported'>('checking');
  const [cameraRetryTick, setCameraRetryTick] = useState(0);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const controlsRef = useRef<IScannerControls | null>(null);
  const usbInputRef = useRef<HTMLInputElement | null>(null);
  const detectedOnceRef = useRef(false);
  const onDetectedRef = useRef(onDetected);
  onDetectedRef.current = onDetected;

  const emitDetection = (rawCode: string, source: 'usb' | 'camera' | 'manual') => {
    const clean = rawCode.trim();
    if (!clean) return;
    playBeepFeedback();
    setLastScanned({
      code: clean,
      source: source === 'camera' ? 'الكاميرا' : source === 'usb' ? 'قارئ USB' : 'إدخال يدوي',
    });
    onDetectedRef.current(clean, source);
  };

  // Request explicit camera permission directly via user gesture
  const handleRequestCameraPermission = async () => {
    setCameraError('');
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setPermissionState('unsupported');
      setCameraError('الجهاز الحالي لا يدعم الوصول المباشر للكاميرا؛ يمكنك استخدام قارئ USB أو الإدخال اليدوي.');
      return;
    }
    try {
      setPermissionState('checking');
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' } },
      });
      stream.getTracks().forEach((t) => t.stop());
      setPermissionState('granted');
      setCameraRetryTick((n) => n + 1);
    } catch (err) {
      const msg = err instanceof Error ? `${err.name} ${err.message}` : '';
      if (/notallowed|permission|denied/i.test(msg)) {
        setPermissionState('denied');
        setCameraError('تم رفض إذن الكاميرا. اسمح للتطبيق باستخدام الكاميرا من أيقونة القفل في المتصفح أو إعدادات الخصوصية في Windows، ثم اضغط إعادة المحاولة.');
      } else {
        setPermissionState('denied');
        setCameraError('تعذر العثور على كاميرا متصلة أو تشغيلها. تأكد من توصيل الكاميرا أو استخدم قارئ باركود USB.');
      }
    }
  };

  // Global USB HID keyboard-emulated barcode wedge listener
  useEffect(() => {
    if (!enableGlobalUsb || pauseGlobalUsb || isModalOpen) return;

    let buffer = '';
    let lastKeyTime = 0;

    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isFormInput =
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable);
      const isMarkedBarcodeInput = Boolean(target?.getAttribute?.('data-barcode-input'));

      if (isFormInput && !isMarkedBarcodeInput) {
        return;
      }

      const now = Date.now();
      if (now - lastKeyTime > 120) {
        buffer = '';
      }
      lastKeyTime = now;

      if (e.key === 'Enter' || e.key === 'Tab') {
        if (buffer.trim().length >= 3) {
          e.preventDefault();
          emitDetection(buffer.trim(), 'usb');
          buffer = '';
        } else {
          buffer = '';
        }
        return;
      }

      if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
        buffer += e.key;
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [enableGlobalUsb, pauseGlobalUsb, isModalOpen]);

  // Camera & USB Modal Lifecycle with explicit permission request
  useEffect(() => {
    if (!isModalOpen) {
      controlsRef.current?.stop();
      controlsRef.current = null;
      return;
    }

    if (mode === 'usb') {
      const focusTimer = setTimeout(() => usbInputRef.current?.focus(), 60);
      return () => clearTimeout(focusTimer);
    }

    let cancelled = false;
    detectedOnceRef.current = false;
    setCameraError('');
    setCameraReady(false);

    const startCamera = async () => {
      try {
        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
          setPermissionState('unsupported');
          setCameraError('الجهاز الحالي لا يدعم الوصول المباشر للكاميرا؛ يمكنك استخدام قارئ USB أو الإدخال اليدوي.');
          return;
        }

        // Check permission status if Permissions API is available
        if (navigator.permissions?.query) {
          try {
            const perm = await navigator.permissions.query({ name: 'camera' as PermissionName });
            if (cancelled) return;
            if (perm.state === 'denied') {
              setPermissionState('denied');
              setCameraError('إذن الكاميرا مرفوض حالياً. اضغط «طلب إذن الكاميرا» بعد السماح لها من المتصفح أو إعدادات Windows.');
              return;
            }
          } catch {
            // Some browsers/WebView2 throw on 'camera' permission query; proceed straight to getUserMedia
          }
        }

        // Explicitly request camera permission via getUserMedia before enumerating cameras
        setPermissionState('checking');
        const permStream = await navigator.mediaDevices.getUserMedia({
          video: selectedDeviceId ? { deviceId: { exact: selectedDeviceId } } : { facingMode: { ideal: 'environment' } },
        });
        permStream.getTracks().forEach((track) => track.stop());
        if (cancelled) return;
        setPermissionState('granted');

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
          (result) => {
            if (cancelled || detectedOnceRef.current) return;
            if (result) {
              const text = result.getText().trim();
              if (text) {
                detectedOnceRef.current = true;
                controlsRef.current?.stop();
                emitDetection(text, 'camera');
                setModalOpen(false);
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
        const msg = err instanceof Error ? `${err.name} ${err.message}` : '';
        if (/notallowed|permission|denied/i.test(msg)) {
          setPermissionState('denied');
          setCameraError('يرجى السماح بإذن الكاميرا لمسح الباركود، أو التبديل إلى وضع قارئ USB.');
        } else {
          setPermissionState('prompt');
          setCameraError('تعذر تشغيل الكاميرا على هذا الجهاز. اضغط طلب إذن الكاميرا أو استخدم قارئ باركود USB.');
        }
      }
    };

    startCamera();

    return () => {
      cancelled = true;
      controlsRef.current?.stop();
      controlsRef.current = null;
    };
  }, [isModalOpen, mode, selectedDeviceId, cameraRetryTick]);

  const handleUsbSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = usbCode.trim();
    if (!cleaned) return;
    emitDetection(cleaned, 'usb');
    setUsbCode('');
    setModalOpen(false);
  };

  return (
    <>
      {(showTriggerButton || showUsbReadyHint) && (
        <div className={`inline-flex items-center gap-2 ${className}`}>
          {showTriggerButton && (
            <button
              type="button"
              onClick={() => setModalOpen(true)}
              title="مسح الباركود بالكاميرا أو قارئ USB"
              className="px-3 py-2 rounded-xl bg-[#EAF2FF] dark:bg-blue-950/50 hover:bg-blue-100 dark:hover:bg-blue-900/60 text-[#2563EB] dark:text-blue-300 text-xs font-bold flex items-center gap-1.5 shrink-0 whitespace-nowrap transition-colors"
            >
              <ScanBarcode className="w-4 h-4" />
              <span>{buttonLabel}</span>
            </button>
          )}
          {showUsbReadyHint && enableGlobalUsb && !pauseGlobalUsb && (
            <span className="hidden lg:inline-flex items-center gap-1 text-[11px] font-semibold text-[#7B8494] dark:text-slate-400 whitespace-nowrap">
              <Usb className="w-3.5 h-3.5 text-[#2563EB] dark:text-blue-400" />
              <span>
                {lastScanned ? `آخر مسح (${lastScanned.source}): ${lastScanned.code}` : 'قارئ USB جاهز للمسح الفوري'}
              </span>
            </span>
          )}
        </div>
      )}

      {isModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/65 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-lg bg-white dark:bg-[#0D1326] border border-[#E7EAF0] dark:border-[#1E294B] rounded-2xl shadow-2xl overflow-hidden text-xs">
            {/* Header */}
            <div className="px-5 py-4 border-b border-[#E7EAF0] dark:border-[#1E294B] flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-[#EAF2FF] dark:bg-blue-950/70 text-[#2563EB] dark:text-blue-400 flex items-center justify-center shrink-0">
                  <ScanBarcode className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-sm font-extrabold text-[#202938] dark:text-white">{title}</h3>
                  <p className="text-[11px] text-[#7B8494] dark:text-slate-400 mt-0.5">{subtitle}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  controlsRef.current?.stop();
                  setModalOpen(false);
                }}
                className="p-2 rounded-xl border border-[#E7EAF0] dark:border-[#1E294B] hover:bg-slate-100 dark:hover:bg-slate-800"
                aria-label="إغلاق"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Mode Switcher */}
            <div className="px-5 pt-4">
              <div className="grid grid-cols-2 gap-1.5 p-1 bg-[#F7F8FA] dark:bg-[#141D36] rounded-xl">
                <button
                  type="button"
                  onClick={() => setMode('camera')}
                  className={`py-2 px-3 rounded-lg font-bold flex items-center justify-center gap-2 transition-colors ${
                    mode === 'camera'
                      ? 'bg-[#2563EB] text-white shadow-sm'
                      : 'text-[#7B8494] dark:text-slate-400 hover:text-[#202938] dark:hover:text-white'
                  }`}
                >
                  <Camera className="w-4 h-4" />
                  <span>التصوير بالكاميرا</span>
                </button>
                <button
                  type="button"
                  onClick={() => setMode('usb')}
                  className={`py-2 px-3 rounded-lg font-bold flex items-center justify-center gap-2 transition-colors ${
                    mode === 'usb'
                      ? 'bg-[#2563EB] text-white shadow-sm'
                      : 'text-[#7B8494] dark:text-slate-400 hover:text-[#202938] dark:hover:text-white'
                  }`}
                >
                  <Usb className="w-4 h-4" />
                  <span>قارئ USB / إدخال مباشر</span>
                </button>
              </div>
            </div>

            {/* Scanner Body */}
            <div className="p-5 space-y-4">
              {mode === 'camera' ? (
                <div className="space-y-3">
                  {cameras.length > 1 && (
                    <div className="flex items-center justify-between gap-2">
                      <label className="font-bold text-[#7B8494] dark:text-slate-300 shrink-0">اختر الكاميرا:</label>
                      <select
                        value={selectedDeviceId}
                        onChange={(e) => setSelectedDeviceId(e.target.value)}
                        className="flex-1 px-3 py-1.5 rounded-xl border border-[#E7EAF0] dark:border-[#1E294B] bg-[#F7F8FA] dark:bg-[#141D36] font-semibold"
                      >
                        {cameras.map((cam, idx) => (
                          <option key={cam.deviceId || idx} value={cam.deviceId}>
                            {cam.label || `كاميرا ${idx + 1}`}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  <div className="relative rounded-2xl overflow-hidden bg-slate-950 border border-slate-800 aspect-video flex items-center justify-center">
                    <video ref={videoRef} className="w-full h-full object-cover" muted playsInline />

                    {cameraReady && !cameraError && (
                      <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                        <div className="w-64 h-36 rounded-xl border-2 border-[#3B82F6] shadow-[0_0_0_9999px_rgba(0,0,0,0.35)] relative">
                          <div className="absolute inset-x-2 top-1/2 -translate-y-1/2 h-0.5 bg-red-500/80 animate-pulse" />
                        </div>
                      </div>
                    )}

                    {!cameraReady && !cameraError && (
                      <div className="absolute inset-0 flex flex-col items-center justify-center text-white gap-2.5 bg-slate-950/80 p-4 text-center">
                        <RefreshCw className="w-6 h-6 animate-spin text-[#60A5FA]" />
                        <span className="font-bold">
                          {permissionState === 'checking'
                            ? 'جارٍ طلب إذن الكاميرا وتشغيلها...'
                            : 'جارٍ تشغيل الكاميرا وقراءة الباركود...'}
                        </span>
                      </div>
                    )}

                    {cameraError && (
                      <div className="absolute inset-0 flex flex-col items-center justify-center text-center p-5 bg-slate-950/92 text-white space-y-3">
                        <AlertCircle className="w-8 h-8 text-amber-400" />
                        <p className="font-bold leading-relaxed max-w-sm">{cameraError}</p>
                        <div className="flex flex-wrap items-center justify-center gap-2">
                          {permissionState !== 'unsupported' && (
                            <button
                              type="button"
                              onClick={handleRequestCameraPermission}
                              className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold flex items-center gap-1.5"
                            >
                              <Camera className="w-4 h-4" />
                              <span>طلب إذن الكاميرا وتشغيلها</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => setMode('usb')}
                            className="px-4 py-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white font-bold"
                          >
                            الانتقال إلى قارئ USB
                          </button>
                        </div>
                      </div>
                    )}
                  </div>

                  <p className="text-[11px] text-[#7B8494] dark:text-slate-400 text-center">
                    يدعم الباركود الخطي (EAN-13, Code-128, UPC) ورموز QR Code تلقائياً.
                  </p>
                </div>
              ) : (
                <form onSubmit={handleUsbSubmit} className="space-y-3">
                  <div className="p-4 rounded-xl bg-[#F7F8FA] dark:bg-slate-800 border border-[#E7EAF0] dark:border-slate-700 space-y-2">
                    <div className="flex items-center gap-2 font-bold text-[#2563EB]">
                      <CheckCircle2 className="w-4 h-4" />
                      <span>جاهز لاستقبال المسح من جهاز USB Barcode Scanner</span>
                    </div>
                    <p className="text-[11px] text-[#7B8494] leading-relaxed">
                      وصل قارئ الباركود بمنفذ USB وامسح الملصق مباشرة؛ سيُدرج الرمز وتُنفّذ العملية فوراً دون الحاجة للضغط بالماوس.
                    </p>
                  </div>

                  <div>
                    <label className="block font-bold mb-1">رمز الباركود المقروء</label>
                    <input
                      ref={usbInputRef}
                      type="text"
                      autoFocus
                      data-barcode-input="true"
                      value={usbCode}
                      onChange={(e) => setUsbCode(e.target.value)}
                      placeholder="امسح الباركود بمسدس USB أو اكتبه واضغط Enter..."
                      className="w-full px-3.5 py-2.5 rounded-xl border-2 border-[#2563EB]/40 bg-white dark:bg-slate-900 text-sm font-bold tabular-nums focus:outline-none focus:border-[#2563EB]"
                      dir="ltr"
                    />
                  </div>

                  <div className="flex justify-end gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => setModalOpen(false)}
                      className="px-4 py-2 rounded-xl border border-[#E7EAF0] dark:border-slate-700 font-bold"
                    >
                      إلغاء
                    </button>
                    <button
                      type="submit"
                      className="px-5 py-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white font-bold"
                    >
                      تطبيق الباركود
                    </button>
                  </div>
                </form>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
};
