import { useState, type FC, type FormEvent } from 'react';
import { ArrowRight, Search } from 'lucide-react';
import { formatUkVrm, isPlausibleUkVrm, normaliseVrm } from '../../lib/vrm';

interface VrmSearchBarProps {
  initialValue?: string;
  onSubmitVrm: (normalisedVrm: string) => void;
  buttonLabel?: string;
  placeholder?: string;
  variant?: 'hero' | 'light' | 'compact';
  onDark?: boolean;
  loading?: boolean;
  className?: string;
}

export const VrmSearchBar: FC<VrmSearchBarProps> = ({
  initialValue = '',
  onSubmitVrm,
  buttonLabel = 'Get free check',
  placeholder = 'AB12 CDE',
  variant = 'hero',
  onDark = false,
  loading = false,
  className = '',
}) => {
  const [raw, setRaw] = useState(initialValue ? formatUkVrm(initialValue) : '');
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const clean = normaliseVrm(raw);
    if (!clean) {
      setError('Pop in a UK registration first (for example, AB12 CDE).');
      return;
    }
    if (!isPlausibleUkVrm(clean)) {
      setError('That does not look like a valid UK registration format.');
      return;
    }
    setError(null);
    onSubmitVrm(clean);
  };

  const isCompact = variant === 'compact';

  return (
    <form onSubmit={handleSubmit} noValidate className={`w-full ${className}`}>
      <div
        className={`flex flex-col gap-2.5 sm:flex-row sm:items-stretch ${
          isCompact
            ? 'rounded-xl border border-slate-200 bg-white p-1.5 shadow-xs'
            : 'rounded-2xl border border-slate-200/90 bg-white p-2 shadow-[0_12px_36px_rgba(0,87,255,0.12)]'
        }`}
      >
        {/* Classic UK plate-inspired input */}
        <label
          className={`relative flex flex-1 items-stretch overflow-hidden border-2 transition-all focus-within:ring-4 ${
            isCompact
              ? 'rounded-lg border-slate-300 bg-[#FFD426]/95 focus-within:border-[#0057FF] focus-within:ring-[#0057FF]/15'
              : 'rounded-xl border-slate-900/15 bg-[#FFD426] focus-within:border-[#0057FF] focus-within:ring-[#0057FF]/20'
          }`}
        >
          <span className="sr-only">UK vehicle registration number</span>
          <span
            aria-hidden="true"
            className={`flex shrink-0 flex-col items-center justify-end bg-[#0047AB] font-extrabold leading-none text-white ${
              isCompact ? 'w-7 pb-1 text-[9px]' : 'w-10 pb-2 text-[11px]'
            }`}
          >
            UK
          </span>
          <input
            type="text"
            value={raw}
            onChange={(e) => {
              const next = e.target.value.toUpperCase().replace(/[^A-Z0-9 ]/g, '').slice(0, 9);
              setRaw(next);
              if (error) setError(null);
            }}
            placeholder={placeholder}
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            aria-invalid={Boolean(error)}
            className={`uk-plate-font w-full bg-transparent text-slate-950 placeholder:text-slate-900/35 focus:outline-none ${
              isCompact ? 'h-10 px-3 text-base' : 'h-14 px-4 text-xl sm:text-2xl'
            }`}
          />
        </label>

        <button
          type="submit"
          disabled={loading}
          className={`inline-flex shrink-0 cursor-pointer items-center justify-center gap-2 bg-[#0057FF] font-bold text-white transition-all hover:bg-[#0046D5] active:scale-[0.99] focus:outline-none focus:ring-4 focus:ring-[#0057FF]/25 disabled:cursor-not-allowed disabled:opacity-60 ${
            isCompact
              ? 'h-10 rounded-lg px-4 text-sm'
              : 'h-14 rounded-xl px-7 text-base shadow-md shadow-[#0057FF]/25 hover:shadow-lg hover:shadow-[#0057FF]/30'
          }`}
        >
          {isCompact ? <Search className="h-4 w-4" /> : null}
          <span>{loading ? 'Checking…' : buttonLabel}</span>
          {!isCompact && !loading && <ArrowRight className="h-4 w-4" />}
        </button>
      </div>

      {error && (
        <p
          role="alert"
          className={`mt-2.5 text-xs font-semibold ${onDark ? 'text-[#FFD426]' : 'text-rose-600'}`}
        >
          {error}
        </p>
      )}
    </form>
  );
};
