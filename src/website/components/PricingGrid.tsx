import { useEffect, useState, type FC } from 'react';
import { ArrowRight, Check, Loader2 } from 'lucide-react';
import {
  DEFAULT_REPORT_PACKAGES,
  fetchActiveReportPackages,
  formatGbp,
  formatPerReport,
  type CheckoutPlanId,
  type ReportPackage,
} from '../../lib/pricingCatalog';
import { Link } from '../router';

interface PricingGridProps {
  onSelectPlan?: (planId: CheckoutPlanId) => void;
  busyPlanId?: CheckoutPlanId | null;
  includeFreeTier?: boolean;
}

export const PricingGrid: FC<PricingGridProps> = ({
  onSelectPlan,
  busyPlanId = null,
  includeFreeTier = true,
}) => {
  const [packages, setPackages] = useState<ReportPackage[]>(DEFAULT_REPORT_PACKAGES);

  useEffect(() => {
    let active = true;
    void fetchActiveReportPackages().then((rows) => {
      if (active) setPackages(rows);
    });
    return () => {
      active = false;
    };
  }, []);

  const totalCols = packages.length + (includeFreeTier ? 1 : 0);
  const gridClass =
    totalCols === 2
      ? 'grid gap-6 lg:grid-cols-2'
      : totalCols >= 4
        ? 'grid gap-6 md:grid-cols-2 xl:grid-cols-4'
        : 'grid gap-6 lg:grid-cols-3';

  return (
    <div className={gridClass}>
      {includeFreeTier && (
        <div className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-7 shadow-xs transition-shadow hover:shadow-md">
          <div>
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-display text-xl font-extrabold text-slate-950">Free Check</h3>
              <span className="rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-bold text-slate-600">
                No sign-in
              </span>
            </div>
            <p className="mt-2 text-sm leading-relaxed text-slate-600">
              Confirm the car&apos;s identity, tax, MOT history, and mileage before going further.
            </p>

            <div className="mt-6 flex items-baseline gap-1.5 border-b border-slate-100 pb-6">
              <span className="font-display text-5xl font-extrabold tracking-tight text-slate-950">
                £0
              </span>
              <span className="text-sm font-medium text-slate-500">forever free</span>
            </div>

            <ul className="mt-6 space-y-3 text-sm text-slate-700">
              {[
                'DVLA spec, colour, tax & export marker',
                'Full DVSA MOT history & defect notes',
                'Mileage chart & rollback checks',
                'Automated red-flag & corrosion alerts',
                'Guest checks (15/hr) · more when signed in',
              ].map((feat) => (
                <li key={feat} className="flex items-start gap-2.5">
                  <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-slate-100 text-slate-600">
                    <Check className="h-3 w-3 stroke-[2.75]" />
                  </span>
                  <span>{feat}</span>
                </li>
              ))}
            </ul>
          </div>

          <Link
            to="/check"
            className="mt-8 inline-flex h-12 w-full items-center justify-center gap-2 rounded-xl border-2 border-slate-200 bg-white px-4 text-sm font-bold text-slate-900 transition-colors hover:border-[#0057FF] hover:bg-[#EEF4FF] hover:text-[#0057FF]"
          >
            <span>Start free check</span>
            <ArrowRight className="h-4 w-4" />
          </Link>
        </div>
      )}

      {packages.map((pkg) => {
        const perReport = formatPerReport(pkg);
        const isFeatured = pkg.isFeatured;
        const isBusy = busyPlanId === pkg.id;

        return (
          <div
            key={pkg.id}
            className={`relative flex flex-col justify-between rounded-2xl p-7 transition-shadow ${
              isFeatured
                ? 'border-2 border-[#0057FF] bg-white shadow-[0_16px_40px_rgba(0,87,255,0.14)]'
                : 'border border-slate-200 bg-white shadow-xs hover:shadow-md'
            }`}
          >
            {isFeatured && (
              <span className="absolute -top-3.5 left-6 rounded-full bg-[#0057FF] px-3 py-1 text-[11px] font-extrabold uppercase tracking-wide text-white shadow-xs">
                For regular buyers
              </span>
            )}

            <div>
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-display text-xl font-extrabold text-slate-950">{pkg.name}</h3>
                <span
                  className={`rounded-full px-2.5 py-1 text-[11px] font-bold ${
                    isFeatured
                      ? 'bg-[#EEF4FF] text-[#0057FF]'
                      : 'bg-emerald-50 text-emerald-700'
                  }`}
                >
                  {pkg.billingInterval === 'month'
                    ? 'Monthly'
                    : pkg.billingInterval === 'year'
                      ? 'Annual'
                      : 'One-off'}
                </span>
              </div>

              <p className="mt-2 text-sm leading-relaxed text-slate-600">{pkg.tagline}</p>

              <div className="mt-6 border-b border-slate-100 pb-6">
                <div className="flex items-baseline gap-1.5">
                  <span className="font-display text-5xl font-extrabold tracking-tight text-slate-950">
                    {formatGbp(pkg.pricePence)}
                  </span>
                  <span className="text-sm font-medium text-slate-500">
                    {pkg.billingInterval === 'month'
                      ? '/ month'
                      : pkg.billingInterval === 'year'
                        ? '/ year'
                        : `/ ${pkg.credits} full ${pkg.credits === 1 ? 'report' : 'reports'}`}
                  </span>
                </div>
                {perReport && (
                  <p className="mt-2 inline-block rounded-lg bg-[#EEF4FF] px-2.5 py-1 text-xs font-bold text-[#0057FF]">
                    {perReport}
                  </p>
                )}
              </div>

              <ul className="mt-6 space-y-3 text-sm text-slate-700">
                {pkg.features.map((feat) => (
                  <li key={feat} className="flex items-start gap-2.5">
                    <span
                      className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full ${
                        isFeatured
                          ? 'bg-[#EEF4FF] text-[#0057FF]'
                          : 'bg-emerald-50 text-emerald-600'
                      }`}
                    >
                      <Check className="h-3 w-3 stroke-[2.75]" />
                    </span>
                    <span>{feat}</span>
                  </li>
                ))}
              </ul>
            </div>

            {onSelectPlan ? (
              <button
                type="button"
                disabled={busyPlanId !== null}
                onClick={() => onSelectPlan(pkg.id)}
                className={`mt-8 inline-flex h-12 w-full cursor-pointer items-center justify-center gap-2 rounded-xl px-4 text-sm font-bold text-white transition-all active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-60 ${
                  isFeatured
                    ? 'bg-[#0057FF] shadow-md shadow-[#0057FF]/25 hover:bg-[#0046D5]'
                    : 'bg-slate-900 hover:bg-[#0057FF]'
                }`}
              >
                {isBusy ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    <span>Opening checkout…</span>
                  </>
                ) : (
                  <>
                    <span>Choose {pkg.name}</span>
                    <ArrowRight className="h-4 w-4" />
                  </>
                )}
              </button>
            ) : (
              <Link
                to={`/pricing?select=${pkg.id}`}
                className={`mt-8 inline-flex h-12 w-full items-center justify-center gap-2 rounded-xl px-4 text-sm font-bold text-white transition-all ${
                  isFeatured
                    ? 'bg-[#0057FF] shadow-md shadow-[#0057FF]/25 hover:bg-[#0046D5]'
                    : 'bg-slate-900 hover:bg-[#0057FF]'
                }`}
              >
                <span>Choose {pkg.name}</span>
                <ArrowRight className="h-4 w-4" />
              </Link>
            )}
          </div>
        );
      })}
    </div>
  );
};
