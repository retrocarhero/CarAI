import type { FC } from 'react';
import { Cloud, CloudOff, Crown, LogOut, ShieldCheck } from 'lucide-react';
import type { ApiMode, AppScreen, PlanTier } from '../types/plateIntel';
import type { PlatformCapabilities } from '../lib/mediaInput';
import { useAuth } from '../contexts/AuthContext';

interface HeaderNavProps {
  activeScreen: AppScreen;
  onSelectScreen: (screen: AppScreen) => void;
  capabilities: PlatformCapabilities;
  apiMode: ApiMode;
  isLiveConfigured: boolean;
  onToggleApiMode: () => void;
  planTier: PlanTier;
  buyerPassCredits?: number;
  onOpenPaywall: () => void;
}

const SCREEN_TITLES: Record<AppScreen, string> = {
  capture: 'Car AI',
  dossier: 'Vehicle Report',
  history: 'Saved Reports',
};

export const HeaderNav: FC<HeaderNavProps> = ({
  activeScreen,
  onSelectScreen,
  capabilities,
  apiMode,
  isLiveConfigured,
  onToggleApiMode,
  planTier,
  buyerPassCredits = 0,
  onOpenPaywall,
}) => {
  const { user, signOut } = useAuth();
  const userInitial = (user?.email?.trim()[0] ?? 'U').toUpperCase();
  const showModeToggle = import.meta.env.DEV || apiMode === 'mock';

  return (
    <header className="sticky top-0 z-40 border-b border-slate-200/80 bg-white/95 backdrop-blur-md">
      <div className="mx-auto flex h-14 max-w-3xl items-center justify-between gap-2 px-4">
        {/* Brand / Screen Title */}
        <button
          type="button"
          onClick={() => onSelectScreen('capture')}
          className="flex min-w-0 items-center gap-2.5 text-left focus:outline-none"
        >
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-blue-600 text-white shadow-sm shadow-blue-600/25">
            <ShieldCheck className="h-5 w-5" />
          </div>
          <div className="min-w-0 leading-tight">
            <div className="truncate text-[15px] font-bold tracking-tight text-slate-900">
              {SCREEN_TITLES[activeScreen]}
            </div>
            <div className="truncate text-[11px] font-medium text-slate-500">
              {user?.email ?? (capabilities.isNativeAndroid ? 'UK Vehicle Check' : 'UK Vehicle History')}
            </div>
          </div>
        </button>

        {/* Right Controls: Plan Pill + Live/Demo pill + Sign Out */}
        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={onOpenPaywall}
            className={`inline-flex h-8 items-center gap-1 rounded-full border px-2.5 text-xs font-bold transition-colors ${
              planTier === 'trade_pro'
                ? 'border-blue-200 bg-blue-600 text-white hover:bg-blue-700'
                : planTier === 'buyer_pass'
                  ? 'border-indigo-200 bg-indigo-50 text-indigo-700 hover:bg-indigo-100'
                  : 'border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100'
            }`}
          >
            <Crown className="h-3.5 w-3.5" />
            <span>
              {planTier === 'trade_pro'
                ? 'Trade Pro'
                : planTier === 'buyer_pass'
                  ? `Buyer Pass (${buyerPassCredits})`
                  : 'Upgrade'}
            </span>
          </button>

          {showModeToggle && (
            <button
              type="button"
              onClick={onToggleApiMode}
              title={
                isLiveConfigured
                  ? 'Switch between Live API and Demo data (Dev only)'
                  : 'Add VITE_SUPABASE_URL & VITE_SUPABASE_ANON_KEY to .env.local to connect Live API'
              }
              className={`inline-flex h-8 items-center gap-1.5 rounded-full border px-2.5 text-xs font-semibold transition-colors ${
                apiMode === 'live'
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                  : 'border-slate-200 bg-slate-100 text-slate-600 hover:bg-slate-200/70'
              }`}
            >
              {apiMode === 'live' ? (
                <Cloud className="h-3.5 w-3.5 text-emerald-600" />
              ) : (
                <CloudOff className="h-3.5 w-3.5 text-slate-500" />
              )}
              <span>{apiMode === 'live' ? 'Live' : 'Demo'}</span>
            </button>
          )}

          {user && (
            <button
              type="button"
              onClick={() => void signOut()}
              title={`Sign out (${user.email ?? 'Account'})`}
              aria-label="Sign out"
              className="inline-flex h-8 items-center gap-1.5 rounded-full border border-slate-200 bg-white pl-1 pr-2.5 text-xs font-semibold text-slate-700 transition-colors hover:border-rose-200 hover:bg-rose-50 hover:text-rose-700"
            >
              <span className="flex h-6 w-6 items-center justify-center rounded-full bg-blue-600 text-[11px] font-bold text-white">
                {userInitial}
              </span>
              <LogOut className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>
    </header>
  );
};
