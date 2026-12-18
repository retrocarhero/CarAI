import { useCallback, useEffect, useState, type FC } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  ClipboardCheck,
  Loader2,
  RefreshCw,
  ShieldAlert,
  SlidersHorizontal,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { AuthScreen } from '../../components/AuthScreen';
import {
  formatPence,
  formatVerificationStatus,
  invokeTradeFunction,
  type DealerVerificationStatus,
} from '../../lib/tradeCatalog';
import { SiteLayout } from '../components/SiteLayout';
import { usePageMeta } from '../router';

type AdminTab = 'queue' | 'pricing' | 'profitability';

interface AdminAppRow {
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
  supporting_evidence_notes: string | null;
  applicant_name: string;
  applicant_role: string;
  applicant_email_verified: boolean;
  applicant_authority_confirmed: boolean;
  verification_status: DealerVerificationStatus;
  status_reason: string | null;
  companies_house_data: { checked?: boolean; found?: boolean; reason?: string; data?: Record<string, unknown> } | null;
  directory_match_data: { checked?: boolean; match?: Record<string, unknown> | null } | null;
  duplicate_flags: Array<{ field: string; matchedOrgId: string; matchedName: string }>;
  created_at: string;
}

interface AuditLogRow {
  id: number;
  organisation_id: string | null;
  actor_email: string | null;
  action: string;
  previous_status: string | null;
  new_status: string | null;
  reason: string | null;
  created_at: string;
}

interface EndpointRow {
  id: string;
  name: string;
  provider: string;
  category: string;
  estimated_cost_pence: number;
  actual_cost_pence: number | null;
  cost_basis: 'estimated' | 'actual';
  included_in_current_report: boolean;
  included_in_enhanced_report: boolean;
  effective_cost_gbp_pence: number;
}

interface EnrichedPkg {
  id: string;
  name: string;
  package_type: string;
  credits: number;
  price_ex_vat_pence: number;
  credit_expiry_days: number;
  stripe_price_id: string | null;
  status: 'provisional' | 'approved' | 'archived';
  is_purchasable: boolean;
  economics: { pricePerReportPence: number; marginPct: number; meetsMarginFloor: boolean; contributionPerReportPence: number };
  enhancedEconomics: { marginPct: number; meetsMarginFloor: boolean; minAllowedPricePerReportPence: number };
}

interface ProfitabilityData {
  summary: {
    verifiedDealers: number;
    pendingDealers: number;
    activeSubscriptions: number;
    mrrExVatPence: number;
    creditsPurchased: number;
    creditsConsumed: number;
    creditsRemaining: number;
    completedReports: number;
    failedReports: number;
    totalRevenuePence: number;
    totalEstCostPence: number;
    totalActualCostPence: number;
    totalContributionPence: number;
    avgRevenuePerReportPence: number;
    avgCostPerReportPence: number;
  };
  byPackage: Array<{ name: string; reports: number; revenuePence: number; costPence: number }>;
  byDealer: Array<{ name: string; reports: number; revenuePence: number; costPence: number }>;
  bySupplier: Array<{ provider: string; calls: number; estCostPence: number }>;
}

export const TradeAdminPage: FC = () => {
  const { user, loading: authLoading } = useAuth();
  const [tab, setTab] = useState<AdminTab>('queue');
  const [forbidden, setForbidden] = useState(false);
  const [loading, setLoading] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null);

  const [apps, setApps] = useState<AdminAppRow[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogRow[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [decisionReason, setDecisionReason] = useState('');

  const [settings, setSettings] = useState<{
    min_contribution_margin_bps: number;
    default_bundle_expiry_days: number;
    default_subscription_expiry_days: number;
    default_vat_rate_bps: number;
    live_billing_enabled: boolean;
  } | null>(null);
  const [currentCostPence, setCurrentCostPence] = useState(295);
  const [enhancedCostPence, setEnhancedCostPence] = useState(596);
  const [endpoints, setEndpoints] = useState<EndpointRow[]>([]);
  const [packages, setPackages] = useState<EnrichedPkg[]>([]);
  const [profit, setProfit] = useState<ProfitabilityData | null>(null);

  usePageMeta({
    title: 'Trade Admin — Car AI',
    description: 'Dealer verification, pricing & cost controls, and profitability dashboard.',
    canonicalPath: '/admin/trade',
    noIndex: true,
  });

  const loadAll = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    setForbidden(false);
    setNotice(null);
    try {
      const [appRes, pcRes, profRes] = await Promise.all([
        invokeTradeFunction<{ applications: AdminAppRow[]; auditLogs: AuditLogRow[] }>('trade-admin', {
          action: 'applications',
          statusFilter: statusFilter === 'all' ? undefined : statusFilter,
        }),
        invokeTradeFunction<{
          settings: NonNullable<typeof settings>;
          currentCostPence: number;
          enhancedCostPence: number;
          endpoints: EndpointRow[];
          packages: EnrichedPkg[];
        }>('trade-admin', { action: 'pricing_and_costs' }),
        invokeTradeFunction<ProfitabilityData>('trade-admin', { action: 'profitability' }),
      ]);
      setApps(appRes.applications);
      setAuditLogs(appRes.auditLogs);
      if (!selectedId && appRes.applications[0]) setSelectedId(appRes.applications[0].id);
      setSettings(pcRes.settings);
      setCurrentCostPence(pcRes.currentCostPence);
      setEnhancedCostPence(pcRes.enhancedCostPence);
      setEndpoints(pcRes.endpoints);
      setPackages(pcRes.packages);
      setProfit(profRes);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Admin request failed.';
      if (msg.toLowerCase().includes('administrator')) {
        setForbidden(true);
      } else {
        setNotice({ tone: 'err', text: msg });
      }
    } finally {
      setLoading(false);
    }
  }, [user, statusFilter, selectedId]);

  useEffect(() => {
    if (user) void loadAll();
  }, [user, statusFilter]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleDecision = async (orgId: string, newStatus: DealerVerificationStatus) => {
    if (!decisionReason.trim()) {
      setNotice({ tone: 'err', text: 'Enter a short reason for the immutable audit log first.' });
      return;
    }
    setNotice(null);
    try {
      await invokeTradeFunction('trade-admin', {
        action: 'review_decision',
        organisationId: orgId,
        newStatus,
        reason: decisionReason.trim(),
      });
      setDecisionReason('');
      setNotice({ tone: 'ok', text: `Status updated to "${newStatus.replace(/_/g, ' ')}" and logged.` });
      await loadAll();
    } catch (err) {
      setNotice({ tone: 'err', text: err instanceof Error ? err.message : 'Decision failed.' });
    }
  };

  const handleRecheckCh = async (orgId: string) => {
    setNotice(null);
    try {
      await invokeTradeFunction('trade-admin', {
        action: 'recheck_companies_house',
        organisationId: orgId,
      });
      setNotice({ tone: 'ok', text: 'Companies House record refreshed.' });
      await loadAll();
    } catch (err) {
      setNotice({ tone: 'err', text: err instanceof Error ? err.message : 'Lookup failed.' });
    }
  };

  const handleToggleEndpoint = async (ep: EndpointRow, field: 'includedInCurrent' | 'includedInEnhanced') => {
    setNotice(null);
    try {
      await invokeTradeFunction('trade-admin', {
        action: 'update_endpoint_cost',
        endpointId: ep.id,
        [field]: field === 'includedInCurrent' ? !ep.included_in_current_report : !ep.included_in_enhanced_report,
      });
      await loadAll();
    } catch (err) {
      setNotice({ tone: 'err', text: err instanceof Error ? err.message : 'Update failed.' });
    }
  };

  const handleUpdatePackage = async (pkg: EnrichedPkg, patch: Record<string, unknown>) => {
    setNotice(null);
    try {
      await invokeTradeFunction('trade-admin', {
        action: 'update_package',
        packageId: pkg.id,
        ...patch,
      });
      setNotice({ tone: 'ok', text: `Updated ${pkg.name}.` });
      await loadAll();
    } catch (err) {
      setNotice({ tone: 'err', text: err instanceof Error ? err.message : 'Package update blocked.' });
    }
  };

  const handleToggleLiveBilling = async () => {
    if (!settings) return;
    setNotice(null);
    try {
      await invokeTradeFunction('trade-admin', {
        action: 'update_settings',
        liveBillingEnabled: !settings.live_billing_enabled,
      });
      setNotice({
        tone: 'ok',
        text: `Trade live billing flag set to ${!settings.live_billing_enabled ? 'ENABLED' : 'PAUSED'}.`,
      });
      await loadAll();
    } catch (err) {
      setNotice({ tone: 'err', text: err instanceof Error ? err.message : 'Update failed.' });
    }
  };

  if (authLoading) {
    return (
      <SiteLayout>
        <div className="flex min-h-[55vh] items-center justify-center">
          <Loader2 className="h-5 w-5 animate-spin text-[#0057FF]" />
        </div>
      </SiteLayout>
    );
  }

  if (!user) {
    return (
      <SiteLayout>
        <div className="mx-auto max-w-md px-4 py-12">
          <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white [&>div]:min-h-0 [&>div]:bg-white [&>div]:py-8">
            <AuthScreen />
          </div>
        </div>
      </SiteLayout>
    );
  }

  if (forbidden) {
    return (
      <SiteLayout>
        <div className="mx-auto max-w-md px-4 py-20 text-center">
          <span className="mx-auto inline-flex h-12 w-12 items-center justify-center rounded-2xl bg-rose-100 text-rose-700">
            <ShieldAlert className="h-6 w-6" />
          </span>
          <h1 className="mt-4 font-display text-2xl font-extrabold text-slate-950">
            Administrator access required
          </h1>
          <p className="mt-2 text-sm text-slate-600">
            Your account ({user.email}) is not authorised to access the Car AI trade admin console.
            Admin roles are enforced server-side via <code>app_metadata.role</code> or{' '}
            <code>ADMIN_ALLOWLIST_EMAILS</code>.
          </p>
        </div>
      </SiteLayout>
    );
  }

  const selected = apps.find((a) => a.id === selectedId) ?? apps[0] ?? null;
  const selectedLogs = selected ? auditLogs.filter((l) => l.organisation_id === selected.id) : [];

  return (
    <SiteLayout>
      <div className="border-b border-slate-200 bg-white">
        <div className="mx-auto max-w-6xl px-4 py-7 sm:px-6 lg:px-8">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-xs font-extrabold uppercase tracking-wider text-[#0057FF]">
                Internal Admin Console
              </p>
              <h1 className="mt-1 font-display text-2xl font-extrabold text-slate-950 sm:text-3xl">
                B2B Trade Operations &amp; Profitability
              </h1>
            </div>
            <button
              type="button"
              onClick={() => void loadAll()}
              disabled={loading}
              className="inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-xl border border-slate-200 px-4 text-xs font-bold text-slate-800 hover:bg-slate-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>
          </div>

          {notice && (
            <div
              className={`mt-4 flex items-start gap-2 rounded-xl border px-4 py-3 text-sm ${
                notice.tone === 'ok'
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                  : 'border-rose-200 bg-rose-50 text-rose-900'
              }`}
            >
              {notice.tone === 'ok' ? (
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
              ) : (
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              )}
              <span>{notice.text}</span>
            </div>
          )}

          <div className="mt-6 flex gap-1.5 overflow-x-auto no-scrollbar">
            {(
              [
                { id: 'queue', label: `Approval queue (${apps.length})`, icon: ClipboardCheck },
                { id: 'pricing', label: 'Pricing & endpoint costs', icon: SlidersHorizontal },
                { id: 'profitability', label: 'Profitability', icon: BarChart3 },
              ] as Array<{ id: AdminTab; label: string; icon: typeof ClipboardCheck }>
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={`inline-flex shrink-0 cursor-pointer items-center gap-2 rounded-xl px-4 py-2 text-xs font-bold ${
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
          {tab === 'queue' && (
            <div className="grid gap-6 lg:grid-cols-12">
              <div className="space-y-3 lg:col-span-5">
                <select
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value)}
                  className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-xs font-bold"
                >
                  <option value="all">All statuses</option>
                  <option value="pending_review">Pending review</option>
                  <option value="unverified">Unverified email</option>
                  <option value="further_info_required">Further info required</option>
                  <option value="approved">Approved</option>
                  <option value="rejected">Rejected</option>
                  <option value="suspended">Suspended</option>
                </select>

                {apps.length === 0 ? (
                  <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-xs text-slate-500">
                    No dealer applications match this filter.
                  </div>
                ) : (
                  apps.map((a) => {
                    const b = formatVerificationStatus(a.verification_status);
                    const isSel = selected?.id === a.id;
                    return (
                      <button
                        key={a.id}
                        type="button"
                        onClick={() => setSelectedId(a.id)}
                        className={`w-full cursor-pointer rounded-2xl border p-4 text-left transition-all ${
                          isSel
                            ? 'border-2 border-[#0057FF] bg-white shadow-sm'
                            : 'border-slate-200 bg-white hover:border-slate-300'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <p className="font-display text-sm font-extrabold text-slate-950">
                            {a.legal_name}
                          </p>
                          <span className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold ${b.badgeClass}`}>
                            {b.label}
                          </span>
                        </div>
                        <p className="mt-1 text-xs text-slate-500">
                          {a.business_structure.replace(/_/g, ' ')} · {a.business_email}
                        </p>
                        {a.duplicate_flags?.length > 0 && (
                          <p className="mt-1.5 inline-flex items-center gap-1 rounded-md bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-900">
                            <AlertTriangle className="h-3 w-3" />
                            {a.duplicate_flags.length} duplicate flag(s)
                          </p>
                        )}
                      </button>
                    );
                  })
                )}
              </div>

              <div className="lg:col-span-7">
                {!selected ? (
                  <div className="rounded-3xl border border-slate-200 bg-white p-10 text-center text-xs text-slate-500">
                    Select an application to inspect verification evidence.
                  </div>
                ) : (
                  <div className="space-y-5 rounded-3xl border border-slate-200 bg-white p-6">
                    <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-4">
                      <div>
                        <h2 className="font-display text-xl font-extrabold text-slate-950">
                          {selected.legal_name}
                        </h2>
                        <p className="text-xs text-slate-500">
                          Applicant: {selected.applicant_name} ({selected.applicant_role}) · Email{' '}
                          {selected.applicant_email_verified ? 'verified' : 'UNVERIFIED'} ·
                          Authority {selected.applicant_authority_confirmed ? 'confirmed' : 'missing'}
                        </p>
                      </div>
                      {selected.company_number && (
                        <button
                          type="button"
                          onClick={() => void handleRecheckCh(selected.id)}
                          className="cursor-pointer rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-bold text-slate-800 hover:bg-slate-50"
                        >
                          Recheck Companies House
                        </button>
                      )}
                    </div>

                    {selected.duplicate_flags?.length > 0 && (
                      <div className="rounded-2xl border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-950">
                        <strong className="font-bold">Duplicate flags:</strong>{' '}
                        {selected.duplicate_flags
                          .map((d) => `${d.field} matches ${d.matchedName}`)
                          .join(' · ')}
                      </div>
                    )}

                    <dl className="grid gap-3 text-xs sm:grid-cols-2">
                      <div>
                        <dt className="font-semibold text-slate-500">Structure / Company #</dt>
                        <dd className="text-slate-900">
                          {selected.business_structure.replace(/_/g, ' ')} ·{' '}
                          {selected.company_number || 'None (sole trader)'}
                        </dd>
                      </div>
                      <div>
                        <dt className="font-semibold text-slate-500">VAT</dt>
                        <dd className="text-slate-900">{selected.vat_number || 'None'}</dd>
                      </div>
                      <div>
                        <dt className="font-semibold text-slate-500">Email / Phone</dt>
                        <dd className="text-slate-900">
                          {selected.business_email} · {selected.business_phone}
                        </dd>
                      </div>
                      <div>
                        <dt className="font-semibold text-slate-500">Address</dt>
                        <dd className="text-slate-900">{selected.trading_address}</dd>
                      </div>
                      <div>
                        <dt className="font-semibold text-slate-500">Website</dt>
                        <dd className="break-all text-slate-900">{selected.website_url || '—'}</dd>
                      </div>
                      <div>
                        <dt className="font-semibold text-slate-500">Stock listings</dt>
                        <dd className="break-all text-slate-900">
                          {selected.stock_listing_url || '—'}
                        </dd>
                      </div>
                    </dl>

                    {selected.supporting_evidence_notes && (
                      <div className="rounded-xl bg-[#F2F6FF]/70 p-3 text-xs text-slate-700 whitespace-pre-wrap">
                        <strong className="block text-slate-900">Supporting evidence:</strong>
                        {selected.supporting_evidence_notes}
                      </div>
                    )}

                    <div className="grid gap-3 text-xs sm:grid-cols-2">
                      <div className="rounded-xl border border-slate-200 p-3">
                        <p className="font-bold text-slate-900">Companies House</p>
                        <p className="mt-1 text-slate-600">
                          {selected.companies_house_data?.found
                            ? `${String(selected.companies_house_data.data?.company_name ?? '')} (${String(selected.companies_house_data.data?.company_status ?? '')})`
                            : selected.companies_house_data?.reason || 'Not checked'}
                        </p>
                      </div>
                      <div className="rounded-xl border border-slate-200 p-3">
                        <p className="font-bold text-slate-900">UK Dealer Directory</p>
                        <p className="mt-1 text-slate-600">
                          {selected.directory_match_data?.match
                            ? `Matched: ${String(selected.directory_match_data.match.business_name ?? '')}`
                            : 'No match recorded (directory empty or unmatched)'}
                        </p>
                      </div>
                    </div>

                    <div className="space-y-3 border-t border-slate-100 pt-4">
                      <input
                        type="text"
                        value={decisionReason}
                        onChange={(e) => setDecisionReason(e.target.value)}
                        placeholder="Mandatory audit reason for decision…"
                        className="h-10 w-full rounded-xl border border-slate-300 px-3 text-xs focus:border-[#0057FF] focus:outline-none"
                      />
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() => void handleDecision(selected.id, 'approved')}
                          className="cursor-pointer rounded-xl bg-emerald-600 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-700"
                        >
                          Approve
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDecision(selected.id, 'further_info_required')}
                          className="cursor-pointer rounded-xl bg-amber-500 px-4 py-2 text-xs font-bold text-slate-950 hover:bg-amber-600"
                        >
                          Request info
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDecision(selected.id, 'rejected')}
                          className="cursor-pointer rounded-xl bg-rose-600 px-4 py-2 text-xs font-bold text-white hover:bg-rose-700"
                        >
                          Reject
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDecision(selected.id, 'suspended')}
                          className="cursor-pointer rounded-xl bg-slate-800 px-4 py-2 text-xs font-bold text-white hover:bg-slate-950"
                        >
                          Suspend
                        </button>
                      </div>
                    </div>

                    {selectedLogs.length > 0 && (
                      <div className="border-t border-slate-100 pt-4">
                        <p className="text-xs font-bold text-slate-900">Audit log</p>
                        <ul className="mt-2 space-y-1.5 text-[11px] text-slate-600">
                          {selectedLogs.slice(0, 10).map((l) => (
                            <li key={l.id}>
                              <strong>{new Date(l.created_at).toLocaleString('en-GB')}</strong> ·{' '}
                              {l.action.replace(/_/g, ' ')}
                              {l.new_status ? ` → ${l.new_status}` : ''} — {l.reason || '—'}{' '}
                              <span className="text-slate-400">({l.actor_email || 'system'})</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}

          {tab === 'pricing' && (
            <>
              {settings && (
                <div className="flex flex-wrap items-center justify-between gap-4 rounded-3xl border border-slate-200 bg-white p-6">
                  <div>
                    <h2 className="font-display text-lg font-extrabold text-slate-950">
                      Global margin floor &amp; live billing kill-switch
                    </h2>
                    <p className="mt-1 text-xs text-slate-600">
                      Min margin: <strong>{(settings.min_contribution_margin_bps / 100).toFixed(0)}%</strong> ·
                      Current variable cost: <strong>{formatPence(currentCostPence)}</strong> ·
                      Enhanced (pending): <strong>{formatPence(enhancedCostPence)}</strong> ·
                      Default expiry: <strong>{settings.default_bundle_expiry_days}d</strong> PAYG /{' '}
                      <strong>{settings.default_subscription_expiry_days}d</strong> sub
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleToggleLiveBilling()}
                    className={`cursor-pointer rounded-xl px-4 py-2.5 text-xs font-extrabold ${
                      settings.live_billing_enabled
                        ? 'bg-emerald-600 text-white'
                        : 'bg-amber-100 text-amber-950 border border-amber-300'
                    }`}
                  >
                    Live billing DB flag: {settings.live_billing_enabled ? 'ON' : 'OFF (Sandbox only)'}
                  </button>
                </div>
              )}

              <div className="rounded-3xl border border-slate-200 bg-white p-6">
                <h2 className="font-display text-lg font-extrabold text-slate-950">
                  Trade packages &amp; margin guardrails
                </h2>
                <div className="mt-4 overflow-x-auto">
                  <table className="w-full min-w-[760px] text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 text-[11px] uppercase text-slate-500">
                        <th className="py-2 pr-3">Package</th>
                        <th className="py-2 pr-3 text-right">Ex VAT</th>
                        <th className="py-2 pr-3 text-right">Per report</th>
                        <th className="py-2 pr-3 text-right">Margin ({formatPence(currentCostPence)})</th>
                        <th className="py-2 pr-3 text-right">If enhanced ({formatPence(enhancedCostPence)})</th>
                        <th className="py-2 pr-3">Status</th>
                        <th className="py-2">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {packages.map((pkg) => (
                        <tr key={pkg.id}>
                          <td className="py-3 pr-3 font-bold text-slate-950">{pkg.name}</td>
                          <td className="py-3 pr-3 text-right font-mono">
                            {formatPence(pkg.price_ex_vat_pence)}
                          </td>
                          <td className="py-3 pr-3 text-right font-mono">
                            {formatPence(pkg.economics.pricePerReportPence)}
                          </td>
                          <td
                            className={`py-3 pr-3 text-right font-mono font-bold ${
                              pkg.economics.meetsMarginFloor ? 'text-emerald-700' : 'text-rose-700'
                            }`}
                          >
                            {pkg.economics.marginPct.toFixed(1)}%
                          </td>
                          <td
                            className={`py-3 pr-3 text-right font-mono font-bold ${
                              pkg.enhancedEconomics.meetsMarginFloor ? 'text-emerald-700' : 'text-amber-700'
                            }`}
                          >
                            {pkg.enhancedEconomics.marginPct.toFixed(1)}%
                            {!pkg.enhancedEconomics.meetsMarginFloor && ' (below floor)'}
                          </td>
                          <td className="py-3 pr-3 capitalize">
                            <span
                              className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                                pkg.status === 'approved'
                                  ? 'bg-emerald-100 text-emerald-800'
                                  : 'bg-amber-100 text-amber-900'
                              }`}
                            >
                              {pkg.status}
                            </span>
                          </td>
                          <td className="py-3">
                            {pkg.status !== 'approved' ? (
                              <button
                                type="button"
                                onClick={() =>
                                  void handleUpdatePackage(pkg, {
                                    packageStatus: 'approved',
                                    isPurchasable: false,
                                  })
                                }
                                className="cursor-pointer rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] font-bold hover:bg-slate-50"
                              >
                                Approve price
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() =>
                                  void handleUpdatePackage(pkg, {
                                    isPurchasable: !pkg.is_purchasable,
                                  })
                                }
                                className="cursor-pointer rounded-lg bg-[#0057FF] px-2.5 py-1 text-[11px] font-bold text-white hover:bg-[#0046D5]"
                              >
                                {pkg.is_purchasable ? 'Disable purchase' : 'Enable purchase'}
                              </button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="rounded-3xl border border-slate-200 bg-white p-6">
                <h2 className="font-display text-lg font-extrabold text-slate-950">
                  Endpoint &amp; service cost configuration
                </h2>
                <div className="mt-4 overflow-x-auto">
                  <table className="w-full min-w-[700px] text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 text-[11px] uppercase text-slate-500">
                        <th className="py-2 pr-3">Service</th>
                        <th className="py-2 pr-3">Provider</th>
                        <th className="py-2 pr-3">Basis</th>
                        <th className="py-2 pr-3 text-right">Est.</th>
                        <th className="py-2 pr-3 text-right">Effective GBP</th>
                        <th className="py-2 pr-3 text-center">Current</th>
                        <th className="py-2 text-center">Enhanced</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {endpoints.map((ep) => (
                        <tr key={ep.id}>
                          <td className="py-2.5 pr-3 font-semibold text-slate-900">{ep.name}</td>
                          <td className="py-2.5 pr-3 text-slate-500">{ep.provider}</td>
                          <td className="py-2.5 pr-3 capitalize">{ep.cost_basis}</td>
                          <td className="py-2.5 pr-3 text-right font-mono">
                            {formatPence(ep.estimated_cost_pence)}
                          </td>
                          <td className="py-2.5 pr-3 text-right font-mono font-bold">
                            {formatPence(ep.effective_cost_gbp_pence)}
                          </td>
                          <td className="py-2.5 pr-3 text-center">
                            <input
                              type="checkbox"
                              checked={ep.included_in_current_report}
                              onChange={() => void handleToggleEndpoint(ep, 'includedInCurrent')}
                            />
                          </td>
                          <td className="py-2.5 text-center">
                            <input
                              type="checkbox"
                              checked={ep.included_in_enhanced_report}
                              onChange={() => void handleToggleEndpoint(ep, 'includedInEnhanced')}
                            />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          )}

          {tab === 'profitability' && profit && (
            <>
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                {[
                  ['Verified dealers', String(profit.summary.verifiedDealers), `${profit.summary.pendingDealers} pending`],
                  ['Active subscriptions', String(profit.summary.activeSubscriptions), `MRR ${formatPence(profit.summary.mrrExVatPence)} ex VAT`],
                  ['Credits purchased / used', `${profit.summary.creditsPurchased} / ${profit.summary.creditsConsumed}`, `${profit.summary.creditsRemaining} remaining`],
                  ['Completed / failed reports', `${profit.summary.completedReports} / ${profit.summary.failedReports}`, 'Failed = credit refunded'],
                  ['Total revenue (ex VAT)', formatPence(profit.summary.totalRevenuePence), `Avg ${formatPence(profit.summary.avgRevenuePerReportPence)}/report`],
                  ['Estimated cost', formatPence(profit.summary.totalEstCostPence), 'Variable baseline'],
                  ['Actual / blended cost', formatPence(profit.summary.totalActualCostPence), `Avg ${formatPence(profit.summary.avgCostPerReportPence)}/report`],
                  ['Total contribution', formatPence(profit.summary.totalContributionPence), 'Revenue minus cost'],
                ].map(([label, val, sub]) => (
                  <div key={label} className="rounded-2xl border border-slate-200 bg-white p-4">
                    <p className="text-xs font-semibold text-slate-500">{label}</p>
                    <p className="mt-1 font-display text-2xl font-extrabold text-slate-950">{val}</p>
                    <p className="mt-0.5 text-[11px] text-slate-500">{sub}</p>
                  </div>
                ))}
              </div>

              <div className="grid gap-6 md:grid-cols-3">
                {[
                  { title: 'By package', rows: profit.byPackage.map((r) => ({ k: r.name, a: `${r.reports} rpt`, b: formatPence(r.revenuePence - r.costPence) })) },
                  { title: 'By dealership', rows: profit.byDealer.map((r) => ({ k: r.name, a: `${r.reports} rpt`, b: formatPence(r.revenuePence - r.costPence) })) },
                  { title: 'Supplier API spend (log)', rows: profit.bySupplier.map((r) => ({ k: r.provider, a: `${r.calls} calls`, b: formatPence(Math.round(r.estCostPence)) })) },
                ].map((box) => (
                  <div key={box.title} className="rounded-3xl border border-slate-200 bg-white p-5">
                    <h3 className="font-display text-base font-extrabold text-slate-950">{box.title}</h3>
                    {box.rows.length === 0 ? (
                      <p className="mt-4 text-xs text-slate-400">No data yet.</p>
                    ) : (
                      <ul className="mt-3 divide-y divide-slate-100 text-xs">
                        {box.rows.map((row) => (
                          <li key={row.k} className="flex items-center justify-between gap-2 py-2">
                            <span className="truncate font-semibold text-slate-800">{row.k}</span>
                            <span className="shrink-0 font-mono text-slate-500">{row.a}</span>
                            <span className="shrink-0 font-mono font-bold text-slate-950">{row.b}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      </div>
    </SiteLayout>
  );
};
