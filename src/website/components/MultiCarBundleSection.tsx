import { useEffect, useState, type FC } from 'react';
import { ArrowRight, Check, Loader2, ShieldCheck, Tag, X } from 'lucide-react';
import {
  CAR_CHECK_BUNDLES,
  formatGbp,
  type CheckoutPlanId,
  type MultiCarBundle,
} from '../../lib/pricingCatalog';
import { getStoredAffiliateAttribution } from '../../lib/affiliate';
import {
  validateRetailPromoCode,
  type PromoValidationResponse,
} from '../../lib/partnerProgrammeApi';
import { Link } from '../router';
import { TradeLeadBanner } from './TradeLeadBanner';

interface MultiCarBundleSectionProps {
  initialSelected?: MultiCarBundle['id'];
  onCheckout?: (planId: CheckoutPlanId, promoCode?: string) => void;
  busyPlanId?: CheckoutPlanId | null;
  showHeader?: boolean;
}

const INCLUDED_IN_EVERY_REPORT = [
  'Experian finance, stolen, MIAFTR write-off & NMR mileage',
  'SalvageGuide auctions, taxi history & DVSA+SMMT recalls',
  'Manufacturer digital service history & Cazana past adverts',
  'Brego current & 3-year future values, demand & UK comparables',
  'Solifi spec, equipment, service intervals, SMR, VED & lifespan',
  'Full AI buying guide, seller questions & downloadable PDF',
];

export const MultiCarBundleSection: FC<MultiCarBundleSectionProps> = ({
  initialSelected = 'bundle_3',
  onCheckout,
  busyPlanId = null,
  showHeader = true,
}) => {
  const [selectedId, setSelectedId] = useState<MultiCarBundle['id']>(initialSelected);
  const [promoInput, setPromoInput] = useState<string>(
    () => getStoredAffiliateAttribution()?.discountCode ?? '',
  );
  const [appliedCode, setAppliedCode] = useState<string>(
    () => getStoredAffiliateAttribution()?.discountCode ?? '',
  );
  const [promoResult, setPromoResult] = useState<PromoValidationResponse | null>(null);
  const [promoLoading, setPromoLoading] = useState(false);

  const selected =
    CAR_CHECK_BUNDLES.find((b) => b.id === selectedId) ?? CAR_CHECK_BUNDLES[2]!;
  const isBusy = busyPlanId === selected.id;

  // Re-validate applied promo code server-side whenever the selected retail package changes
  useEffect(() => {
    if (!appliedCode) {
      setPromoResult(null);
      return;
    }
    let active = true;
    setPromoLoading(true);
    void validateRetailPromoCode(appliedCode, selected.id)
      .then((res) => {
        if (active) setPromoResult(res);
      })
      .catch(() => {
        if (active) setPromoResult(null);
      })
      .finally(() => {
        if (active) setPromoLoading(false);
      });
    return () => {
      active = false;
    };
  }, [appliedCode, selected.id]);

  const handleApplyPromo = () => {
    const clean = promoInput.trim().toUpperCase();
    if (!clean) {
      setAppliedCode('');
      setPromoResult(null);
      return;
    }
    setAppliedCode(clean);
  };

  const handleClearPromo = () => {
    setPromoInput('');
    setAppliedCode('');
    setPromoResult(null);
  };

  const effectiveFinalPricePence =
    promoResult?.valid && typeof promoResult.finalPricePence === 'number'
      ? promoResult.finalPricePence
      : selected.totalPricePence;

  return (
    <div className="mx-auto max-w-5xl">
      {showHeader && (
        <div className="mx-auto max-w-2xl text-center">
          <span className="inline-flex rounded-full bg-white px-3.5 py-1 text-xs font-extrabold uppercase tracking-wider text-[#0057FF] ring-1 ring-[#0057FF]/15">
            Multi-car savings
          </span>
          <h2 className="mt-3 font-display text-3xl font-extrabold text-slate-950 sm:text-4xl">
            Comparing a few cars? Save with a bundle.
          </h2>
          <p className="mt-2.5 text-sm leading-relaxed text-slate-600 sm:text-base">
            Buy once, check whenever you&apos;re ready. Unused credits stay on your account, and
            re-viewing a car you already unlocked is always free.
          </p>
        </div>
      )}

      {/* 3 selectable bundle cards */}
      <div
        role="radiogroup"
        aria-label="Choose how many vehicle reports to buy"
        className={`${showHeader ? 'mt-10' : ''} grid gap-5 md:grid-cols-3`}
      >
        {CAR_CHECK_BUNDLES.map((bundle) => {
          const isSelected = bundle.id === selectedId;
          return (
            <button
              key={bundle.id}
              type="button"
              role="radio"
              aria-checked={isSelected}
              onClick={() => setSelectedId(bundle.id)}
              className={`relative flex cursor-pointer flex-col justify-between rounded-3xl p-6 text-left transition-all ${
                isSelected
                  ? 'border-2 border-[#0057FF] bg-white shadow-[0_18px_42px_rgba(0,87,255,0.16)] -translate-y-0.5'
                  : 'border border-slate-200 bg-white/95 shadow-2xs hover:border-[#0057FF]/45 hover:bg-white hover:shadow-md'
              }`}
            >
              {bundle.badge && (
                <span
                  className={`absolute -top-3 left-5 rounded-full px-3 py-1 text-[11px] font-extrabold uppercase tracking-wide shadow-2xs ${
                    bundle.featured
                      ? 'bg-[#FFD426] text-slate-950'
                      : 'bg-[#0B162C] text-white'
                  }`}
                >
                  {bundle.badge}
                </span>
              )}

              <div>
                <div className="flex items-center justify-between gap-2 pt-1">
                  <span className="font-display text-xl font-extrabold text-slate-950">
                    {bundle.label}
                  </span>
                  <span
                    aria-hidden="true"
                    className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full border-2 transition-colors ${
                      isSelected
                        ? 'border-[#0057FF] bg-[#0057FF] text-white'
                        : 'border-slate-300 bg-white'
                    }`}
                  >
                    {isSelected && <Check className="h-3.5 w-3.5 stroke-[3]" />}
                  </span>
                </div>

                <div className="mt-5 flex items-baseline gap-1.5">
                  <span className="font-display text-4xl font-extrabold tracking-tight text-slate-950 sm:text-[42px]">
                    {formatGbp(bundle.unitPricePence)}
                  </span>
                  <span className="text-sm font-semibold text-slate-500">/ report</span>
                </div>

                <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
                  <span className="font-bold text-slate-800">
                    {bundle.count === 1
                      ? 'One-off payment'
                      : `Total ${formatGbp(bundle.totalPricePence)}`}
                  </span>
                  {bundle.compareAtPence && (
                    <span className="text-slate-400 line-through">
                      {formatGbp(bundle.compareAtPence)}
                    </span>
                  )}
                  {bundle.savingsPence && (
                    <span className="font-bold text-[#0057FF]">
                      Save {formatGbp(bundle.savingsPence)}
                    </span>
                  )}
                </div>

                <p className="mt-4 text-xs leading-relaxed text-slate-600">{bundle.subtitle}</p>
              </div>

              <div className="mt-5 border-t border-slate-100 pt-3.5 text-xs font-bold text-slate-500">
                {bundle.count} full UK {bundle.count === 1 ? 'vehicle credit' : 'vehicle credits'}
              </div>
            </button>
          );
        })}
      </div>

      {/* Included strip + promo code + primary action button */}
      <div className="mt-6 rounded-3xl border border-slate-200 bg-white p-6 shadow-xs sm:p-7">
        <div className="flex flex-col items-stretch justify-between gap-6 lg:flex-row lg:items-center">
          <div className="flex-1 space-y-4">
            <div className="grid gap-x-6 gap-y-2.5 sm:grid-cols-2">
              {INCLUDED_IN_EVERY_REPORT.map((feat) => (
                <div
                  key={feat}
                  className="flex items-start gap-2 text-xs font-medium text-slate-700 sm:text-sm"
                >
                  <Check className="mt-0.5 h-4 w-4 shrink-0 text-[#0057FF]" />
                  <span>{feat}</span>
                </div>
              ))}
            </div>

            {onCheckout && (
              <div className="border-t border-slate-100 pt-3.5">
                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative flex-1 sm:max-w-xs">
                    <Tag className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                    <input
                      type="text"
                      value={promoInput}
                      onChange={(e) => setPromoInput(e.target.value.toUpperCase())}
                      placeholder="Partner promo code (optional)"
                      aria-label="Partner promo code"
                      className="h-9 w-full rounded-xl border border-slate-300 bg-white pr-8 pl-8 font-mono text-xs font-semibold text-slate-900 placeholder:font-sans placeholder:font-normal focus:border-[#0057FF] focus:outline-none"
                    />
                    {promoInput && (
                      <button
                        type="button"
                        onClick={handleClearPromo}
                        aria-label="Clear promo code"
                        className="absolute top-1/2 right-2 -translate-y-1/2 cursor-pointer text-slate-400 hover:text-slate-600"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                  <button
                    type="button"
                    disabled={promoLoading}
                    onClick={handleApplyPromo}
                    className="h-9 cursor-pointer rounded-xl border border-slate-300 bg-[#F9FBFF] px-3.5 text-xs font-bold text-slate-800 hover:border-[#0057FF]/40 hover:text-[#0057FF] disabled:opacity-60"
                  >
                    {promoLoading ? 'Checking…' : 'Apply code'}
                  </button>
                </div>

                {promoResult && (
                  <p
                    className={`mt-2 text-xs font-semibold ${
                      promoResult.valid ? 'text-emerald-700' : 'text-rose-700'
                    }`}
                  >
                    {promoResult.valid
                      ? `Code ${promoResult.code} applied (${promoResult.creatorName}): saves ${formatGbp(promoResult.discountPence ?? 0)} on this retail pack.`
                      : promoResult.reason || 'Promo code is not eligible for this package.'}
                  </p>
                )}
              </div>
            )}
          </div>

          <div className="flex shrink-0 flex-col gap-2 lg:w-72">
            {onCheckout ? (
              <button
                type="button"
                disabled={busyPlanId !== null}
                onClick={() =>
                  onCheckout(
                    selected.id,
                    promoResult?.valid && promoResult.code ? promoResult.code : undefined,
                  )
                }
                className="inline-flex h-13 w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-[#0057FF] px-5 text-sm font-extrabold text-white shadow-md shadow-[#0057FF]/25 transition-all hover:bg-[#0046D5] active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-60"
              >
                {isBusy ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    <span>Opening checkout…</span>
                  </>
                ) : (
                  <>
                    <span>
                      Get {selected.count} {selected.count === 1 ? 'report' : 'reports'} —{' '}
                      {formatGbp(effectiveFinalPricePence)}
                    </span>
                    <ArrowRight className="h-4 w-4" />
                  </>
                )}
              </button>
            ) : (
              <Link
                to={`/pricing?select=${selected.id}`}
                className="inline-flex h-13 w-full items-center justify-center gap-2 rounded-xl bg-[#0057FF] px-5 text-sm font-extrabold text-white shadow-md shadow-[#0057FF]/25 transition-all hover:bg-[#0046D5]"
              >
                <span>
                  Get {selected.count} {selected.count === 1 ? 'report' : 'reports'} —{' '}
                  {formatGbp(selected.totalPricePence)}
                </span>
                <ArrowRight className="h-4 w-4" />
              </Link>
            )}
            <p className="flex items-center justify-center gap-1.5 text-[11px] font-medium text-slate-500">
              <ShieldCheck className="h-3.5 w-3.5 text-[#0057FF]" />
              <span>Secure Stripe checkout · Retail promo codes verified server-side</span>
            </p>
            <p className="text-center text-[10px] leading-snug text-slate-400">
              Instant digital report delivery; failed supplier checks auto-refund credits.{' '}
              <Link to="/terms" className="underline hover:text-slate-600">
                Terms &amp; cancellation
              </Link>
            </p>
          </div>
        </div>
      </div>

      {/* Trade & dealership lead-capture banner (replaces self-serve Trade Pro on consumer site) */}
      <div className="mt-4">
        <TradeLeadBanner id="trade" />
      </div>
    </div>
  );
};
