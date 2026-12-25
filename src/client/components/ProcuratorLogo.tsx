import React, { useState } from 'react';
import { PROCURATOR_LOGO_FALLBACK_SRC, PROCURATOR_LOGO_SRC } from '../../shared/branding';

export { PROCURATOR_LOGO_FALLBACK_SRC, PROCURATOR_LOGO_SRC };

interface ProcuratorLogoProps {
  /** 'mark' frames the shield emblem cleanly for compact headers; 'full' shows the complete shield + wordmark logo. */
  variant?: 'mark' | 'full';
  className?: string;
  /** Optional custom logo source (for tests or pre-resolved data URIs) */
  srcOverride?: string;
}

export const ProcuratorLogo: React.FC<ProcuratorLogoProps> = ({
  variant = 'mark',
  className = '',
  srcOverride,
}) => {
  const [fallbackLevel, setFallbackLevel] = useState<0 | 1 | 2>(0);

  const activeSrc =
    fallbackLevel === 0
      ? srcOverride || PROCURATOR_LOGO_SRC
      : fallbackLevel === 1
      ? PROCURATOR_LOGO_FALLBACK_SRC
      : null;

  const handleImageError = () => {
    if (fallbackLevel === 0) {
      console.warn(
        `[Branding] Primary Procurator logo failed to load (${activeSrc}); falling back to packaged app icon.`
      );
      setFallbackLevel(1);
    } else if (fallbackLevel === 1) {
      console.error(
        `[Branding] Both primary logo and fallback icon failed to load; rendering text-only fallback.`
      );
      setFallbackLevel(2);
    }
  };

  if (variant === 'full') {
    if (!activeSrc) {
      return (
        <div
          className={`rounded-2xl overflow-hidden bg-slate-900 border border-white/15 shadow-sm flex flex-col items-center justify-center shrink-0 text-white select-none ${className}`}
          aria-label="Procurator"
        >
          <span className="text-2xl font-extrabold tracking-widest leading-none">P</span>
          <span className="text-[8px] font-bold tracking-[0.2em] uppercase text-slate-300 mt-1">
            PROCURATOR
          </span>
        </div>
      );
    }

    return (
      <div
        className={`rounded-2xl overflow-hidden bg-[#f7f8fc] border border-[var(--pr-border)] shadow-sm flex items-center justify-center shrink-0 ${className}`}
      >
        <img
          src={activeSrc}
          alt="Procurator"
          className="w-full h-full object-contain select-none"
          draggable={false}
          onError={handleImageError}
        />
      </div>
    );
  }

  if (!activeSrc) {
    return (
      <span
        className={`inline-flex items-center justify-center rounded-md overflow-hidden bg-slate-900 border border-white/15 text-white font-extrabold text-xs tracking-wider shrink-0 select-none ${className}`}
        aria-label="Procurator"
      >
        P
      </span>
    );
  }

  return (
    <span
      className={`inline-flex items-center justify-center rounded-md overflow-hidden bg-[#f7f8fc] border border-[var(--pr-border)] shrink-0 ${className}`}
    >
      <img
        src={activeSrc}
        alt="Procurator"
        className="w-full h-full object-cover scale-[1.58] origin-[50%_30%] select-none"
        draggable={false}
        onError={handleImageError}
      />
    </span>
  );
};
