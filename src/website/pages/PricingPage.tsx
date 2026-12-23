import { useCallback, useEffect, useState, type FC } from 'react';
import { AlertCircle, Check, Minus } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { startPlanUpgrade } from '../../lib/billing';
import type { CheckoutPlanId } from '../../lib/pricingCatalog';
import type { AffiliateAttribution } from '../../lib/affiliate';
import { SiteLayout } from '../components/SiteLayout';
import { MultiCarBundleSection } from '../components/MultiCarBundleSection';
import { AuthModal } from '../components/AuthModal';
import { usePageMeta, useRouter } from '../router';

const COMPARISON_ROWS: Array<{
  feature: string;
  source: string;
  free: string | boolean;
  full: string | boolean;
}> = [
  { feature: 'DVLA identity, tax, spec & export marker', source: 'DVLA', free: true, full: true },
  { feature: 'Full DVSA MOT history & recorded mileage', source: 'DVSA', free: true, full: true },
  { feature: 'Automated mileage rollback & defect flags', source: 'Automated rules', free: true, full: true },
  { feature: 'Top 3 vehicle-specific inspection priorities', source: 'AI guidance', free: 'Signed in', full: true },
  { feature: 'Outstanding finance, stolen & MIAFTR write-off history', source: 'Experian AutoCheck', free: false, full: true },
  { feature: 'Independent mileage verification (NMR)', source: 'Experian Mileage Check', free: false, full: true },
  { feature: 'UK salvage auction records & photos', source: 'SalvageGuide', free: false, full: true },
  { feature: 'Taxi & private hire licensing history', source: 'CarGuide', free: false, full: true },
  { feature: 'Combined manufacturer safety recalls', source: 'DVSA + SMMT', free: false, full: true },
  { feature: 'Manufacturer digital service history (where available)', source: 'OEM Service Portals', free: false, full: true },
  { feature: 'Historical UK adverts, prices & photos + web OCR', source: 'Cazana + Public Web AI', free: false, full: true },
  { feature: 'Current & 3-year future depreciation valuations + demand', source: 'Brego', free: false, full: true },
  { feature: 'Comparable vehicles currently advertised in the UK', source: 'MarketCheck UK', free: false, full: true },
  { feature: '70+ technical specs, standard equipment & service schedule', source: 'Solifi', free: false, full: true },
  { feature: '3-year SMR maintenance budget, fuel cost, VED & lifespan', source: 'Solifi · AutoPredict · VED', free: false, full: true },
  { feature: 'Full AI buying guide, seller questions & £ repair ranges', source: 'Car AI Intelligence', free: false, full: true },
  { feature: 'Downloadable multi-page PDF report', source: 'Export', free: false, full: true },
  { feature: 'Bulk checks, Forecourt Radar & dealer billing', source: 'Trade platform', free: false, full: 'Trade enquiry' },
];

export const PricingPage: FC<{ affiliate?: AffiliateAttribution | null }> = ({
  affiliate = null,
}) => {
  const { user } = useAuth();
  const { location } = useRouter();
  const [busyPlan, setBusyPlan] = useState<CheckoutPlanId | null>(null);
  const [pendingCheckout, setPendingCheckout] = useState<{
    planId: CheckoutPlanId;
    promoCode?: string;
  } | null>(null);
  const [authOpen, setAuthOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);

  usePageMeta({
    title: 'Pricing & Multi-Car Bundles — Car AI',
    description:
      'Transparent UK vehicle check pricing. Start free with DVLA & MOT history, or buy 1 car (£19.99), 2 cars (£16.99 each), or 3 cars (£14.99 each). Trade enquiries welcome.',
    canonicalPath: '/pricing',
  });

  const launchCheckout = useCallback(async (planId: CheckoutPlanId, promoCode?: string) => {
    setBusyPlan(planId);
    setError(null);
    try {
      await startPlanUpgrade(planId, { returnPath: '/account', promoCode });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to start Stripe Checkout right now.');
    } finally {
      setBusyPlan(null);
    }
  }, []);

  const handleSelectPlan = useCallback(
    (planId: CheckoutPlanId, promoCode?: string) => {
      setError(null);
      if (!user) {
        setPendingCheckout({ planId, promoCode });
        setAuthOpen(true);
        return;
      }
      void launchCheckout(planId, promoCode);
    },
    [user, launchCheckout],
  );

  // Resume checkout immediately once a guest completes sign-in / sign-up inside AuthModal
  useEffect(() => {
    if (user && pendingCheckout) {
      const next = pendingCheckout;
      setPendingCheckout(null);
      setAuthOpen(false);
      void launchCheckout(next.planId, next.promoCode);
    }
  }, [user, pendingCheckout, launchCheckout]);

  const params = new URLSearchParams(location.search);
  const wasCancelled = params.get('checkout') === 'cancelled';
  const selectParam = params.get('select');
  const initialBundle =
    selectParam === 'single_check' || selectParam === 'bundle_2' || selectParam === 'bundle_3'
      ? selectParam
      : 'bundle_3';

  const renderCell = (val: string | boolean) => {
    if (val === true) return <Check className="mx-auto h-4 w-4 text-emerald-700" aria-label="Included" />;
    if (val === false) return <Minus className="mx-auto h-4 w-4 text-slate-300" aria-label="Not included" />;
    return <span className="text-xs font-medium text-slate-600">{val}</span>;
  };

  return (
    <SiteLayout affiliateNotice={affiliate}>
      <section className="bg-gradient-to-b from-[#F0F6FF] via-[#F4F7FC] to-[#F4F7FC] py-16 sm:py-20">
        <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
          <div className="mx-auto max-w-2xl text-center">
            <p className="text-xs font-extrabold uppercase tracking-widest text-[#0057FF]">
              Simple pricing
            </p>
            <h1 className="mt-2 font-display text-4xl font-extrabold text-slate-950 sm:text-5xl">
              Clear packages for web and Android.
            </h1>
            <p className="mt-4 text-base leading-relaxed text-slate-600">
              Start with a free check on any UK registration. Unlock full reports only when a car is
              worth pursuing. Promo and partner discount codes work right inside Stripe Checkout.
            </p>
          </div>

          {wasCancelled && (
            <div className="mt-6 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-950">
              Checkout was cancelled. No payment was taken.
            </div>
          )}

          {error && (
            <div className="mt-6 flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-900">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <div className="mt-10">
            <MultiCarBundleSection
              initialSelected={initialBundle}
              onCheckout={handleSelectPlan}
              busyPlanId={busyPlan}
              showHeader={false}
            />
          </div>

          <p className="mt-6 text-xs leading-relaxed text-slate-500">
            All web payments are processed securely by Stripe and verified server-side before
            credits or subscriptions activate. Buyer Pass credits are consumed only after upstream
            paid checks succeed, and repeat views of an already-unlocked registration do not cost
            an extra credit.
          </p>
        </div>
      </section>

      <section className="bg-white py-16 sm:py-20">
        <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
          <h2 className="font-display text-2xl font-extrabold text-[#071120]">
            Detailed feature comparison
          </h2>
          <p className="mt-2 text-sm text-slate-600">
            Every row shows its underlying source so you can distinguish verified supplier records
            from AI-generated guidance and planned roadmap items.
          </p>

          <div className="mt-8 overflow-x-auto rounded-xl border border-[#DCE3EE] bg-white">
            <table className="w-full min-w-[680px] border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-[#DCE3EE] bg-[#F7F9FC] text-xs font-semibold uppercase tracking-wider text-slate-600">
                  <th className="px-5 py-3.5">Capability</th>
                  <th className="px-4 py-3.5">Source</th>
                  <th className="px-4 py-3.5 text-center">Free Check (£0)</th>
                  <th className="px-4 py-3.5 text-center">Full Report (1 / 2 / 3 pack)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {COMPARISON_ROWS.map((row) => (
                  <tr key={row.feature} className="hover:bg-slate-50/70">
                    <td className="px-5 py-3.5 font-medium text-[#071120]">{row.feature}</td>
                    <td className="px-4 py-3.5 text-xs text-slate-500">{row.source}</td>
                    <td className="px-4 py-3.5 text-center">{renderCell(row.free)}</td>
                    <td className="px-4 py-3.5 text-center">{renderCell(row.full)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      <AuthModal
        open={authOpen}
        onClose={() => {
          setAuthOpen(false);
          setPendingCheckout(null);
        }}
        contextMessage="Sign in or create a free Car AI account so your purchased credits and reports are linked permanently to your account."
      />
    </SiteLayout>
  );
};
