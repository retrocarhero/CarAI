import type { FC } from 'react';
import { formatUkVrm } from '../lib/vrm';

interface UkPlateBadgeProps {
  vrm: string;
  variant?: 'rear' | 'front';
  size?: 'sm' | 'md' | 'lg';
  showUkBand?: boolean;
  className?: string;
}

const SIZE_CLASSES: Record<NonNullable<UkPlateBadgeProps['size']>, string> = {
  sm: 'h-7 text-xs rounded-md',
  md: 'h-9 text-sm rounded-lg',
  lg: 'h-12 text-xl sm:text-2xl rounded-xl',
};

const BAND_CLASSES: Record<NonNullable<UkPlateBadgeProps['size']>, string> = {
  sm: 'w-4 text-[7px]',
  md: 'w-5 text-[8px]',
  lg: 'w-7 text-[10px]',
};

export const UkPlateBadge: FC<UkPlateBadgeProps> = ({
  vrm,
  variant = 'rear',
  size = 'md',
  showUkBand = true,
  className = '',
}) => {
  const formatted = formatUkVrm(vrm) || vrm.toUpperCase();
  const isRear = variant === 'rear';

  return (
    <span
      className={`inline-flex items-stretch overflow-hidden border shadow-[0_1px_2px_rgba(15,23,42,0.08)] select-all ${
        isRear
          ? 'bg-[#FFD426] text-slate-950 border-slate-900/20'
          : 'bg-white text-slate-950 border-slate-300'
      } ${SIZE_CLASSES[size]} ${className}`}
      aria-label={`UK registration plate ${formatted}`}
    >
      {showUkBand && (
        <span
          className={`flex flex-col items-center justify-end bg-[#1849C6] text-white font-bold pb-0.5 leading-none shrink-0 ${BAND_CLASSES[size]}`}
        >
          <span>UK</span>
        </span>
      )}
      <span
        className={`uk-plate-font inline-flex items-center justify-center whitespace-nowrap ${
          size === 'sm' ? 'px-2' : size === 'md' ? 'px-2.5' : 'px-3.5'
        }`}
      >
        {formatted}
      </span>
    </span>
  );
};
