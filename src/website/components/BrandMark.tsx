import type { FC } from 'react';

interface BrandMarkProps {
  tone?: 'light' | 'dark';
  compact?: boolean;
}

export const BrandMark: FC<BrandMarkProps> = ({ tone = 'dark', compact = false }) => {
  const isLight = tone === 'light';
  return (
    <span className="inline-flex items-center gap-2.5 select-none">
      <svg
        width="34"
        height="34"
        viewBox="0 0 36 36"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
        className="shrink-0"
      >
        <rect width="36" height="36" rx="10" fill={isLight ? '#0057FF' : '#0057FF'} />
        <path
          d="M18 6.5L27.5 10.4V17.6C27.5 23.4 23.4 27.9 18 29.5C12.6 27.9 8.5 23.4 8.5 17.6V10.4L18 6.5Z"
          fill="white"
          fillOpacity="0.16"
          stroke="white"
          strokeWidth="1.9"
          strokeLinejoin="round"
        />
        <path
          d="M13.6 18.2L16.6 21.2L22.6 14.8"
          stroke="#FFD426"
          strokeWidth="2.6"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
      {!compact && (
        <span className="flex items-baseline leading-none">
          <span
            className={`font-display text-[21px] font-extrabold tracking-tight ${
              isLight ? 'text-white' : 'text-slate-950'
            }`}
          >
            Car<span className={isLight ? 'text-[#60A5FA]' : 'text-[#0057FF]'}>AI</span>
          </span>
        </span>
      )}
    </span>
  );
};
