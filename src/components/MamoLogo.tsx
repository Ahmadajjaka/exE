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

  return (
    <div className="flex items-center gap-3 shrink-0">
      {customLogoPath ? (
        <div
          className={`${boxSize} overflow-hidden bg-white dark:bg-[#0D1326] border border-[#CBD5E1] dark:border-[#24345C] shadow-sm flex items-center justify-center shrink-0`}
        >
          <img
            src={customLogoPath}
            alt="شعار خردوات المامو"
            className="w-full h-full object-contain"
            referrerPolicy="no-referrer"
          />
        </div>
      ) : (
        <div
          className={`${boxSize} milky-way-badge overflow-hidden flex items-center justify-center relative shrink-0`}
          title="خردوات المامو"
        >
          <img
            src="/favicon.png"
            alt="أيقونة خردوات المامو"
            className="w-full h-full object-cover"
          />
          <span className="sr-only">M</span>
        </div>
      )}

      {showText && (
        <div className="min-w-0 leading-tight">
          <div className="text-sm font-black tracking-wide text-[#202938] dark:text-white whitespace-nowrap">
            خردوات المامو
          </div>
          <div className="text-[11px] font-bold tracking-wider text-[#2563EB] dark:text-sky-300/90 whitespace-nowrap">
            MAMO HARDWARE
          </div>
        </div>
      )}
    </div>
  );
};
