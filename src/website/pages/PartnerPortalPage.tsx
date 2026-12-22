import { useCallback, useEffect, useState, type FC } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Copy,
  FileCheck2,
  Gift,
  Info,
  Link2,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Tag,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { AuthScreen } from '../../components/AuthScreen';
import { formatGbp } from '../../lib/pricingCatalog';
import {
  acceptCreatorAgreement,
  fetchCreatorPortalDashboard,
  formatCommissionRule,
  formatDiscountRule,
  formatPackageLabel,
  redeemCreatorDemoCredit,
  type PartnerAgreementRecord,
  type PartnerPortalDashboardResponse,
  type RetailPartnerPackageId,
} from '../../lib/partnerProgrammeApi';
import type { AffiliateAttribution } from '../../lib/affiliate';
import { SiteLayout } from '../components/SiteLayout';
import { Link, usePageMeta } from '../router';

const RETAIL_PACKAGES: RetailPartnerPackageId[] = ['single_check', 'bundle_2', 'bundle_3'];

function renderPackageAgreementRows(agreement: PartnerAgreementRecord) {
  return RETAIL_PACKAGES.map((pkgId) => {
    const override = agreement.package_rules?.[pkgId];
    const eligible = override?.eligible !== false;
    const commType = override?.commissionType ?? agreement.default_commission_type;
    const commVal = override?.commissionValue ?? agreement.default_commission_value;
    const discType = override?.discountType ?? agreement.default_discount_type;
    const discVal = override?.discountValue ?? agreement.default_discount_value;
    return {
      pkgId,
      label: formatPackageLabel(pkgId),
      eligible,
      commissionText: eligible ? formatCommissionRule(commType, commVal) : 'Not eligible',
      discountText: eligible ? formatDiscountRule(discType, discVal) : '—',
    };
  });
}

export const PartnerPortalPage: FC<{ affiliate?: AffiliateAttribution | null }> = ({
  affiliate = null,
}) => {
  const { user, loading: authLoading } = useAuth();
  const [data, setData] = useState<PartnerPortalDashboardResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [actionMessage, setActionMessage] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  usePageMeta({
    title: 'Creator Partner Portal — Car AI',
    description:
      'Access your Car AI referral links, promotional codes, campaign conversions, commission ledger, settlement statements, and approved demonstration credits.',
    canonicalPath: '/partners/portal',
    noIndex: true,
  });

  const loadDashboard = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetchCreatorPortalDashboard();
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load your partner dashboard.');
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    void loadDashboard();
  }, [loadDashboard]);

  const handleCopy = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 2000);
    } catch {
      // Fallback ignored
    }
  };

  const handleAcceptAgreement = async (agreementId: string) => {
    setBusyAction('accept');
    setError(null);
    setActionMessage(null);
    try {
      await acceptCreatorAgreement(agreementId);
      setActionMessage('Commercial agreement accepted and activated for your account.');
      await loadDashboard();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to accept agreement.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleRedeemDemo = async () => {
    setBusyAction('demo');
    setError(null);
    setActionMessage(null);
    try {
      const res = await redeemCreatorDemoCredit();
      setActionMessage(
        `1 complimentary demonstration report credit has been added to your Car AI account (${res.remainingDemoCredits} partner demo credits remaining).`,
      );
      await loadDashboard();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not redeem demonstration credit.');
    } finally {
      setBusyAction(null);
    }
  };

  if (authLoading) {
    return (
      <SiteLayout affiliateNotice={affiliate}>
        <div className="flex min-h-[50vh] items-center justify-center gap-2 text-sm text-slate-600">
          <Loader2 className="h-4 w-4 animate-spin text-[#0057FF]" />
          <span>Checking account session…</span>
        </div>
      </SiteLayout>
    );
  }

  if (!user) {
    return (
      <SiteLayout affiliateNotice={affiliate}>
        <section className="bg-[#F4F7FC] py-14">
          <div className="mx-auto max-w-md px-4">
            <div className="mb-6 text-center">
              <h1 className="font-display text-2xl font-extrabold text-slate-950">
                Car AI Partner Portal
              </h1>
              <p className="mt-1.5 text-sm text-slate-600">
                Sign in with the email address approved for your Car AI creator partnership.
              </p>
            </div>
            <div className="overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-xs">
              <AuthScreen />
            </div>
            <p className="mt-4 text-center text-xs text-slate-500">
              Not a partner yet?{' '}
              <Link to="/partners" className="font-bold text-[#0057FF] hover:underline">
                Apply to the Partner Programme
              </Link>
            </p>
          </div>
        </section>
      </SiteLayout>
    );
  }

  return (
    <SiteLayout affiliateNotice={affiliate}>
      <section className="bg-[#F4F7FC] py-10 sm:py-12">
        <div className="mx-auto max-w-6xl space-y-6 px-4 sm:px-6 lg:px-8">
          {/* Top header */}
          <div className="flex flex-col justify-between gap-4 rounded-3xl border border-slate-200 bg-white p-6 shadow-xs sm:flex-row sm:items-center">
            <div>
              <p className="text-xs font-extrabold uppercase tracking-wider text-[#0057FF]">
                Creator Partner Portal · Retail Programme
              </p>
              <h1 className="mt-1 font-display text-2xl font-extrabold text-slate-950 sm:text-3xl">
                {data?.creator ? `Welcome, ${data.creator.displayName}` : 'Partner Portal'}
              </h1>
              <p className="mt-1 text-xs text-slate-500">
                Signed in as {user.email}
                {data?.creator ? ` · ${data.creator.primaryPlatform} · Status: ${data.creator.status.replace('_', ' ')}` : ''}
              </p>
            </div>
            <button
              type="button"
              onClick={() => void loadDashboard()}
              disabled={loading}
              className="inline-flex h-10 shrink-0 cursor-pointer items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-xs font-bold text-slate-700 hover:border-[#0057FF]/40 hover:text-[#0057FF]"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>
          </div>

          {error && (
            <div className="flex items-start gap-2 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-900">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {actionMessage && (
            <div className="flex items-start gap-2 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-950">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700" />
              <span>{actionMessage}</span>
            </div>
          )}

          {loading && !data ? (
            <div className="flex min-h-[240px] items-center justify-center rounded-3xl border border-slate-200 bg-white">
              <Loader2 className="h-5 w-5 animate-spin text-[#0057FF]" />
            </div>
          ) : data && !data.hasCreatorAccount ? (
            <div className="rounded-3xl border border-slate-200 bg-white p-8 text-center shadow-xs">
              <Info className="mx-auto h-8 w-8 text-[#0057FF]" />
              <h2 className="mt-3 font-display text-xl font-extrabold text-slate-950">
                {data.applicationStatus
                  ? `Application status: ${data.applicationStatus.replace('_', ' ')}`
                  : 'No active partner account linked'}
              </h2>
              <p className="mx-auto mt-2 max-w-lg text-sm text-slate-600">
                {data.applicationStatus
                  ? 'Thank you for applying to the Car AI Partner Programme. Once your application is approved by our team, your commercial agreement and codes will appear here.'
                  : 'We could not find an approved Car AI Partner Programme profile for this email address. Apply online and our team will review your channel.'}
              </p>
              <div className="mt-6 flex justify-center gap-3">
                <Link
                  to="/partners"
                  className="inline-flex h-11 items-center rounded-xl bg-[#0057FF] px-5 text-sm font-bold text-white hover:bg-[#0046D5]"
                >
                  Apply to become a partner
                </Link>
              </div>
            </div>
          ) : data?.creator && data.metrics ? (
            <>
              {/* Pending Commercial Agreement Acceptance Gate */}
              {data.pendingAgreement && (
                <div className="rounded-3xl border-2 border-amber-400 bg-amber-50 p-6 shadow-xs">
                  <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
                    <div className="space-y-2">
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-200/80 px-3 py-1 text-xs font-extrabold text-amber-950">
                        <FileCheck2 className="h-3.5 w-3.5" />
                        Action required · Commercial Agreement v{data.pendingAgreement.version}
                      </span>
                      <h2 className="font-display text-xl font-extrabold text-slate-950">
                        {data.pendingAgreement.title}
                      </h2>
                      <p className="text-sm text-slate-700">
                        Please review and accept your tailored retail partner terms before these
                        rates and codes become active.
                        {data.pendingAgreement.summary_notes
                          ? ` ${data.pendingAgreement.summary_notes}`
                          : ''}
                      </p>
                      <div className="mt-3 overflow-x-auto rounded-xl border border-amber-200 bg-white">
                        <table className="w-full min-w-[480px] text-left text-xs">
                          <thead className="bg-amber-100/60 font-bold text-slate-700">
                            <tr>
                              <th className="px-3 py-2">Retail Package</th>
                              <th className="px-3 py-2">Audience Discount</th>
                              <th className="px-3 py-2">Your Commission</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-amber-100">
                            {renderPackageAgreementRows(data.pendingAgreement).map((r) => (
                              <tr key={r.pkgId}>
                                <td className="px-3 py-2 font-semibold text-slate-900">{r.label}</td>
                                <td className="px-3 py-2 text-slate-700">{r.discountText}</td>
                                <td className="px-3 py-2 font-bold text-[#0057FF]">
                                  {r.commissionText}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                      <p className="text-xs text-slate-600">
                        Attribution window: {data.pendingAgreement.attribution_window_days} days ·
                        Holding period: {data.pendingAgreement.holding_period_days} days · Minimum
                        payout: {formatGbp(data.pendingAgreement.minimum_payout_pence)} · Retail
                        consumer purchases only (trade accounts excluded).
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={busyAction === 'accept'}
                      onClick={() => void handleAcceptAgreement(data.pendingAgreement!.id)}
                      className="inline-flex h-12 shrink-0 cursor-pointer items-center justify-center gap-2 rounded-xl bg-slate-950 px-6 text-sm font-extrabold text-white hover:bg-slate-800 disabled:opacity-60"
                    >
                      {busyAction === 'accept' ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                      )}
                      <span>Accept &amp; activate terms</span>
                    </button>
                  </div>
                </div>
              )}

              {/* KPI Grid */}
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                {[
                  {
                    label: 'Commission earned',
                    value: formatGbp(data.metrics.totalEarnedPence),
                    sub: `${data.metrics.completedPurchases} qualifying retail sales`,
                  },
                  {
                    label: 'Pending (holding period)',
                    value: formatGbp(data.metrics.pendingPence),
                    sub: `${data.metrics.holdingPeriodDays}-day refund holding window`,
                  },
                  {
                    label: 'Available for payout',
                    value: formatGbp(data.metrics.availablePence),
                    sub: `Min payout ${formatGbp(data.metrics.minimumPayoutPence)}`,
                  },
                  {
                    label: 'Previously paid',
                    value: formatGbp(data.metrics.paidPence),
                    sub: `${data.payouts?.length ?? 0} settlement statements`,
                  },
                ].map((kpi) => (
                  <div
                    key={kpi.label}
                    className="rounded-3xl border border-slate-200 bg-white p-5 shadow-xs"
                  >
                    <p className="text-xs font-bold uppercase tracking-wide text-slate-500">
                      {kpi.label}
                    </p>
                    <p className="mt-2 font-display text-3xl font-extrabold text-slate-950">
                      {kpi.value}
                    </p>
                    <p className="mt-1 text-xs text-slate-500">{kpi.sub}</p>
                  </div>
                ))}
              </div>

              {/* Funnel KPIs */}
              <div className="grid gap-4 sm:grid-cols-4">
                {[
                  { label: 'Referral visitors', value: data.metrics.visits.toLocaleString() },
                  { label: 'Free vehicle checks', value: data.metrics.freeChecks.toLocaleString() },
                  { label: 'Registrations', value: data.metrics.registrations.toLocaleString() },
                  { label: 'Visit → Purchase CVR', value: `${data.metrics.conversionRatePct}%` },
                ].map((f) => (
                  <div
                    key={f.label}
                    className="rounded-2xl border border-slate-200 bg-white px-5 py-4"
                  >
                    <p className="text-xs font-semibold text-slate-500">{f.label}</p>
                    <p className="mt-1 font-display text-2xl font-extrabold text-[#0057FF]">
                      {f.value}
                    </p>
                  </div>
                ))}
              </div>

              {/* Approved Referral Links & Promo Codes */}
              <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="font-display text-xl font-extrabold text-slate-950">
                      Your campaigns, referral links &amp; promo codes
                    </h2>
                    <p className="mt-0.5 text-xs text-slate-500">
                      Share your unique link or code. Attribution persists across sign-up and Stripe
                      checkout for {data.metrics.attributionWindowDays} days.
                    </p>
                  </div>
                </div>

                {!data.campaigns || data.campaigns.length === 0 ? (
                  <p className="mt-5 rounded-2xl border border-dashed border-slate-200 bg-[#F9FBFF] p-5 text-sm text-slate-600">
                    No active campaigns assigned yet. Once our team publishes a campaign for your
                    account, your unique links and codes will appear here.
                  </p>
                ) : (
                  <div className="mt-5 space-y-4">
                    {data.campaigns.map((camp) => {
                      const refUrl =
                        camp.referralUrl || `https://carintelligence.co.uk/r/${camp.referral_code}`;
                      return (
                        <div
                          key={camp.id}
                          className="rounded-2xl border border-slate-200 bg-[#F9FBFF] p-5"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div>
                              <h3 className="font-display text-base font-extrabold text-slate-950">
                                {camp.name}
                              </h3>
                              <p className="text-xs text-slate-500">
                                Discount: {formatDiscountRule(camp.discount_type, camp.discount_value)}
                                {camp.expires_at
                                  ? ` · Expires ${camp.expires_at.slice(0, 10)}`
                                  : ''}
                                {camp.first_purchase_only ? ' · First retail purchase only' : ''}
                              </p>
                            </div>
                            <span
                              className={`rounded-full px-3 py-1 text-[11px] font-extrabold uppercase ${
                                camp.status === 'active'
                                  ? 'bg-emerald-100 text-emerald-800'
                                  : 'bg-slate-200 text-slate-700'
                              }`}
                            >
                              {camp.status}
                            </span>
                          </div>

                          <div className="mt-4 grid gap-3 sm:grid-cols-2">
                            <div className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5">
                              <div className="min-w-0">
                                <p className="flex items-center gap-1 text-[11px] font-bold uppercase text-slate-400">
                                  <Link2 className="h-3 w-3" /> Referral link
                                </p>
                                <p className="truncate font-mono text-xs font-semibold text-slate-900">
                                  {refUrl}
                                </p>
                              </div>
                              <button
                                type="button"
                                onClick={() => void handleCopy(`url-${camp.id}`, refUrl)}
                                className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1 rounded-lg bg-[#EEF4FF] px-3 text-xs font-bold text-[#0057FF] hover:bg-[#DCE8FF]"
                              >
                                {copiedKey === `url-${camp.id}` ? (
                                  <>
                                    <Check className="h-3.5 w-3.5" /> Copied
                                  </>
                                ) : (
                                  <>
                                    <Copy className="h-3.5 w-3.5" /> Copy
                                  </>
                                )}
                              </button>
                            </div>

                            {camp.promo_code && (
                              <div className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5">
                                <div className="min-w-0">
                                  <p className="flex items-center gap-1 text-[11px] font-bold uppercase text-slate-400">
                                    <Tag className="h-3 w-3" /> Promo code
                                  </p>
                                  <p className="font-mono text-sm font-extrabold text-[#0057FF]">
                                    {camp.promo_code}
                                  </p>
                                </div>
                                <button
                                  type="button"
                                  onClick={() =>
                                    void handleCopy(`code-${camp.id}`, camp.promo_code!)
                                  }
                                  className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1 rounded-lg bg-[#EEF4FF] px-3 text-xs font-bold text-[#0057FF] hover:bg-[#DCE8FF]"
                                >
                                  {copiedKey === `code-${camp.id}` ? (
                                    <>
                                      <Check className="h-3.5 w-3.5" /> Copied
                                    </>
                                  ) : (
                                    <>
                                      <Copy className="h-3.5 w-3.5" /> Copy
                                    </>
                                  )}
                                </button>
                              </div>
                            )}
                          </div>

                          {camp.stats && (
                            <div className="mt-3 flex flex-wrap gap-4 text-xs text-slate-600">
                              <span>
                                Visits: <strong>{camp.stats.visits}</strong>
                              </span>
                              <span>
                                Free checks: <strong>{camp.stats.freeChecks}</strong>
                              </span>
                              <span>
                                Sign-ups: <strong>{camp.stats.registrations}</strong>
                              </span>
                              <span>
                                Retail sales: <strong>{camp.stats.sales}</strong>
                              </span>
                              <span>
                                Earned: <strong>{formatGbp(camp.stats.commissionPence)}</strong>
                              </span>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Active Commercial Terms + Demo Credits */}
              <div className="grid gap-6 lg:grid-cols-3">
                <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-xs lg:col-span-2">
                  <h2 className="font-display text-lg font-extrabold text-slate-950">
                    Active commercial arrangement
                    {data.activeAgreement ? ` (v${data.activeAgreement.version})` : ''}
                  </h2>
                  {data.activeAgreement ? (
                    <div className="mt-4 overflow-x-auto">
                      <table className="w-full min-w-[440px] text-left text-xs">
                        <thead>
                          <tr className="border-b border-slate-200 text-slate-500">
                            <th className="py-2 pr-3">Eligible retail package</th>
                            <th className="py-2 px-3">Customer discount</th>
                            <th className="py-2 pl-3">Your commission</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {renderPackageAgreementRows(data.activeAgreement).map((r) => (
                            <tr key={r.pkgId}>
                              <td className="py-2.5 pr-3 font-semibold text-slate-900">
                                {r.label}
                              </td>
                              <td className="py-2.5 px-3 text-slate-600">{r.discountText}</td>
                              <td className="py-2.5 pl-3 font-bold text-[#0057FF]">
                                {r.commissionText}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                      <p className="mt-3 text-[11px] text-slate-500">
                        Accepted{' '}
                        {data.activeAgreement.accepted_at
                          ? data.activeAgreement.accepted_at.slice(0, 10)
                          : '—'}{' '}
                        · Commercial terms are managed by Car AI administrators and cannot be
                        self-modified.
                      </p>
                    </div>
                  ) : (
                    <p className="mt-3 text-sm text-slate-600">
                      No active commercial agreement yet. Accept your pending agreement above to
                      activate codes and commissions.
                    </p>
                  )}
                </div>

                {/* Approved Demo Report Credits */}
                <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-xs">
                  <div className="flex items-center gap-2 text-[#0057FF]">
                    <Gift className="h-5 w-5" />
                    <h2 className="font-display text-lg font-extrabold text-slate-950">
                      Demo report credits
                    </h2>
                  </div>
                  <p className="mt-3 font-display text-4xl font-extrabold text-slate-950">
                    {data.creator.demoReportCredits}
                  </p>
                  <p className="mt-1 text-xs text-slate-500">
                    Approved complimentary credits available ({data.creator.demoCreditsRedeemed}{' '}
                    redeemed to date)
                  </p>
                  <button
                    type="button"
                    disabled={data.creator.demoReportCredits < 1 || busyAction === 'demo'}
                    onClick={() => void handleRedeemDemo()}
                    className="mt-4 inline-flex h-10 w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-[#0057FF] px-4 text-xs font-extrabold text-white hover:bg-[#0046D5] disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-500"
                  >
                    {busyAction === 'demo' ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <span>Redeem 1 credit to my account</span>
                    )}
                  </button>
                  <p className="mt-2.5 text-[11px] leading-relaxed text-slate-500">
                    Redeemed credits appear immediately on your Car AI account for checking real UK
                    plates on camera.
                  </p>
                </div>
              </div>

              {/* Anonymised Commission Activity (Zero Customer PII) */}
              <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-xs">
                <h2 className="font-display text-lg font-extrabold text-slate-950">
                  Recent qualifying retail commissions
                </h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  Customer personal details are never exposed. Refunds or chargebacks automatically
                  adjust or reverse commission rows.
                </p>

                {!data.ledger || data.ledger.length === 0 ? (
                  <p className="mt-4 text-sm text-slate-500">No qualifying retail sales yet.</p>
                ) : (
                  <div className="mt-4 overflow-x-auto">
                    <table className="w-full min-w-[640px] text-left text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 text-slate-500">
                          <th className="py-2 pr-3">Date</th>
                          <th className="py-2 px-3">Package</th>
                          <th className="py-2 px-3">Attribution</th>
                          <th className="py-2 px-3">Net ex-VAT</th>
                          <th className="py-2 px-3">Commission</th>
                          <th className="py-2 pl-3">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {data.ledger.map((row) => (
                          <tr key={row.id}>
                            <td className="py-2.5 pr-3 text-slate-600">
                              {row.created_at.slice(0, 10)}
                            </td>
                            <td className="py-2.5 px-3 font-semibold text-slate-900">
                              {formatPackageLabel(row.package_id)}
                            </td>
                            <td className="py-2.5 px-3 text-slate-600">
                              {row.promo_code_used ? `Code ${row.promo_code_used}` : row.attribution_source}
                            </td>
                            <td className="py-2.5 px-3 text-slate-700">
                              {formatGbp(row.net_ex_vat_pence)}
                            </td>
                            <td className="py-2.5 px-3 font-bold text-[#0057FF]">
                              {formatGbp(row.commission_pence)}
                            </td>
                            <td className="py-2.5 pl-3">
                              <span className="rounded-full bg-slate-100 px-2.5 py-0.5 font-bold uppercase text-slate-700">
                                {row.status}
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              {/* Settlement Statements + Disclosure Guidance */}
              <div className="grid gap-6 lg:grid-cols-2">
                <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-xs">
                  <h2 className="font-display text-lg font-extrabold text-slate-950">
                    Historical settlement statements
                  </h2>
                  {!data.payouts || data.payouts.length === 0 ? (
                    <p className="mt-3 text-sm text-slate-500">
                      No payouts recorded yet. Statements appear here once settled by our finance
                      team.
                    </p>
                  ) : (
                    <div className="mt-4 space-y-2.5">
                      {data.payouts.map((p) => (
                        <div
                          key={p.id}
                          className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-200 bg-[#F9FBFF] px-4 py-3 text-xs"
                        >
                          <div>
                            <p className="font-mono font-bold text-slate-900">
                              {p.statement_number}
                            </p>
                            <p className="text-slate-500">
                              {p.period_start.slice(0, 10)} → {p.period_end.slice(0, 10)} ·{' '}
                              {p.ledger_count} sales
                              {p.payment_reference ? ` · Ref: ${p.payment_reference}` : ''}
                            </p>
                          </div>
                          <div className="text-right">
                            <p className="font-display text-base font-extrabold text-emerald-700">
                              {formatGbp(p.total_commission_pence)}
                            </p>
                            <p className="uppercase text-slate-500">{p.status}</p>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-xs">
                  <div className="flex items-center gap-2 text-[#0057FF]">
                    <ShieldCheck className="h-5 w-5" />
                    <h2 className="font-display text-lg font-extrabold text-slate-950">
                      Promotional &amp; UK disclosure guidance
                    </h2>
                  </div>
                  <ul className="mt-3 space-y-2 text-xs leading-relaxed text-slate-600">
                    <li>
                      • <strong>Label clearly (UK ASA / CMA):</strong> Mark sponsored mentions,
                      affiliate links, and discount codes prominently with <code>#Ad</code> or
                      &ldquo;Affiliate link — I may earn a commission at no extra cost to you.&rdquo;
                    </li>
                    <li>
                      • <strong>Accurate vehicle claims:</strong> Describe Car AI accurately —
                      verified supplier records (DVLA, DVSA MOT, Experian AutoCheck, SalvageGuide,
                      Auto Trader) are separated from AI buying guidance. Never claim any check
                      guarantees a car is problem-free.
                    </li>
                    <li>
                      • <strong>Retail audience only:</strong> Direct dealerships to{' '}
                      <Link to="/trade" className="font-semibold text-[#0057FF] underline">
                        /trade
                      </Link>{' '}
                      — B2B trade accounts are outside the retail partner programme.
                    </li>
                    <li>
                      • <strong>No brand-bidding:</strong> Do not run paid search ads bidding on
                      &ldquo;Car AI&rdquo; or &ldquo;carintelligence.co.uk&rdquo; brand terms.
                    </li>
                  </ul>
                </div>
              </div>
            </>
          ) : null}
        </div>
      </section>
    </SiteLayout>
  );
};
