import React from 'react';

interface MamoLogoProps {
  customLogoPath?: string;
  size?: 'sm' | 'md' | 'lg';
  showText?: boolean;
}

export const MamoLogo: React.FC<MamoLogoProps> = ({
  customLogoPath,
  size = 'md',
  showText = false,
}) => {
  const boxSize =
    size === 'lg' ? 'w-16 h-16 rounded-2xl' : size === 'sm' ? 'w-9 h-9 rounded-lg' : 'w-11 h-11 rounded-xl';
  const letterSize = size === 'lg' ? 'text-3xl' : size === 'sm' ? 'text-lg' : 'text-2xl';

  return (
    <div className="flex items-center gap-3 shrink-0">
      {customLogoPath ? (
        <div
          className={`${boxSize} overflow-hidden bg-white dark:bg-slate-800 border border-[#CBD5E1] dark:border-slate-700 shadow-sm flex items-center justify-center shrink-0`}
        >
          <img
            src={customLogoPath}
            alt="شعار متجر خردوات المامو"
            className="w-full h-full object-contain"
            referrerPolicy="no-referrer"
          />
        </div>
      ) : (
        <div
          className={`${boxSize} metallic-chrome-badge flex items-center justify-center relative overflow-hidden shrink-0`}
        >
          <div className="absolute inset-0 bg-gradient-to-tr from-transparent via-white/40 to-transparent pointer-events-none" />
          <span className={`${letterSize} font-black tracking-tight metallic-text-3d select-none`}>
            M
          </span>
        </div>
      )}

      {showText && (
        <div className="min-w-0 leading-tight">
          <div className="text-sm font-extrabold tracking-wide text-[#202938] dark:text-slate-100 whitespace-nowrap">
            MAMO HARDWARE
          </div>
          <div className="text-xs font-semibold text-[#2563EB] dark:text-blue-400 whitespace-nowrap">
            متجر خردوات المامو
          </div>
        </div>
      )}
    </div>
  );
};
