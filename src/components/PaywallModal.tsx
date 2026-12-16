import { useState, type FC } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Crown,
  Loader2,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import type { PlanTier } from '../types/plateIntel';
import { startPlanUpgrade } from '../lib/billing';

interface PaywallModalProps {
  open: boolean;
  currentPlan: PlanTier;
  onClose: () => void;
  onAlreadyEntitledRetry?: () => void;
}

export const PaywallModal: FC<PaywallModalProps> = ({
  open,
  currentPlan,
  onClose,
  onAlreadyEntitledRetry,
}) => {
  const [busyPlan, setBusyPlan] = useState<'buyer_pass' | 'trade_pro' | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  if (!open) return null;

  const handleSelectPlan = async (plan: 'buyer_pass' | 'trade_pro') => {
    setBusyPlan(plan);
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      const result = await startPlanUpgrade(plan);
      setStatusMessage(result.message);
      if (result.started && result.provider === 'google_play' && onAlreadyEntitledRetry) {
        onAlreadyEntitledRetry();
        onClose();
      }
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Unable to start checkout right now.',
      );
    } finally {
      setBusyPlan(null);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Upgrade Car AI Plan"
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/65 p-4 backdrop-blur-xs"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-xl overflow-hidden rounded-3xl bg-white shadow-2xl"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-slate-100 bg-gradient-to-r from-blue-600 to-indigo-600 px-5 py-4 text-white">
          <div className="flex items-center gap-2.5">
            <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-white/15">
              <Crown className="h-5 w-5 text-amber-300" />
            </div>
            <div>
              <h2 className="text-base font-extrabold">Unlock Full Car AI Intelligence</h2>
              <p className="text-xs text-blue-100">
                Current plan: <strong className="uppercase">{currentPlan.replace('_', ' ')}</strong>
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close upgrade modal"
            className="flex h-9 w-9 items-center justify-center rounded-xl bg-white/15 text-white hover:bg-white/25"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-4 p-5">
          <div className="grid gap-3 sm:grid-cols-2">
            {/* Buyer Pass */}
            <div className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-slate-50/70 p-4">
              <div>
                <div className="flex items-center justify-between">
                  <span className="text-sm font-extrabold text-slate-900">Buyer Pass</span>
                  <span className="rounded-full bg-blue-50 px-2 py-0.5 text-[10px] font-bold text-blue-700">
                    One-Off
                  </span>
                </div>
                <div className="mt-2 flex items-baseline gap-1">
                  <span className="font-mono text-2xl font-extrabold text-slate-900">£14.99</span>
                  <span className="text-xs text-slate-500">/ 3 full reports</span>
                </div>
                <ul className="mt-3 space-y-1.5 text-xs text-slate-700">
                  {[
                    'Experian Finance, Stolen & MIAFTR Write-Off',
                    'SalvageGuide 3M+ UK Salvage Auction History',
                    'Auto Trader Retail / Private / Trade Valuation',
                    'Full AI Inspection & £ UK Repair Cost Guide',
                    'Branded 2-Page Shareable PDF Report',
                  ].map((feat) => (
                    <li key={feat} className="flex items-start gap-1.5">
                      <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" />
                      <span>{feat}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <button
                type="button"
                disabled={busyPlan !== null}
                onClick={() => handleSelectPlan('buyer_pass')}
                className="mt-4 flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-slate-900 px-4 text-xs font-bold text-white hover:bg-slate-800 disabled:opacity-50"
              >
                {busyPlan === 'buyer_pass' ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <ShieldCheck className="h-4 w-4" />
                )}
                <span>Get Buyer Pass</span>
              </button>
            </div>

            {/* Trade Pro */}
            <div className="flex flex-col justify-between rounded-2xl border-2 border-blue-600 bg-blue-50/40 p-4">
              <div>
                <div className="flex items-center justify-between">
                  <span className="text-sm font-extrabold text-slate-900">Trade Pro</span>
                  <span className="rounded-full bg-blue-600 px-2 py-0.5 text-[10px] font-bold text-white">
                    Best Value
                  </span>
                </div>
                <div className="mt-2 flex items-baseline gap-1">
                  <span className="font-mono text-2xl font-extrabold text-slate-900">£39</span>
                  <span className="text-xs text-slate-500">/ month</span>
                </div>
                <ul className="mt-3 space-y-1.5 text-xs text-slate-700">
                  {[
                    'Everything in Buyer Pass — Unlimited Reports',
                    'Forecourt & Auction Radar Multi-Car Ranking',
                    '1-Tap CSV Auction Sheet Export & Watchlist',
                    'On-Site Viewing Co-Pilot & Advert Auditor',
                    'Priority Cached Lookups for Zero-Delay Bidding',
                  ].map((feat) => (
                    <li key={feat} className="flex items-start gap-1.5">
                      <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-blue-600" />
                      <span>{feat}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <button
                type="button"
                disabled={busyPlan !== null}
                onClick={() => handleSelectPlan('trade_pro')}
                className="mt-4 flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 text-xs font-bold text-white shadow-sm shadow-blue-600/25 hover:bg-blue-700 disabled:opacity-50"
              >
                {busyPlan === 'trade_pro' ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Sparkles className="h-4 w-4" />
                )}
                <span>Upgrade to Trade Pro</span>
              </button>
            </div>
          </div>

          {statusMessage && (
            <div className="rounded-xl border border-blue-200 bg-blue-50 px-3.5 py-2.5 text-xs font-medium text-blue-900">
              {statusMessage}
            </div>
          )}

          {errorMessage && (
            <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-950">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
              <span>{errorMessage}</span>
            </div>
          )}

          {currentPlan !== 'free' && onAlreadyEntitledRetry && (
            <button
              type="button"
              onClick={() => {
                onAlreadyEntitledRetry();
                onClose();
              }}
              className="w-full rounded-xl border border-emerald-200 bg-emerald-50 py-2.5 text-xs font-bold text-emerald-800 hover:bg-emerald-100"
            >
              Your account is already {currentPlan.replace('_', ' ').toUpperCase()} — Load Full Guide Now
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
