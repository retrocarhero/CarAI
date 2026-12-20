import { useCallback, useEffect, useState, type FC, type FormEvent } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Building2,
  CheckCircle2,
  Coins,
  Copy,
  CreditCard,
  ExternalLink,
  FileText,
  KeyRound,
  Link2,
  Loader2,
  Lock,
  RefreshCw,
  Search,
  Trash2,
  UserPlus,
  Users,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { AuthScreen } from '../../components/AuthScreen';
import { UkPlateBadge } from '../../components/UkPlateBadge';
import {
  TradeReportViewerModal,
  type DealerReportDetail,
} from '../components/TradeReportViewerModal';
import {
  fetchPublicTradePackages,
  formatPence,
  formatVerificationStatus,
  invokeTradeFunction,
  type DealerVerificationStatus,
  type TradePackage,
} from '../../lib/tradeCatalog';
import type { AffiliateAttribution } from '../../lib/affiliate';
import { SiteLayout } from '../components/SiteLayout';
import { VrmSearchBar } from '../components/VrmSearchBar';
import { Link, usePageMeta, useRouter } from '../router';

type DashTab = 'reports' | 'credits' | 'invoices' | 'team' | 'profile';

interface OverviewResponse {
  success: boolean;
  hasOrganisation: boolean;
  role?: 'owner' | 'manager' | 'buyer' | 'viewer';
  organisation?: {
    id: string;
    legal_name: string;
    trading_name: string | null;
    business_structure: string;
    company_number: string | null;
    vat_number: string | null;
    trading_address: string;
    website_url: string | null;
    business_email: string;
    business_phone: string;
    stock_listing_url: string | null;
    verification_status: DealerVerificationStatus;
    status_reason: string | null;
    stripe_customer_id: string | null;
    stripe_subscription_status: string | null;
    active_package_id: string | null;
    current_period_end: string | null;
    licensing_flags: {
      download_enabled: boolean;
      share_enabled: boolean;
    };
  };
  availableCredits?: number;
  earliestExpiry?: string | null;
  batches?: Array<{
    id: string;
    source_type: string;
    package_id: string | null;
    credits_granted: number;
    credits_remaining: number;
    expires_at: string;
    created_at: string;
  }>;
  ledger?: Array<{
    id: number;
    entry_type: string;
    delta_credits: number;
    balance_after: number;
    vrm: string | null;
    note: string | null;
    created_at: string;
  }>;
  reports?: Array<{
    id: string;
    vrm: string;
    normalised_vrm: string;
    make: string | null;
    model: string | null;
    year_of_manufacture: number | null;
    status: string;
    created_at: string;
  }>;
  members?: Array<{
    id: string;
    invited_email: string | null;
    role: string;
    status: string;
    created_at: string;
  }>;
  invoices?: Array<{
    id: string;
    description: string;
    amount_ex_vat_pence: number;
    vat_pence: number;
    amount_total_pence: number;
    credits_granted: number;
    status: string;
    hosted_invoice_url: string | null;
    invoice_pdf_url: string | null;
    created_at: string;
  }>;
}

export const TradeDashboardPage: FC<{ affiliate?: AffiliateAttribution | null }> = ({
  affiliate = null,
}) => {
  const { user, loading: authLoading } = useAuth();
  const { location } = useRouter();
  const [data, setData] = useState<OverviewResponse | null>(null);
  const [packages, setPackages] = useState<TradePackage[]>([]);
  const [loading, setLoading] = useState(false);
  const [tab, setTab] = useState<DashTab>('reports');
  const [searchTerm, setSearchTerm] = useState('');
  const [generating, setGenerating] = useState(false);
  const [busyPkg, setBusyPkg] = useState<string | null>(null);
  const [message, setMessage] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null);
  const [viewerOpen, setViewerOpen] = useState(false);
  const [viewerLoading, setViewerLoading] = useState(false);
  const [viewerError, setViewerError] = useState<string | null>(null);
  const [viewerReport, setViewerReport] = useState<DealerReportDetail | null>(null);

  // Resubmit info form
  const [extraNotes, setExtraNotes] = useState('');
  const [extraStock, setExtraStock] = useState('');

  // Invite team form
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<'buyer' | 'manager' | 'viewer'>('buyer');

  // External partner integrations (e.g. DealShield)
  const [integrations, setIntegrations] = useState<
    Array<{
      id: string;
      partnerSlug: string;
      partnerName: string;
      externalDealerId: string;
      externalDealerName: string | null;
      status: string;
      createdAt: string;
    }>
  >([]);
  const [loadingIntegrations, setLoadingIntegrations] = useState(false);
  const [creatingToken, setCreatingToken] = useState(false);
  const [connectToken, setConnectToken] = useState<{
    token: string;
    expiresAt: string;
  } | null>(null);
  const [copiedToken, setCopiedToken] = useState(false);

  usePageMeta({
    title: 'Dealer Dashboard — Car AI for Trade',
    description: 'Manage your dealership vehicle reports, credits, team members, and invoices.',
    canonicalPath: '/trade/dashboard',
    noIndex: true,
  });

  const refresh = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    try {
      const [ov, pkgs] = await Promise.all([
        invokeTradeFunction<OverviewResponse>('trade-account', { action: 'overview' }),
        fetchPublicTradePackages(),
      ]);
      setData(ov);
      setPackages(pkgs);
    } catch (err) {
      setMessage({
        tone: 'err',
        text: err instanceof Error ? err.message : 'Unable to load trade dashboard.',
      });
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    if (user) void refresh();
  }, [user, refresh]);

  const loadIntegrations = useCallback(async () => {
    if (!user) return;
    setLoadingIntegrations(true);
    try {
      const res = await invokeTradeFunction<{
        integrations?: Array<{
          id: string;
          partnerSlug: string;
          partnerName: string;
          externalDealerId: string;
          externalDealerName: string | null;
          status: string;
          createdAt: string;
        }>;
      }>('trade-account', { action: 'list_integrations' });
      setIntegrations(res.integrations ?? []);
    } catch {
      // Fail quietly if partner integration migration has not been applied yet
    } finally {
      setLoadingIntegrations(false);
    }
  }, [user]);

  useEffect(() => {
    if (user && tab === 'profile') {
      void loadIntegrations();
    }
  }, [user, tab, loadIntegrations]);

  const handleGenerateConnectToken = async () => {
    setCreatingToken(true);
    setMessage(null);
    setCopiedToken(false);
    try {
      const res = await invokeTradeFunction<{
        connectToken: string;
        expiresAt: string;
      }>('trade-account', { action: 'create_integration_token' });
      setConnectToken({ token: res.connectToken, expiresAt: res.expiresAt });
    } catch (err) {
      setMessage({
        tone: 'err',
        text: err instanceof Error ? err.message : 'Unable to generate connect token.',
      });
    } finally {
      setCreatingToken(false);
    }
  };

  const handleCopyConnectToken = async () => {
    if (!connectToken) return;
    try {
      await navigator.clipboard.writeText(connectToken.token);
      setCopiedToken(true);
    } catch {
      setCopiedToken(false);
    }
  };

  const handleRevokeIntegration = async (linkId: string) => {
    setMessage(null);
    try {
      await invokeTradeFunction('trade-account', { action: 'revoke_integration', linkId });
      setMessage({ tone: 'ok', text: 'External platform connection revoked.' });
      await loadIntegrations();
    } catch (err) {
      setMessage({
        tone: 'err',
        text: err instanceof Error ? err.message : 'Unable to revoke platform connection.',
      });
    }
  };

  const params = new URLSearchParams(location.search);
  const submittedBanner = params.get('submitted') === '1';
  const checkoutSuccess = params.get('checkout') === 'success';

  const handleConfirmEmail = async () => {
    setMessage(null);
    try {
      const res = await invokeTradeFunction<{ verified: boolean; verificationStatus: string }>(
        'trade-account',
        { action: 'confirm_email' },
      );
      setMessage({
        tone: res.verified ? 'ok' : 'err',
        text: res.verified
          ? 'Email verified — your application is now Pending Review.'
          : 'Make sure you are signed in with the exact business email submitted and have clicked its confirmation link.',
      });
      await refresh();
    } catch (err) {
      setMessage({ tone: 'err', text: err instanceof Error ? err.message : 'Check failed.' });
    }
  };

  const handleResubmit = async (e: FormEvent) => {
    e.preventDefault();
    setMessage(null);
    try {
      await invokeTradeFunction('trade-account', {
        action: 'submit_additional_info',
        notes: extraNotes,
        stockListingUrl: extraStock,
      });
      setExtraNotes('');
      setExtraStock('');
      setMessage({ tone: 'ok', text: 'Updated details submitted for manual review.' });
      await refresh();
    } catch (err) {
      setMessage({ tone: 'err', text: err instanceof Error ? err.message : 'Resubmit failed.' });
    }
  };

  const handleOpenReport = async (reportId: string) => {
    setViewerOpen(true);
    setViewerLoading(true);
    setViewerError(null);
    setViewerReport(null);
    try {
      const res = await invokeTradeFunction<{ report: DealerReportDetail }>('trade-report', {
        action: 'get',
        reportId,
      });
      setViewerReport(res.report);
    } catch (err) {
      setViewerError(err instanceof Error ? err.message : 'Unable to load saved report.');
    } finally {
      setViewerLoading(false);
    }
  };

  const handleGenerateReport = async (normalisedVrm: string) => {
    setGenerating(true);
    setMessage(null);
    try {
      const requestId = `${normalisedVrm}-${Date.now()}`;
      const res = await invokeTradeFunction<{
        reportId?: string;
        vrm: string;
        status: string;
        balanceAfter: number;
      }>('trade-report', { action: 'generate', vrm: normalisedVrm, requestId });
      setMessage({
        tone: 'ok',
        text: `Report generated for ${res.vrm} (${res.status}). Remaining credits: ${res.balanceAfter}.`,
      });
      await refresh();
      if (res.reportId) {
        void handleOpenReport(res.reportId);
      }
    } catch (err) {
      setMessage({
        tone: 'err',
        text: err instanceof Error ? err.message : 'Report generation failed.',
      });
    } finally {
      setGenerating(false);
    }
  };

  const handleBuyPackage = async (packageId: string) => {
    setBusyPkg(packageId);
    setMessage(null);
    try {
      const res = await invokeTradeFunction<{ url: string }>('trade-checkout', { packageId });
      window.location.href = res.url;
    } catch (err) {
      setMessage({
        tone: 'err',
        text: err instanceof Error ? err.message : 'Could not open trade checkout.',
      });
    } finally {
      setBusyPkg(null);
    }
  };

  const handleOpenPortal = async () => {
    setMessage(null);
    try {
      const res = await invokeTradeFunction<{ url: string }>('trade-account', {
        action: 'billing_portal',
      });
      window.location.href = res.url;
    } catch (err) {
      setMessage({
        tone: 'err',
        text: err instanceof Error ? err.message : 'Billing portal unavailable.',
      });
    }
  };

  const handleInvite = async (e: FormEvent) => {
    e.preventDefault();
    setMessage(null);
    try {
      const res = await invokeTradeFunction<{ message: string }>('trade-account', {
        action: 'invite_member',
        email: inviteEmail,
        role: inviteRole,
      });
      setInviteEmail('');
      setMessage({ tone: 'ok', text: res.message });
      await refresh();
    } catch (err) {
      setMessage({ tone: 'err', text: err instanceof Error ? err.message : 'Invite failed.' });
    }
  };

  const handleRevoke = async (membershipId: string) => {
    setMessage(null);
    try {
      await invokeTradeFunction('trade-account', { action: 'revoke_member', membershipId });
      await refresh();
    } catch (err) {
      setMessage({ tone: 'err', text: err instanceof Error ? err.message : 'Revoke failed.' });
    }
  };

  if (authLoading || (user && loading && !data)) {
    return (
      <SiteLayout affiliateNotice={affiliate}>
        <div className="flex min-h-[55vh] items-center justify-center gap-2 text-sm text-slate-600">
          <Loader2 className="h-4 w-4 animate-spin text-[#0057FF]" />
          <span>Loading dealer dashboard…</span>
        </div>
      </SiteLayout>
    );
  }

  if (!user) {
    return (
      <SiteLayout affiliateNotice={affiliate}>
        <div className="mx-auto max-w-md px-4 py-12">
          <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white [&>div]:min-h-0 [&>div]:bg-white [&>div]:py-8">
            <AuthScreen />
          </div>
          <p className="mt-4 text-center text-xs text-slate-500">
            New dealer?{' '}
            <Link to="/trade/register" className="font-bold text-[#0057FF] hover:underline">
              Apply for a trade account
            </Link>
          </p>
        </div>
      </SiteLayout>
    );
  }

  if (!data?.hasOrganisation || !data.organisation) {
    return (
      <SiteLayout affiliateNotice={affiliate}>
        <div className="mx-auto max-w-xl px-4 py-20 text-center">
          <span className="mx-auto inline-flex h-12 w-12 items-center justify-center rounded-2xl bg-[#EEF4FF] text-[#0057FF]">
            <Building2 className="h-6 w-6" />
          </span>
          <h1 className="mt-4 font-display text-2xl font-extrabold text-slate-950">
            No dealership account linked yet
          </h1>
          <p className="mt-2 text-sm text-slate-600">
            Apply for a verified Car AI trade account to unlock volume credit bundles, team access,
            and B2B reporting. If your dealership already invited you, make sure you&apos;re signed
            in with the exact invited email.
          </p>
          <div className="mt-6 flex justify-center gap-3">
            <Link
              to="/trade/register"
              className="rounded-xl bg-[#0057FF] px-5 py-3 text-sm font-bold text-white hover:bg-[#0046D5]"
            >
              Apply for trade account
            </Link>
            <Link
              to="/trade"
              className="rounded-xl border border-slate-200 px-5 py-3 text-sm font-bold text-slate-800 hover:bg-slate-50"
            >
              View trade pricing
            </Link>
          </div>
        </div>
      </SiteLayout>
    );
  }

  const org = data.organisation;
  const role = data.role ?? 'viewer';
  const isApproved = org.verification_status === 'approved';
  const canManage = role === 'owner' || role === 'manager';
  const canBuyReports = role === 'owner' || role === 'manager' || role === 'buyer';
  const badge = formatVerificationStatus(org.verification_status);

  const filteredReports = (data.reports ?? []).filter((r) => {
    const q = searchTerm.trim().toLowerCase();
    if (!q) return true;
    return (
      r.vrm.toLowerCase().includes(q) ||
      r.normalised_vrm.toLowerCase().includes(q) ||
      (r.make ?? '').toLowerCase().includes(q) ||
      (r.model ?? '').toLowerCase().includes(q)
    );
  });

  return (
    <SiteLayout affiliateNotice={affiliate}>
      <div className="border-b border-slate-200 bg-white">
        <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6 lg:px-8">
          <div className="flex flex-col items-start justify-between gap-4 sm:flex-row sm:items-center">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className={`rounded-full px-3 py-1 text-xs font-extrabold ${badge.badgeClass}`}>
                  {badge.label}
                </span>
                <span className="rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-bold uppercase text-slate-600">
                  Role: {role}
                </span>
              </div>
              <h1 className="mt-2 font-display text-2xl font-extrabold text-slate-950 sm:text-3xl">
                {org.trading_name || org.legal_name}
              </h1>
              <p className="text-xs text-slate-500">
                {org.legal_name}
                {org.company_number ? ` · Co. ${org.company_number}` : ' · Sole trader / non-Ltd'}
              </p>
            </div>
            <button
              type="button"
              onClick={() => void refresh()}
              disabled={loading}
              className="inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-4 text-xs font-bold text-slate-800 hover:bg-slate-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>
          </div>

          {submittedBanner && (
            <div className="mt-4 flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900">
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
              <span>Application received and logged for manual review.</span>
            </div>
          )}

          {checkoutSuccess && (
            <div className="mt-4 flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900">
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
              <span>Trade payment received. Credits appear below once Stripe confirms the webhook.</span>
            </div>
          )}

          {message && (
            <div
              className={`mt-4 flex items-start gap-2 rounded-xl border px-4 py-3 text-sm ${
                message.tone === 'ok'
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                  : 'border-rose-200 bg-rose-50 text-rose-900'
              }`}
            >
              {message.tone === 'ok' ? (
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
              ) : (
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              )}
              <span>{message.text}</span>
            </div>
          )}

          {/* Non-approved status banners */}
          {!isApproved && (
            <div className="mt-6 rounded-2xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-950">
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
                <div className="flex-1">
                  <p className="font-bold">
                    Account status: {badge.label} — purchasing and trade report generation are
                    locked until approved.
                  </p>
                  {org.status_reason && <p className="mt-1 text-xs">{org.status_reason}</p>}
                  {org.verification_status === 'unverified' && (
                    <button
                      type="button"
                      onClick={() => void handleConfirmEmail()}
                      className="mt-3 cursor-pointer rounded-xl bg-[#0057FF] px-4 py-2 text-xs font-bold text-white hover:bg-[#0046D5]"
                    >
                      Re-check verified business email
                    </button>
                  )}
                  {org.verification_status === 'further_info_required' && canManage && (
                    <form onSubmit={(e) => void handleResubmit(e)} className="mt-4 space-y-2.5 max-w-lg">
                      <input
                        type="url"
                        value={extraStock}
                        onChange={(e) => setExtraStock(e.target.value)}
                        placeholder="Updated stock listing URL (optional)"
                        className="h-10 w-full rounded-xl border border-amber-300 bg-white px-3 text-xs"
                      />
                      <textarea
                        rows={2}
                        required
                        value={extraNotes}
                        onChange={(e) => setExtraNotes(e.target.value)}
                        placeholder="Provide the requested supporting information…"
                        className="w-full rounded-xl border border-amber-300 bg-white px-3 py-2 text-xs"
                      />
                      <button
                        type="submit"
                        className="cursor-pointer rounded-xl bg-[#0B162C] px-4 py-2 text-xs font-bold text-white hover:bg-slate-800"
                      >
                        Submit additional info
                      </button>
                    </form>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* KPI Strip */}
          <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-2xl border border-slate-200 bg-[#F2F6FF]/70 p-4">
              <p className="text-xs font-semibold text-slate-500">Available credits</p>
              <p className="mt-1 font-display text-3xl font-extrabold text-slate-950">
                {data.availableCredits ?? 0}
              </p>
              <p className="mt-0.5 text-[11px] text-slate-500">
                {data.earliestExpiry
                  ? `Next expiry ${new Date(data.earliestExpiry).toLocaleDateString('en-GB')}`
                  : 'No active expiring batches'}
              </p>
            </div>
            <div className="rounded-2xl border border-slate-200 bg-[#F2F6FF]/70 p-4">
              <p className="text-xs font-semibold text-slate-500">Reports generated</p>
              <p className="mt-1 font-display text-3xl font-extrabold text-slate-950">
                {(data.reports ?? []).length}
              </p>
              <p className="mt-0.5 text-[11px] text-slate-500">Shared org history</p>
            </div>
            <div className="rounded-2xl border border-slate-200 bg-[#F2F6FF]/70 p-4">
              <p className="text-xs font-semibold text-slate-500">Subscription</p>
              <p className="mt-1 font-display text-xl font-extrabold capitalize text-slate-950">
                {org.stripe_subscription_status ?? 'Pay-as-you-go'}
              </p>
              {org.current_period_end && (
                <p className="mt-0.5 text-[11px] text-slate-500">
                  Renews {new Date(org.current_period_end).toLocaleDateString('en-GB')}
                </p>
              )}
            </div>
            <div className="rounded-2xl border border-slate-200 bg-[#F2F6FF]/70 p-4">
              <p className="text-xs font-semibold text-slate-500">Team members</p>
              <p className="mt-1 font-display text-3xl font-extrabold text-slate-950">
                {(data.members ?? []).filter((m) => m.status === 'active').length}
              </p>
              <p className="mt-0.5 text-[11px] text-slate-500">
                {(data.members ?? []).filter((m) => m.status === 'invited').length} pending invite
              </p>
            </div>
          </div>

          {/* Tabs */}
          <div className="mt-7 flex gap-1.5 overflow-x-auto no-scrollbar">
            {(
              [
                { id: 'reports', label: 'Create & view reports', icon: FileText },
                { id: 'credits', label: 'Credits & packages', icon: Coins },
                { id: 'invoices', label: 'Billing & invoices', icon: CreditCard },
                { id: 'team', label: 'Team', icon: Users },
                { id: 'profile', label: 'Business profile', icon: Building2 },
              ] as Array<{ id: DashTab; label: string; icon: typeof FileText }>
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={`inline-flex shrink-0 cursor-pointer items-center gap-2 rounded-xl px-4 py-2 text-xs font-bold transition-colors ${
                  tab === t.id
                    ? 'bg-[#0057FF] text-white'
                    : 'text-slate-600 hover:bg-[#EEF4FF] hover:text-[#0057FF]'
                }`}
              >
                <t.icon className="h-4 w-4" />
                <span>{t.label}</span>
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="bg-[#F2F6FF] py-10">
        <div className="mx-auto max-w-6xl space-y-6 px-4 sm:px-6 lg:px-8">
          {tab === 'reports' && (
            <>
              <div className="rounded-3xl border border-slate-200 bg-white p-6">
                <h2 className="font-display text-lg font-extrabold text-slate-950">
                  Create a vehicle report (uses 1 credit)
                </h2>
                <p className="mt-1 text-xs text-slate-500">
                  Credits are reserved before generation and automatically refunded if the lookup
                  fails.
                </p>
                {!isApproved || !canBuyReports ? (
                  <p className="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-slate-100 px-3.5 py-2 text-xs font-semibold text-slate-600">
                    <Lock className="h-3.5 w-3.5" />
                    {!isApproved
                      ? 'Available once your dealership is approved.'
                      : 'Viewer role cannot spend credits to create reports.'}
                  </p>
                ) : (
                  <div className="mt-4 max-w-xl">
                    <VrmSearchBar
                      buttonLabel="Generate report"
                      loading={generating}
                      onSubmitVrm={(vrm) => void handleGenerateReport(vrm)}
                    />
                  </div>
                )}
              </div>

              <div className="rounded-3xl border border-slate-200 bg-white p-6">
                <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
                  <h2 className="font-display text-lg font-extrabold text-slate-950">
                    Recent vehicle reports
                  </h2>
                  <div className="relative w-full sm:w-64">
                    <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
                    <input
                      type="text"
                      value={searchTerm}
                      onChange={(e) => setSearchTerm(e.target.value)}
                      placeholder="Search VRM, make, model…"
                      className="h-9 w-full rounded-xl border border-slate-200 pl-9 pr-3 text-xs focus:border-[#0057FF] focus:outline-none"
                    />
                  </div>
                </div>

                {filteredReports.length === 0 ? (
                  <p className="mt-6 text-center text-xs text-slate-500">
                    No trade reports found yet.
                  </p>
                ) : (
                  <div className="mt-4 divide-y divide-slate-100">
                    {filteredReports.map((r) => (
                      <div
                        key={r.id}
                        className="flex flex-wrap items-center justify-between gap-3 py-3.5"
                      >
                        <div className="flex items-center gap-3">
                          <UkPlateBadge vrm={r.vrm} size="sm" />
                          <div>
                            <p className="text-sm font-bold text-slate-950">
                              {[r.year_of_manufacture, r.make, r.model].filter(Boolean).join(' ') ||
                                r.vrm}
                            </p>
                            <p className="text-xs text-slate-500">
                              {new Date(r.created_at).toLocaleString('en-GB')} ·{' '}
                              <span className="font-semibold capitalize">{r.status}</span>
                            </p>
                          </div>
                        </div>
                        <div className="flex items-center gap-2 text-xs">
                          <button
                            type="button"
                            onClick={() => void handleOpenReport(r.id)}
                            className="rounded-lg bg-[#0057FF] px-3 py-1.5 font-semibold text-white hover:bg-[#0046D5]"
                          >
                            View report
                          </button>
                          <Link
                            to={`/check/${encodeURIComponent(r.normalised_vrm)}`}
                            className="rounded-lg border border-slate-200 px-3 py-1.5 font-semibold text-slate-800 hover:bg-slate-50"
                          >
                            Open check
                          </Link>
                          <span
                            title={
                              org.licensing_flags?.download_enabled
                                ? 'Download enabled'
                                : 'Download & sharing gated pending supplier licensing confirmation'
                            }
                            className="rounded-lg bg-slate-100 px-2.5 py-1.5 text-[11px] font-semibold text-slate-500"
                          >
                            {org.licensing_flags?.download_enabled ? 'Export ready' : 'Licensing pending'}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          )}

          {tab === 'credits' && (
            <>
              <div className="rounded-3xl border border-slate-200 bg-white p-6">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="font-display text-lg font-extrabold text-slate-950">
                      Purchase credits or subscribe (ex VAT)
                    </h2>
                    <p className="mt-0.5 text-xs text-slate-500">
                      PAYG credits expire after 6 months (180 days); subscription credits expire
                      after 30 days. Provisional packages cannot be bought until founder-approved.
                    </p>
                  </div>
                  {canManage && org.stripe_customer_id && (
                    <button
                      type="button"
                      onClick={() => void handleOpenPortal()}
                      className="inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-xl border border-slate-200 px-4 text-xs font-bold text-slate-800 hover:bg-slate-50"
                    >
                      <span>Manage subscription</span>
                      <ExternalLink className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>

                <div className="mt-5 grid gap-4 md:grid-cols-3">
                  {packages.map((pkg) => {
                    const locked = !isApproved || !canManage || !pkg.is_purchasable || pkg.status !== 'approved';
                    return (
                      <div
                        key={pkg.id}
                        className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-[#F2F6FF]/50 p-5"
                      >
                        <div>
                          <div className="flex items-center justify-between gap-2">
                            <p className="font-display text-base font-extrabold text-slate-950">
                              {pkg.name}
                            </p>
                            {pkg.status === 'provisional' && (
                              <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-900">
                                Provisional
                              </span>
                            )}
                          </div>
                          <p className="mt-2 font-display text-2xl font-extrabold text-slate-950">
                            {formatPence(pkg.price_ex_vat_pence)}{' '}
                            <span className="text-xs font-semibold text-slate-500">
                              {pkg.billing_interval === 'month' ? '/mo ex VAT' : 'ex VAT'}
                            </span>
                          </p>
                          <p className="mt-0.5 text-xs font-bold text-[#0057FF]">
                            {pkg.credits} credits · {formatPence(Math.round(pkg.price_ex_vat_pence / Math.max(1, pkg.credits)))} / report
                          </p>
                          <p className="mt-1 text-[11px] text-slate-500">
                            Expires in {pkg.credit_expiry_days} days
                          </p>
                        </div>
                        <button
                          type="button"
                          disabled={locked || busyPkg !== null}
                          onClick={() => void handleBuyPackage(pkg.id)}
                          className="mt-4 inline-flex h-10 w-full cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-[#0057FF] px-3 text-xs font-bold text-white hover:bg-[#0046D5] disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-500"
                        >
                          {busyPkg === pkg.id ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : locked ? (
                            <Lock className="h-3.5 w-3.5" />
                          ) : null}
                          <span>
                            {pkg.status !== 'approved' || !pkg.is_purchasable
                              ? 'Pending approval'
                              : !isApproved
                                ? 'Account pending'
                                : 'Purchase'}
                          </span>
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="rounded-3xl border border-slate-200 bg-white p-6">
                <h2 className="font-display text-lg font-extrabold text-slate-950">
                  Immutable credit ledger
                </h2>
                <div className="mt-4 overflow-x-auto">
                  <table className="w-full min-w-[560px] text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 text-[11px] uppercase text-slate-500">
                        <th className="py-2 pr-4">Date</th>
                        <th className="py-2 pr-4">Type</th>
                        <th className="py-2 pr-4">VRM</th>
                        <th className="py-2 pr-4 text-right">Delta</th>
                        <th className="py-2 pr-4 text-right">Balance</th>
                        <th className="py-2">Note</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {(data.ledger ?? []).length === 0 ? (
                        <tr>
                          <td colSpan={6} className="py-6 text-center text-slate-400">
                            No credit transactions recorded yet.
                          </td>
                        </tr>
                      ) : (
                        (data.ledger ?? []).map((row) => (
                          <tr key={row.id}>
                            <td className="py-2.5 pr-4 text-slate-500">
                              {new Date(row.created_at).toLocaleString('en-GB')}
                            </td>
                            <td className="py-2.5 pr-4 font-bold capitalize text-slate-800">
                              {row.entry_type.replace(/_/g, ' ')}
                            </td>
                            <td className="py-2.5 pr-4 font-mono">{row.vrm ?? '—'}</td>
                            <td
                              className={`py-2.5 pr-4 text-right font-mono font-bold ${
                                row.delta_credits > 0
                                  ? 'text-emerald-700'
                                  : row.delta_credits < 0
                                    ? 'text-rose-700'
                                    : 'text-slate-500'
                              }`}
                            >
                              {row.delta_credits > 0 ? `+${row.delta_credits}` : row.delta_credits}
                            </td>
                            <td className="py-2.5 pr-4 text-right font-mono font-bold text-slate-900">
                              {row.balance_after}
                            </td>
                            <td className="py-2.5 text-slate-600">{row.note ?? '—'}</td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          )}

          {tab === 'invoices' && (
            <div className="rounded-3xl border border-slate-200 bg-white p-6">
              <h2 className="font-display text-lg font-extrabold text-slate-950">
                Purchase &amp; invoice history
              </h2>
              {!canManage ? (
                <p className="mt-4 text-xs text-slate-500">
                  Only dealership owners and managers can view billing invoices.
                </p>
              ) : (data.invoices ?? []).length === 0 ? (
                <p className="mt-6 text-center text-xs text-slate-500">No invoices yet.</p>
              ) : (
                <div className="mt-4 overflow-x-auto">
                  <table className="w-full min-w-[560px] text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 text-[11px] uppercase text-slate-500">
                        <th className="py-2 pr-4">Date</th>
                        <th className="py-2 pr-4">Description</th>
                        <th className="py-2 pr-4 text-right">Ex VAT</th>
                        <th className="py-2 pr-4 text-right">VAT</th>
                        <th className="py-2 pr-4 text-right">Total</th>
                        <th className="py-2">Invoice</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {(data.invoices ?? []).map((inv) => (
                        <tr key={inv.id}>
                          <td className="py-2.5 pr-4 text-slate-500">
                            {new Date(inv.created_at).toLocaleDateString('en-GB')}
                          </td>
                          <td className="py-2.5 pr-4 font-semibold text-slate-900">
                            {inv.description}
                          </td>
                          <td className="py-2.5 pr-4 text-right font-mono">
                            {formatPence(inv.amount_ex_vat_pence)}
                          </td>
                          <td className="py-2.5 pr-4 text-right font-mono">
                            {formatPence(inv.vat_pence)}
                          </td>
                          <td className="py-2.5 pr-4 text-right font-mono font-bold">
                            {formatPence(inv.amount_total_pence)}
                          </td>
                          <td className="py-2.5">
                            {inv.hosted_invoice_url || inv.invoice_pdf_url ? (
                              <a
                                href={inv.hosted_invoice_url || inv.invoice_pdf_url || '#'}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 font-bold text-[#0057FF] hover:underline"
                              >
                                View <ExternalLink className="h-3 w-3" />
                              </a>
                            ) : (
                              <span className="text-slate-400">Recorded</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {tab === 'team' && (
            <div className="rounded-3xl border border-slate-200 bg-white p-6">
              <h2 className="font-display text-lg font-extrabold text-slate-950">
                Dealership team
              </h2>
              {canManage && isApproved && (
                <form
                  onSubmit={(e) => void handleInvite(e)}
                  className="mt-4 flex flex-col gap-2.5 sm:flex-row"
                >
                  <input
                    type="email"
                    required
                    value={inviteEmail}
                    onChange={(e) => setInviteEmail(e.target.value)}
                    placeholder="colleague@dealership.co.uk"
                    className="h-10 flex-1 rounded-xl border border-slate-300 px-3 text-sm focus:border-[#0057FF] focus:outline-none"
                  />
                  <select
                    value={inviteRole}
                    onChange={(e) => setInviteRole(e.target.value as 'buyer' | 'manager' | 'viewer')}
                    className="h-10 rounded-xl border border-slate-300 bg-white px-3 text-sm"
                  >
                    <option value="buyer">Buyer (create &amp; view reports)</option>
                    <option value="manager">Manager (billing &amp; team)</option>
                    <option value="viewer">Viewer (read-only reports)</option>
                  </select>
                  <button
                    type="submit"
                    className="inline-flex h-10 cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-[#0057FF] px-4 text-xs font-bold text-white hover:bg-[#0046D5]"
                  >
                    <UserPlus className="h-4 w-4" />
                    <span>Invite</span>
                  </button>
                </form>
              )}

              <div className="mt-5 divide-y divide-slate-100">
                {(data.members ?? []).map((m) => (
                  <div key={m.id} className="flex items-center justify-between gap-3 py-3 text-sm">
                    <div>
                      <p className="font-semibold text-slate-900">{m.invited_email ?? 'Member'}</p>
                      <p className="text-xs capitalize text-slate-500">
                        {m.role} · {m.status}
                      </p>
                    </div>
                    {canManage && m.role !== 'owner' && m.status !== 'revoked' && (
                      <button
                        type="button"
                        onClick={() => void handleRevoke(m.id)}
                        className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg text-slate-400 hover:bg-rose-50 hover:text-rose-700"
                        aria-label="Revoke member"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {tab === 'profile' && (
            <>
              <div className="rounded-3xl border border-slate-200 bg-white p-6">
                <h2 className="font-display text-lg font-extrabold text-slate-950">
                  Business profile &amp; verification
                </h2>
                <dl className="mt-4 grid gap-4 text-sm sm:grid-cols-2">
                  {[
                    ['Legal name', org.legal_name],
                    ['Trading name', org.trading_name || '—'],
                    ['Structure', org.business_structure.replace(/_/g, ' ')],
                    ['Company number', org.company_number || 'Not applicable (sole trader)'],
                    ['VAT number', org.vat_number || '—'],
                    ['Business email', org.business_email],
                    ['Telephone', org.business_phone],
                    ['Trading address', org.trading_address],
                    ['Website', org.website_url || '—'],
                    ['Stock listings', org.stock_listing_url || '—'],
                  ].map(([label, val]) => (
                    <div key={label}>
                      <dt className="text-xs font-semibold text-slate-500">{label}</dt>
                      <dd className="mt-0.5 font-medium capitalize text-slate-900 break-words">
                        {val}
                      </dd>
                    </div>
                  ))}
                </dl>
              </div>

              <div className="rounded-3xl border border-slate-200 bg-white p-6">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div>
                    <div className="flex items-center gap-2">
                      <Link2 className="h-4 w-4 text-[#0057FF]" />
                      <h2 className="font-display text-lg font-extrabold text-slate-950">
                        Connected software platforms
                      </h2>
                    </div>
                    <p className="mt-1 max-w-2xl text-xs text-slate-500">
                      Link this approved Car AI trade account to authorised dealership platforms
                      such as DealShield. Car AI remains your single source of truth for credits,
                      pricing, and billing.
                    </p>
                  </div>
                  {canManage && isApproved && (
                    <button
                      type="button"
                      disabled={creatingToken}
                      onClick={() => void handleGenerateConnectToken()}
                      className="inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-xl bg-[#0057FF] px-4 text-xs font-bold text-white hover:bg-[#0046D5] disabled:opacity-60"
                    >
                      {creatingToken ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <KeyRound className="h-3.5 w-3.5" />
                      )}
                      <span>Generate connect token</span>
                    </button>
                  )}
                </div>

                {connectToken && (
                  <div className="mt-4 rounded-2xl border border-blue-200 bg-[#F2F6FF] p-4">
                    <p className="text-xs font-bold text-slate-900">
                      One-time Connect Token (valid until{' '}
                      {new Date(connectToken.expiresAt).toLocaleTimeString('en-GB', {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                      )
                    </p>
                    <p className="mt-0.5 text-[11px] text-slate-600">
                      Paste this code into your DealShield (or partner platform) Car AI integration
                      settings. It can only be used once and will not be shown again.
                    </p>
                    <div className="mt-2.5 flex flex-wrap items-center gap-2">
                      <code className="flex-1 break-all rounded-xl border border-slate-200 bg-white px-3 py-2 font-mono text-xs text-slate-950">
                        {connectToken.token}
                      </code>
                      <button
                        type="button"
                        onClick={() => void handleCopyConnectToken()}
                        className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 text-xs font-bold text-slate-800 hover:bg-slate-50"
                      >
                        <Copy className="h-3.5 w-3.5" />
                        <span>{copiedToken ? 'Copied' : 'Copy'}</span>
                      </button>
                    </div>
                  </div>
                )}

                <div className="mt-5">
                  {loadingIntegrations ? (
                    <p className="text-xs text-slate-400">Checking connected platforms…</p>
                  ) : integrations.length === 0 ? (
                    <p className="text-xs text-slate-500">
                      No external platforms connected yet.
                    </p>
                  ) : (
                    <div className="divide-y divide-slate-100">
                      {integrations.map((link) => (
                        <div
                          key={link.id}
                          className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm"
                        >
                          <div>
                            <p className="font-semibold text-slate-900">
                              {link.partnerName}{' '}
                              <span className="font-mono text-xs font-normal text-slate-500">
                                ({link.partnerSlug})
                              </span>
                            </p>
                            <p className="text-xs text-slate-500">
                              External dealer ID:{' '}
                              <span className="font-mono">{link.externalDealerId}</span> ·{' '}
                              <span className="capitalize font-semibold">{link.status}</span> ·{' '}
                              Connected {new Date(link.createdAt).toLocaleDateString('en-GB')}
                            </p>
                          </div>
                          {canManage && link.status === 'active' && (
                            <button
                              type="button"
                              onClick={() => void handleRevokeIntegration(link.id)}
                              className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-lg border border-rose-200 px-3 text-xs font-bold text-rose-700 hover:bg-rose-50"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                              <span>Disconnect</span>
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </>
          )}
        </div>
      </div>

      <TradeReportViewerModal
        open={viewerOpen}
        loading={viewerLoading}
        error={viewerError}
        report={viewerReport}
        onClose={() => setViewerOpen(false)}
      />
    </SiteLayout>
  );
};
