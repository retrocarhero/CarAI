import { useEffect, useState, type FC } from 'react';
import {
  ArrowRight,
  Building2,
  Check,
  Clock,
  FileSpreadsheet,
  Lock,
  ShieldCheck,
  Sparkles,
  Users,
} from 'lucide-react';
import {
  fetchPublicTradePackages,
  formatPence,
  PROVISIONAL_TRADE_PACKAGES,
  type TradePackage,
} from '../../lib/tradeCatalog';
import type { AffiliateAttribution } from '../../lib/affiliate';
import { SiteLayout } from '../components/SiteLayout';
import { TradeLeadBanner } from '../components/TradeLeadBanner';
import { Link, usePageMeta } from '../router';

export const TradeLandingPage: FC<{ affiliate?: AffiliateAttribution | null }> = ({
  affiliate = null,
}) => {
  const [packages, setPackages] = useState<TradePackage[]>(PROVISIONAL_TRADE_PACKAGES);

  usePageMeta({
    title: 'Car AI for Dealers — B2B UK Motor Trade Vehicle Intelligence',
    description:
      'Verified motor trade vehicle history checks, AI buying intelligence, team credit accounts, and volume pricing for UK dealerships, sourcers, and sole traders.',
    canonicalPath: '/trade',
  });

  useEffect(() => {
    let active = true;
    void fetchPublicTradePackages().then((rows) => {
      if (active) setPackages(rows);
    });
    return () => {
      active = false;
    };
  }, []);

  const payg = packages.filter((p) => p.package_type === 'payg_bundle');
  const subs = packages.filter((p) => p.package_type === 'subscription');
  const anyProvisional = packages.some((p) => p.status === 'provisional' || !p.is_purchasable);

  return (
    <SiteLayout affiliateNotice={affiliate}>
      {/* Hero */}
      <section className="relative overflow-hidden bg-gradient-to-br from-[#0B162C] via-[#0F2142] to-[#003EC2] py-16 text-white sm:py-24">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -right-24 -top-24 h-96 w-96 rounded-full bg-[#0057FF]/25 blur-3xl"
        />
        <div className="relative mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
          <div className="max-w-3xl">
            <span className="inline-flex items-center gap-2 rounded-full border border-white/20 bg-white/10 px-3.5 py-1.5 text-xs font-extrabold uppercase tracking-wider text-white">
              <Building2 className="h-3.5 w-3.5 text-[#FFD426]" />
              <span>Car AI for Motor Trade</span>
            </span>
            <h1 className="mt-5 font-display text-4xl font-extrabold leading-[1.07] tracking-tight sm:text-5xl lg:text-[56px]">
              Faster sourcing.{' '}
              <span className="text-[#FFD426]">Sharper underwriting.</span>
            </h1>
            <p className="mt-5 max-w-2xl text-base leading-relaxed text-blue-100 sm:text-lg">
              Combine verified UK provenance, salvage auction history, and valuation benchmarks with
              model-specific AI inspection analysis — built for independent dealers, vehicle
              sourcers, and sole traders under one auditable credit ledger.
            </p>
            <div className="mt-8 flex flex-wrap items-center gap-3.5">
              <Link
                to="/trade/register"
                className="inline-flex h-13 items-center gap-2 rounded-xl bg-[#FFD426] px-6 text-sm font-extrabold text-slate-950 shadow-lg transition-colors hover:bg-[#ffdc4d]"
              >
                <span>Apply for a trade account</span>
                <ArrowRight className="h-4 w-4" />
              </Link>
              <Link
                to="/trade/dashboard"
                className="inline-flex h-13 items-center gap-2 rounded-xl border border-white/25 bg-white/10 px-6 text-sm font-bold text-white hover:bg-white/20"
              >
                <span>Existing dealer sign in</span>
              </Link>
            </div>
            <p className="mt-4 text-xs text-blue-200">
              Trade pricing is publicly viewable below. Purchasing requires manual account
              verification and approval. Limited companies, LLPs, partnerships, and genuine sole
              traders welcome.
            </p>
          </div>
        </div>
      </section>

      {/* Dealer Capabilities */}
      <section className="bg-white py-20">
        <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
          <div className="max-w-2xl">
            <span className="inline-flex rounded-full bg-[#EEF4FF] px-3.5 py-1 text-xs font-extrabold uppercase tracking-wider text-[#0057FF]">
              Why dealers switch
            </span>
            <h2 className="mt-3 font-display text-3xl font-extrabold text-slate-950 sm:text-4xl">
              Beyond basic history checks.
            </h2>
          </div>

          <div className="mt-10 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
            {[
              {
                icon: Sparkles,
                title: 'AI buying intelligence',
                body: 'Model-specific known faults, cold-start checks, and MOT advisory pattern analysis alongside verified supplier records.',
              },
              {
                icon: ShieldCheck,
                title: 'Audit-grade credit ledger',
                body: 'Immutable transaction ledger with automatic credit reservation and instant refund if a report fails to generate.',
              },
              {
                icon: Users,
                title: 'Team & role permissions',
                body: 'Add buyers, managers, and viewers under one dealership account with shared credits and invoice controls.',
              },
              {
                icon: FileSpreadsheet,
                title: 'Shared app & web sync',
                body: 'Same Car AI credentials across desktop and the companion Android scanner for auction halls and forecourts.',
              },
            ].map((feat) => (
              <div
                key={feat.title}
                className="rounded-3xl border border-slate-200 bg-[#F2F6FF]/50 p-6"
              >
                <span className="inline-flex h-11 w-11 items-center justify-center rounded-2xl bg-[#0057FF] text-white">
                  <feat.icon className="h-5 w-5" />
                </span>
                <h3 className="mt-4 font-display text-lg font-extrabold text-slate-950">
                  {feat.title}
                </h3>
                <p className="mt-1.5 text-sm leading-relaxed text-slate-600">{feat.body}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Trade Pricing (Publicly Viewable, Approval Required to Purchase) */}
      <section id="trade-pricing" className="bg-[#F2F6FF] py-20">
        <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
          <div className="flex flex-col items-start justify-between gap-4 md:flex-row md:items-end">
            <div className="max-w-2xl">
              <span className="inline-flex rounded-full bg-white px-3.5 py-1 text-xs font-extrabold uppercase tracking-wider text-[#0057FF] ring-1 ring-[#0057FF]/15">
                Trade pricing (ex VAT)
              </span>
              <h2 className="mt-3 font-display text-3xl font-extrabold text-slate-950 sm:text-4xl">
                Pay-as-you-go bundles or monthly plans.
              </h2>
              <p className="mt-2 text-sm text-slate-600">
                All prices shown exclude UK VAT where applicable. Trade purchases are unlocked only
                after your dealership application is reviewed and approved.
              </p>
            </div>
            {anyProvisional && (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-300 bg-amber-50 px-3.5 py-1.5 text-xs font-extrabold text-amber-900">
                <Clock className="h-3.5 w-3.5 text-amber-600" />
                Provisional pricing · Pending founder approval
              </span>
            )}
          </div>

          {/* PAYG Bundles */}
          <div className="mt-12">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-xl font-extrabold text-slate-950">
                Pay-as-you-go report bundles
              </h3>
              <span className="text-xs font-semibold text-slate-500">
                Proposed credit expiry: 6 months (180 days)
              </span>
            </div>
            <div className="mt-5 grid gap-5 md:grid-cols-3">
              {payg.map((pkg) => {
                const perReport = Math.round(pkg.price_ex_vat_pence / Math.max(1, pkg.credits));
                return (
                  <div
                    key={pkg.id}
                    className="flex flex-col justify-between rounded-3xl border border-slate-200 bg-white p-6 shadow-2xs"
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <h4 className="font-display text-lg font-extrabold text-slate-950">
                          {pkg.name}
                        </h4>
                        <span className="rounded-full bg-[#EEF4FF] px-2.5 py-0.5 text-[11px] font-bold text-[#0057FF]">
                          {pkg.credits} reports
                        </span>
                      </div>
                      <div className="mt-4 flex items-baseline gap-1.5">
                        <span className="font-display text-4xl font-extrabold text-slate-950">
                          {formatPence(pkg.price_ex_vat_pence)}
                        </span>
                        <span className="text-xs font-semibold text-slate-500">ex VAT</span>
                      </div>
                      <p className="mt-1 text-xs font-bold text-[#0057FF]">
                        {formatPence(perReport)} per report ex VAT
                      </p>
                      <p className="mt-3 text-xs leading-relaxed text-slate-600">
                        {pkg.description}
                      </p>
                      <ul className="mt-4 space-y-2 border-t border-slate-100 pt-4 text-xs text-slate-700">
                        <li className="flex items-center gap-2">
                          <Check className="h-3.5 w-3.5 text-[#0057FF]" />
                          Comprehensive Car AI report tier
                        </li>
                        <li className="flex items-center gap-2">
                          <Check className="h-3.5 w-3.5 text-[#0057FF]" />
                          Credits valid {pkg.credit_expiry_days} days
                        </li>
                        <li className="flex items-center gap-2">
                          <Check className="h-3.5 w-3.5 text-[#0057FF]" />
                          Automatic refund on failed report
                        </li>
                      </ul>
                    </div>

                    <Link
                      to="/trade/register"
                      className="mt-6 inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl border-2 border-slate-200 bg-white px-4 text-xs font-extrabold text-slate-900 transition-colors hover:border-[#0057FF] hover:bg-[#EEF4FF] hover:text-[#0057FF]"
                    >
                      <Lock className="h-3.5 w-3.5" />
                      <span>Apply to unlock purchase</span>
                    </Link>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Monthly Subscriptions */}
          <div className="mt-12">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-xl font-extrabold text-slate-950">
                Monthly report subscriptions
              </h3>
              <span className="text-xs font-semibold text-slate-500">
                Proposed credit expiry: 30 days per cycle
              </span>
            </div>
            <div className="mt-5 grid gap-5 md:grid-cols-2">
              {subs.map((pkg) => {
                const perReport = Math.round(pkg.price_ex_vat_pence / Math.max(1, pkg.credits));
                return (
                  <div
                    key={pkg.id}
                    className="flex flex-col justify-between rounded-3xl border-2 border-[#0057FF]/30 bg-white p-6 shadow-xs sm:flex-row sm:items-center"
                  >
                    <div>
                      <span className="rounded-full bg-[#0B162C] px-2.5 py-0.5 text-[11px] font-bold text-[#FFD426]">
                        Monthly · {pkg.credits} reports
                      </span>
                      <h4 className="mt-2 font-display text-xl font-extrabold text-slate-950">
                        {pkg.name}
                      </h4>
                      <div className="mt-2 flex items-baseline gap-1.5">
                        <span className="font-display text-3xl font-extrabold text-slate-950">
                          {formatPence(pkg.price_ex_vat_pence)}
                        </span>
                        <span className="text-xs font-semibold text-slate-500">/ month ex VAT</span>
                      </div>
                      <p className="mt-1 text-xs font-bold text-[#0057FF]">
                        {formatPence(perReport)} per report · Credits valid {pkg.credit_expiry_days}{' '}
                        days
                      </p>
                    </div>
                    <Link
                      to="/trade/register"
                      className="mt-4 inline-flex h-11 shrink-0 items-center justify-center gap-2 rounded-xl bg-[#0057FF] px-5 text-xs font-extrabold text-white hover:bg-[#0046D5] sm:mt-0"
                    >
                      <Lock className="h-3.5 w-3.5" />
                      <span>Apply for access</span>
                    </Link>
                  </div>
                );
              })}
            </div>
          </div>

          <p className="mt-6 text-xs leading-relaxed text-slate-500">
            <strong>Important:</strong> Provisional trade prices are displayed for transparency and
            are not yet activated for live payments until approved by the founder. Credit expiry
            policies (6 months for PAYG bundles; 30 days for monthly subscription allocations) are
            configurable and clearly confirmed prior to checkout.
          </p>

          {/* Enterprise enquiry */}
          <div className="mt-8">
            <TradeLeadBanner id="enterprise" />
          </div>
        </div>
      </section>

      {/* Verification Pathway Summary */}
      <section className="bg-white py-16">
        <div className="mx-auto max-w-5xl px-4 sm:px-6 lg:px-8">
          <div className="rounded-3xl border border-slate-200 bg-[#F2F6FF]/60 p-8 sm:p-10">
            <h2 className="font-display text-2xl font-extrabold text-slate-950">
              How dealer verification works
            </h2>
            <p className="mt-2 max-w-2xl text-sm text-slate-600">
              Every application is reviewed manually by our team to keep trade pricing exclusive to
              genuine motor trade buyers. We never auto-approve solely on a company number.
            </p>
            <div className="mt-6 grid gap-5 sm:grid-cols-3">
              {[
                {
                  step: '01',
                  title: 'Submit business details',
                  text: 'Limited companies can preview their Companies House record. Genuine sole traders do not need a company or VAT number — just share public stock listings or a website.',
                },
                {
                  step: '02',
                  title: 'Verify email & authority',
                  text: 'Confirm ownership of your submitted business email and confirm you are authorised to act on behalf of the dealership.',
                },
                {
                  step: '03',
                  title: 'Manual approval & access',
                  text: 'Our team checks Companies House, duplicate records, and public listings. Every decision is recorded in an immutable audit log.',
                },
              ].map((s) => (
                <div key={s.step} className="rounded-2xl bg-white p-5 border border-slate-200">
                  <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-[#0B162C] font-mono text-xs font-extrabold text-[#FFD426]">
                    {s.step}
                  </span>
                  <h3 className="mt-3 font-display text-base font-extrabold text-slate-950">
                    {s.title}
                  </h3>
                  <p className="mt-1.5 text-xs leading-relaxed text-slate-600">{s.text}</p>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>
    </SiteLayout>
  );
};
