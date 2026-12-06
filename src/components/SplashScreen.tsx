import React, { useEffect } from 'react';
import { motion } from 'motion/react';
import { MamoLogo } from './MamoLogo';

interface SplashScreenProps {
  customLogoPath?: string;
  managerName?: string;
  onFinish: () => void;
}

export const SplashScreen: React.FC<SplashScreenProps> = ({
  customLogoPath,
  managerName = 'أحمد نوار المامو',
  onFinish,
}) => {
  useEffect(() => {
    const timer = setTimeout(onFinish, 2100);
    return () => clearTimeout(timer);
  }, [onFinish]);

  return (
    <div className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-gradient-to-br from-[#F7F8FA] via-[#FFFFFF] to-[#EAF2FF] text-[#202938] select-none overflow-hidden">
      {/* Subtle architectural metallic light beams */}
      <div className="absolute inset-0 pointer-events-none opacity-40">
        <div className="absolute -top-32 right-1/4 w-96 h-96 rounded-full bg-[#2563EB]/10 blur-3xl" />
        <div className="absolute -bottom-32 left-1/4 w-96 h-96 rounded-full bg-slate-300/30 blur-3xl" />
      </div>

      <motion.div
        initial={{ opacity: 0, scale: 0.92 }}
        animate={{ opacity: 1, scale: 1 }}
        transition={{ duration: 0.45, ease: [0.16, 1, 0.3, 1] }}
        className="relative z-10 flex flex-col items-center text-center px-6"
      >
        <motion.div
          initial={{ y: -12, opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          transition={{ duration: 0.4 }}
          className="mb-5"
        >
          <MamoLogo customLogoPath={customLogoPath} size="lg" />
        </motion.div>

        <motion.h1
          initial={{ opacity: 0, letterSpacing: '0.25em' }}
          animate={{ opacity: 1, letterSpacing: '0.08em' }}
          transition={{ duration: 0.55, delay: 0.12 }}
          className="text-3xl md:text-4xl font-black metallic-text-3d tracking-wider"
        >
          MAMO HARDWARE
        </motion.h1>

        <motion.p
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.4, delay: 0.25 }}
          className="mt-2 text-lg font-bold text-[#2563EB]"
        >
          متجر خردوات المامو
        </motion.p>

        <motion.div
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.4, delay: 0.38 }}
          className="mt-6 px-6 py-3 rounded-xl bg-white/90 border border-[#E7EAF0] shadow-sm"
        >
          <div className="text-[11px] font-semibold text-[#7B8494]">إدارة</div>
          <div className="text-base font-extrabold metallic-text-3d mt-0.5">{managerName}</div>
          <div className="text-[11px] font-bold tracking-widest text-slate-400 mt-0.5">
            AHMAD NAWAR AL MAMO
          </div>
        </motion.div>

        <motion.div
          initial={{ scaleX: 0 }}
          animate={{ scaleX: 1 }}
          transition={{ duration: 1.7, ease: 'easeInOut' }}
          className="mt-8 w-56 h-1 bg-[#2563EB] rounded-full origin-right"
        />

        <button
          onClick={onFinish}
          className="mt-6 text-xs font-semibold text-[#7B8494] hover:text-[#2563EB] transition-colors px-4 py-1.5 rounded-lg hover:bg-white/70"
        >
          تخطي المقدمة ←
        </button>
      </motion.div>
    </div>
  );
};
