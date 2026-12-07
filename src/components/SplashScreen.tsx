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
    <div className="fixed inset-0 z-50 flex flex-col items-center justify-center milky-way-sky text-slate-100 select-none overflow-hidden">
      {/* Subtle Milky Way cosmic nebula glow */}
      <div className="absolute inset-0 pointer-events-none opacity-65">
        <div className="absolute -top-32 right-1/4 w-[28rem] h-[28rem] rounded-full bg-indigo-600/20 blur-3xl" />
        <div className="absolute -bottom-32 left-1/4 w-[28rem] h-[28rem] rounded-full bg-sky-500/15 blur-3xl" />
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
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5, delay: 0.12 }}
          className="text-3xl md:text-4xl font-black text-white tracking-wide"
        >
          خردوات المامو
        </motion.h1>

        <motion.p
          initial={{ opacity: 0, letterSpacing: '0.25em' }}
          animate={{ opacity: 1, letterSpacing: '0.12em' }}
          transition={{ duration: 0.55, delay: 0.22 }}
          className="mt-1.5 text-sm font-bold text-sky-300/90 uppercase"
        >
          MAMO HARDWARE
        </motion.p>

        <motion.div
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.4, delay: 0.36 }}
          className="mt-6 px-6 py-3 rounded-xl bg-[#0D1326]/90 backdrop-blur-md border border-[#1E294B] shadow-lg"
        >
          <div className="text-[11px] font-semibold text-slate-400">إدارة</div>
          <div className="text-base font-extrabold metallic-text-3d mt-0.5">{managerName}</div>
          <div className="text-[11px] font-bold tracking-widest text-slate-400 mt-0.5">
            AHMAD NAWAR AL MAMO
          </div>
        </motion.div>

        <motion.div
          initial={{ scaleX: 0 }}
          animate={{ scaleX: 1 }}
          transition={{ duration: 1.7, ease: 'easeInOut' }}
          className="mt-8 w-56 h-1 bg-gradient-to-l from-sky-400 via-blue-500 to-indigo-500 rounded-full origin-right"
        />

        <button
          onClick={onFinish}
          className="mt-6 text-xs font-semibold text-slate-400 hover:text-sky-300 transition-colors px-4 py-1.5 rounded-lg hover:bg-white/10"
        >
          تخطي المقدمة ←
        </button>
      </motion.div>
    </div>
  );
};
