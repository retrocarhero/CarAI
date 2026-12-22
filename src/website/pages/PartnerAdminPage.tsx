import { useCallback, useEffect, useState, type FC, type FormEvent } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  BarChart3,
  Calculator,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Gift,
  Loader2,
  Plus,
  RefreshCw,
  ShieldCheck,
  UserPlus,
  Users,
  Wallet,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { AuthScreen } from '../../components/AuthScreen';
import { formatGbp } from '../../lib/pricingCatalog';
import {
  callPartnerAdmin,
  formatCommissionRule,
  formatDiscountRule,
  formatPackageLabel,
  type PackageCommercialRule,
  type PackageProfitabilitySimulation,
  type PartnerAdminOverview,
  type PartnerAdminSettings,
  type PartnerAgreementRecord,
  type PartnerApplicationRow,
  type PartnerApplicationStatus,
  type PartnerCampaignStatus,
  type PartnerCampaignWithStats,
  type PartnerCommissionType,
  type PartnerCreatorRow,
  type PartnerCreatorStatus,
  type PartnerDiscountType,
  type PartnerLedgerStatus,
  type RetailPartnerPackageId,
} from '../../lib/partnerProgrammeApi';
import { SiteLayout } from '../components/SiteLayout';
import { Link, usePageMeta } from '../router';

type AdminTab = 'analytics' | 'applications' | 'creators' | 'calculator' | 'settlements';

const RETAIL_PACKAGES: RetailPartnerPackageId[] = ['single_check', 'bundle_2', 'bundle_3'];

function downloadCsvFile(filename: string, csv: string) {
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export const PartnerAdminPage: FC = () => {
  const { user, loading: authLoading } = useAuth();
  const [activeTab, setActiveTab] = useState<AdminTab>('analytics');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Core data
  const [overview, setOverview] = useState<PartnerAdminOverview | null>(null);
  const [applications, setApplications] = useState<PartnerApplicationRow[]>([]);
  const [creators, setCreators] = useState<PartnerCreatorRow[]>([]);
  const [agreements, setAgreements] = useState<PartnerAgreementRecord[]>([]);
  const [campaigns, setCampaigns] = useState<PartnerCampaignWithStats[]>([]);

  // Analytics filters
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [filterCreatorId, setFilterCreatorId] = useState('');
  const [filterPlatform, setFilterPlatform] = useState('');
  const [filterPackageId, setFilterPackageId] = useState('');
  const [appStatusFilter, setAppStatusFilter] = useState('');
  const [appNotesMap, setAppNotesMap] = useState<Record<string, string>>({});

  // Manual invite state
  const [inviteName, setInviteName] = useState('');
  const [inviteDisplay, setInviteDisplay] = useState('');
  const [inviteEmail, setInviteEmail] = useState('');
  const [invitePlatform, setInvitePlatform] = useState('YouTube');
  const [inviteNotes, setInviteNotes] = useState('');

  // Selected creator & Agreement editor state
  const [selectedCreatorId, setSelectedCreatorId] = useState('');
  const [demoGrantCount, setDemoGrantCount] = useState(2);
  const [agTitle, setAgTitle] = useState('Car AI Retail Partner Agreement');
  const [agNotes, setAgNotes] = useState('');
  const [agAttrDays, setAgAttrDays] = useState(30);
  const [agHoldDays, setAgHoldDays] = useState(14);
  const [agMinPayoutGbp, setAgMinPayoutGbp] = useState('25.00');
  const [agFirstOnly, setAgFirstOnly] = useState(false);
  const [agDefaultCommType, setAgDefaultCommType] =
    useState<PartnerCommissionType>('fixed_per_package');
  const [agDefaultCommInput, setAgDefaultCommInput] = useState('3.00');
  const [agDefaultDiscType, setAgDefaultDiscType] = useState<PartnerDiscountType>('percent_bps');
  const [agDefaultDiscInput, setAgDefaultDiscInput] = useState('10');
  const [pkgCommInputs, setPkgCommInputs] = useState<
    Record<RetailPartnerPackageId, { type: PartnerCommissionType; value: string; discType: PartnerDiscountType; discValue: string }>
  >({
    single_check: { type: 'fixed_per_package', value: '3.00', discType: 'percent_bps', discValue: '10' },
    bundle_2: { type: 'fixed_per_package', value: '5.00', discType: 'percent_bps', discValue: '10' },
    bundle_3: { type: 'fixed_per_package', value: '7.00', discType: 'percent_bps', discValue: '10' },
  });

  // Campaign editor state
  const [campName, setCampName] = useState('');
  const [campRefCode, setCampRefCode] = useState('');
  const [campPromoCode, setCampPromoCode] = useState('');
  const [campStatus, setCampStatus] = useState<PartnerCampaignStatus>('active');
  const [campDiscType, setCampDiscType] = useState<PartnerDiscountType>('percent_bps');
  const [campDiscInput, setCampDiscInput] = useState('10');
  const [campMaxRedemptions, setCampMaxRedemptions] = useState('');
  const [campExpiresAt, setCampExpiresAt] = useState('');
  const [campFirstOnly, setCampFirstOnly] = useState(false);
  const [campSponsorshipGbp, setCampSponsorshipGbp] = useState('0');
  const [campSponsorshipBasis, setCampSponsorshipBasis] = useState<'actual' | 'estimated'>('actual');
  const [campSyncStripe, setCampSyncStripe] = useState(false);
  const [campPackages, setCampPackages] = useState<Record<RetailPartnerPackageId, boolean>>({
    single_check: true,
    bundle_2: true,
    bundle_3: true,
  });

  // Calculator & settings state
  const [simResults, setSimResults] = useState<PackageProfitabilitySimulation[]>([]);
  const [simLoading, setSimLoading] = useState(false);
  const [settingsForm, setSettingsForm] = useState<PartnerAdminSettings | null>(null);

  // Manual payout form
  const [payoutCreatorId, setPayoutCreatorId] = useState('');
  const [payoutRef, setPayoutRef] = useState('');
  const [payoutMethod, setPayoutMethod] = useState('bank_transfer');
  const [payoutNotes, setPayoutNotes] = useState('');

  usePageMeta({
    title: 'Partner & Marketing Analytics Admin — Car AI',
    description: 'Administrator partner approvals, commercial terms, settlements, and profitability.',
    canonicalPath: '/admin/partners',
    noIndex: true,
  });

  const parseRuleValueToRaw = (type: PartnerCommissionType | PartnerDiscountType, input: string): number => {
    const num = Number.parseFloat(input);
    if (!Number.isFinite(num) || num < 0) return 0;
    if (type === 'none') return 0;
    // percent_net_revenue and percent_bps are stored in basis points (10% = 1000)
    // fixed_* are stored in pence (£3.00 = 300)
    return Math.round(num * 100);
  };

  const loadAll = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    setError(null);
    try {
      const [ov, appsRes, creatorsRes] = await Promise.all([
        callPartnerAdmin<PartnerAdminOverview>({
          action: 'overview',
          ...(fromDate ? { fromDate: `${fromDate}T00:00:00Z` } : {}),
          ...(toDate ? { toDate: `${toDate}T23:59:59Z` } : {}),
          ...(filterCreatorId ? { creatorId: filterCreatorId } : {}),
          ...(filterPlatform ? { platform: filterPlatform } : {}),
          ...(filterPackageId ? { packageId: filterPackageId } : {}),
        }),
        callPartnerAdmin<{ success: boolean; applications: PartnerApplicationRow[] }>({
          action: 'list_applications',
          ...(appStatusFilter ? { statusFilter: appStatusFilter } : {}),
        }),
        callPartnerAdmin<{
          success: boolean;
          creators: PartnerCreatorRow[];
          agreements: PartnerAgreementRecord[];
          campaigns: PartnerCampaignWithStats[];
        }>({ action: 'list_creators' }),
      ]);

      setOverview(ov);
      setSettingsForm(ov.settings);
      setApplications(appsRes.applications ?? []);
      setCreators(creatorsRes.creators ?? []);
      setAgreements(creatorsRes.agreements ?? []);
      setCampaigns(creatorsRes.campaigns ?? []);
      if (!selectedCreatorId && creatorsRes.creators?.[0]?.id) {
        setSelectedCreatorId(creatorsRes.creators[0].id);
      }
      if (!payoutCreatorId && creatorsRes.creators?.[0]?.id) {
        setPayoutCreatorId(creatorsRes.creators[0].id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load Partner Admin data.');
    } finally {
      setLoading(false);
    }
  }, [
    user,
    fromDate,
    toDate,
    filterCreatorId,
    filterPlatform,
    filterPackageId,
    appStatusFilter,
    selectedCreatorId,
    payoutCreatorId,
  ]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleReviewApplication = async (
    applicationId: string,
    newStatus: PartnerApplicationStatus,
  ) => {
    setError(null);
    setNotice(null);
    try {
      await callPartnerAdmin({
        action: 'review_application',
        applicationId,
        newStatus,
        internalNotes: appNotesMap[applicationId] || undefined,
      });
      setNotice(`Application updated to "${newStatus.replace('_', ' ')}".`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update application.');
    }
  };

  const handleInviteCreator = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    try {
      await callPartnerAdmin({
        action: 'invite_creator',
        fullName: inviteName,
        displayName: inviteDisplay || inviteName,
        email: inviteEmail,
        primaryPlatform: invitePlatform,
        internalNotes: inviteNotes,
      });
      setInviteName('');
      setInviteDisplay('');
      setInviteEmail('');
      setInviteNotes('');
      setNotice(
        'Creator invited in pending_agreement status. Configure their commercial agreement below.',
      );
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to invite creator.');
    }
  };

  const handleSaveAgreement = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedCreatorId) return;
    setError(null);
    setNotice(null);

    const packageRules: Record<string, PackageCommercialRule> = {};
    for (const pkgId of RETAIL_PACKAGES) {
      const cfg = pkgCommInputs[pkgId];
      packageRules[pkgId] = {
        eligible: true,
        commissionType: cfg.type,
        commissionValue: parseRuleValueToRaw(cfg.type, cfg.value),
        discountType: cfg.discType,
        discountValue: parseRuleValueToRaw(cfg.discType, cfg.discValue),
      };
    }

    try {
      await callPartnerAdmin({
        action: 'save_agreement',
        creatorId: selectedCreatorId,
        title: agTitle,
        summaryNotes: agNotes,
        attributionWindowDays: agAttrDays,
        holdingPeriodDays: agHoldDays,
        minimumPayoutPence: Math.round((Number.parseFloat(agMinPayoutGbp) || 25) * 100),
        firstPurchaseOnly: agFirstOnly,
        allowRepeatPurchases: !agFirstOnly,
        defaultCommissionType: agDefaultCommType,
        defaultCommissionValue: parseRuleValueToRaw(agDefaultCommType, agDefaultCommInput),
        defaultDiscountType: agDefaultDiscType,
        defaultDiscountValue: parseRuleValueToRaw(agDefaultDiscType, agDefaultDiscInput),
        packageRules,
      });
      setNotice(
        'New commercial agreement version issued. The creator must accept it in their Partner Portal before it activates.',
      );
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save commercial agreement.');
    }
  };

  const handleSaveCampaign = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedCreatorId) return;
    setError(null);
    setNotice(null);

    const eligiblePackages = RETAIL_PACKAGES.filter((p) => campPackages[p]);
    try {
      const res = await callPartnerAdmin<{ stripeSyncNote?: string | null }>({
        action: 'save_campaign',
        creatorId: selectedCreatorId,
        name: campName,
        referralCode: campRefCode,
        promoCode: campPromoCode.trim() || null,
        campaignStatus: campStatus,
        eligiblePackages,
        discountType: campDiscType,
        discountValue: parseRuleValueToRaw(campDiscType, campDiscInput),
        maxRedemptions: campMaxRedemptions ? Number.parseInt(campMaxRedemptions, 10) : null,
        expiresAt: campExpiresAt ? `${campExpiresAt}T23:59:59Z` : null,
        firstPurchaseOnly: campFirstOnly,
        sponsorshipSpendPence: Math.round((Number.parseFloat(campSponsorshipGbp) || 0) * 100),
        sponsorshipCostBasis: campSponsorshipBasis,
        syncToStripe: campSyncStripe,
      });
      setCampName('');
      setCampRefCode('');
      setCampPromoCode('');
      setNotice(
        res.stripeSyncNote
          ? `Campaign saved. Stripe sync note: ${res.stripeSyncNote}`
          : 'Campaign saved successfully.',
      );
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save campaign.');
    }
  };

  const handleSimulateProfitability = async () => {
    setSimLoading(true);
    setError(null);
    try {
      const res = await callPartnerAdmin<{
        results: PackageProfitabilitySimulation[];
      }>({
        action: 'simulate_profitability',
        proposedPackages: RETAIL_PACKAGES.map((pkgId) => ({
          packageId: pkgId,
          discountType: pkgCommInputs[pkgId].discType,
          discountValue: parseRuleValueToRaw(
            pkgCommInputs[pkgId].discType,
            pkgCommInputs[pkgId].discValue,
          ),
          commissionType: pkgCommInputs[pkgId].type,
          commissionValue: parseRuleValueToRaw(
            pkgCommInputs[pkgId].type,
            pkgCommInputs[pkgId].value,
          ),
        })),
      });
      setSimResults(res.results ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Profitability simulation failed.');
    } finally {
      setSimLoading(false);
    }
  };

  const handleSaveSettings = async (e: FormEvent) => {
    e.preventDefault();
    if (!settingsForm) return;
    setError(null);
    setNotice(null);
    try {
      await callPartnerAdmin({
        action: 'update_settings',
        minContributionMarginBps: settingsForm.minContributionMarginBps,
        vatRateBps: settingsForm.vatRateBps,
        holdingPeriodDays: settingsForm.holdingPeriodDays,
        minimumPayoutPence: settingsForm.minimumPayoutPence,
        estSupplierCostPerCreditPence: settingsForm.supplierCostPerCreditPence,
        estAiCostPerCreditPence: settingsForm.aiCostPerCreditPence,
        estPaymentFeeBps: settingsForm.paymentFeeBps,
        estPaymentFeeFixedPence: settingsForm.paymentFeeFixedPence,
      });
      setNotice('Programme margin & cost assumptions updated.');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update programme settings.');
    }
  };

  const handleExportCsv = async (exportKind: 'ledger' | 'payouts') => {
    try {
      const res = await callPartnerAdmin<{ filename: string; csv: string }>({
        action: 'export_csv',
        exportKind,
        ...(fromDate ? { fromDate: `${fromDate}T00:00:00Z` } : {}),
        ...(toDate ? { toDate: `${toDate}T23:59:59Z` } : {}),
        ...(filterCreatorId ? { creatorId: filterCreatorId } : {}),
      });
      downloadCsvFile(res.filename, res.csv);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'CSV export failed.');
    }
  };

  const handleUpdateLedgerStatus = async (ledgerId: string, ledgerStatus: PartnerLedgerStatus) => {
    setError(null);
    try {
      await callPartnerAdmin({ action: 'update_ledger_status', ledgerId, ledgerStatus });
      setNotice(`Commission row updated to "${ledgerStatus}".`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update ledger row.');
    }
  };

  const handleRecordPayout = async (e: FormEvent) => {
    e.preventDefault();
    if (!payoutCreatorId) return;
    setError(null);
    setNotice(null);
    try {
      const res = await callPartnerAdmin<{
        statementNumber: string;
        totalCommissionPence: number;
        ledgerCount: number;
      }>({
        action: 'record_payout',
        creatorId: payoutCreatorId,
        paymentReference: payoutRef,
        paymentMethod: payoutMethod,
        notes: payoutNotes,
      });
      setPayoutRef('');
      setPayoutNotes('');
      setNotice(
        `Settlement ${res.statementNumber} recorded: ${formatGbp(res.totalCommissionPence)} across ${res.ledgerCount} qualifying sales.`,
      );
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not record manual payout.');
    }
  };

  if (authLoading) {
    return (
      <SiteLayout>
        <div className="flex min-h-[50vh] items-center justify-center gap-2 text-sm text-slate-600">
          <Loader2 className="h-4 w-4 animate-spin text-[#0057FF]" />
          <span>Checking admin session…</span>
        </div>
      </SiteLayout>
    );
  }

  if (!user) {
    return (
      <SiteLayout>
        <section className="bg-[#F4F7FC] py-14">
          <div className="mx-auto max-w-md px-4">
            <h1 className="mb-4 text-center font-display text-2xl font-extrabold text-slate-950">
              Partner &amp; Marketing Admin Sign-In
            </h1>
            <div className="overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-xs">
              <AuthScreen />
            </div>
          </div>
        </section>
      </SiteLayout>
    );
  }

  const selectedCreator = creators.find((c) => c.id === selectedCreatorId) ?? null;
  const selectedCreatorAgreements = agreements.filter((a) => a.creator_id === selectedCreatorId);
  const selectedCreatorCampaigns = campaigns.filter((c) => c.creator_id === selectedCreatorId);

  return (
    <SiteLayout>
      <section className="bg-[#F4F7FC] py-10">
        <div className="mx-auto max-w-7xl space-y-6 px-4 sm:px-6 lg:px-8">
          {/* Header */}
          <div className="flex flex-col justify-between gap-4 rounded-3xl border border-slate-200 bg-white p-6 shadow-xs sm:flex-row sm:items-center">
            <div>
              <div className="flex items-center gap-2">
                <ShieldCheck className="h-4 w-4 text-[#0057FF]" />
                <span className="text-xs font-extrabold uppercase tracking-wider text-[#0057FF]">
                  Admin · Retail Partner Programme &amp; Marketing Analytics
                </span>
              </div>
              <h1 className="mt-1 font-display text-2xl font-extrabold text-slate-950 sm:text-3xl">
                Creator Partnerships &amp; Profitability
              </h1>
              <p className="mt-1 text-xs text-slate-500">
                Retail consumer reports only · B2B Trade &amp; DealShield excluded ·{' '}
                <Link to="/admin/trade" className="font-semibold text-[#0057FF] hover:underline">
                  Switch to Trade Admin →
                </Link>
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => void handleExportCsv('ledger')}
                className="inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 text-xs font-bold text-slate-700 hover:bg-slate-50"
              >
                <Download className="h-3.5 w-3.5" />
                <span>Export Ledger CSV</span>
              </button>
              <button
                type="button"
                onClick={() => void loadAll()}
                disabled={loading}
                className="inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-xl bg-[#0057FF] px-4 text-xs font-bold text-white hover:bg-[#0046D5]"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
                <span>Refresh</span>
              </button>
            </div>
          </div>

          {error && (
            <div className="flex items-start gap-2 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-900">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {notice && (
            <div className="flex items-start gap-2 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-950">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700" />
              <span>{notice}</span>
            </div>
          )}

          {/* Navigation tabs */}
          <div className="flex gap-2 overflow-x-auto pb-1">
            {(
              [
                { id: 'analytics', label: 'Analytics & Funnel', icon: BarChart3 },
                {
                  id: 'applications',
                  label: `Applications (${overview?.counts.pendingApplications ?? 0})`,
                  icon: UserPlus,
                },
                {
                  id: 'creators',
                  label: `Creators & Terms (${overview?.counts.totalCreators ?? creators.length})`,
                  icon: Users,
                },
                { id: 'calculator', label: 'Profitability Calculator', icon: Calculator },
                { id: 'settlements', label: 'Ledger & Settlements', icon: Wallet },
              ] as Array<{ id: AdminTab; label: string; icon: typeof BarChart3 }>
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setActiveTab(t.id)}
                className={`inline-flex shrink-0 cursor-pointer items-center gap-2 rounded-xl px-4 py-2.5 text-xs font-extrabold transition-colors ${
                  activeTab === t.id
                    ? 'bg-[#0057FF] text-white shadow-xs'
                    : 'border border-slate-200 bg-white text-slate-700 hover:border-[#0057FF]/40 hover:text-[#0057FF]'
                }`}
              >
                <t.icon className="h-4 w-4" />
                <span>{t.label}</span>
              </button>
            ))}
          </div>

          {/* =============================================================== */}
          {/* TAB 1: ANALYTICS & FUNNEL                                       */}
          {/* =============================================================== */}
          {activeTab === 'analytics' && overview && (
            <div className="space-y-6">
              {/* Filters */}
              <div className="grid gap-3 rounded-3xl border border-slate-200 bg-white p-5 sm:grid-cols-2 lg:grid-cols-6">
                <div>
                  <label className="block text-[11px] font-bold uppercase text-slate-500">From</label>
                  <input
                    type="date"
                    value={fromDate}
                    onChange={(e) => setFromDate(e.target.value)}
                    className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2.5 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold uppercase text-slate-500">To</label>
                  <input
                    type="date"
                    value={toDate}
                    onChange={(e) => setToDate(e.target.value)}
                    className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2.5 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold uppercase text-slate-500">Creator</label>
                  <select
                    value={filterCreatorId}
                    onChange={(e) => setFilterCreatorId(e.target.value)}
                    className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2.5 text-xs"
                  >
                    <option value="">All creators</option>
                    {creators.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.display_name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-bold uppercase text-slate-500">Platform</label>
                  <input
                    type="text"
                    placeholder="e.g. YouTube"
                    value={filterPlatform}
                    onChange={(e) => setFilterPlatform(e.target.value)}
                    className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2.5 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold uppercase text-slate-500">Product</label>
                  <select
                    value={filterPackageId}
                    onChange={(e) => setFilterPackageId(e.target.value)}
                    className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2.5 text-xs"
                  >
                    <option value="">All retail packages</option>
                    <option value="single_check">Check 1 Car</option>
                    <option value="bundle_2">Check 2 Cars</option>
                    <option value="bundle_3">Check 3 Cars</option>
                  </select>
                </div>
                <div className="flex items-end">
                  <button
                    type="button"
                    onClick={() => void loadAll()}
                    className="h-9 w-full cursor-pointer rounded-lg bg-slate-950 text-xs font-bold text-white hover:bg-slate-800"
                  >
                    Apply filters
                  </button>
                </div>
              </div>

              {/* 6-Stage Acquisition Funnel */}
              <div className="rounded-3xl border border-slate-200 bg-white p-6">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="font-display text-lg font-extrabold text-slate-950">
                    Acquisition funnel
                  </h2>
                  <span className="rounded-full bg-[#EEF4FF] px-3 py-1 text-xs font-extrabold text-[#0057FF]">
                    Visit → Purchase CVR: {overview.funnel.visitToPurchasePct}%
                  </span>
                </div>
                <div className="mt-4 grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
                  {[
                    { label: 'Referral visits', val: overview.funnel.visits },
                    { label: 'Free checks', val: overview.funnel.freeChecks },
                    { label: 'Registrations', val: overview.funnel.registrations },
                    { label: 'Checkouts started', val: overview.funnel.checkoutsStarted },
                    { label: 'Verified purchases', val: overview.financials.completedSales },
                    { label: 'Reports delivered', val: overview.funnel.reportsDelivered },
                  ].map((s) => (
                    <div key={s.label} className="rounded-2xl border border-slate-200 bg-[#F9FBFF] p-4">
                      <p className="text-[11px] font-bold uppercase text-slate-500">{s.label}</p>
                      <p className="mt-1 font-display text-2xl font-extrabold text-slate-950">
                        {s.val.toLocaleString()}
                      </p>
                    </div>
                  ))}
                </div>
              </div>

              {/* Financial & Profitability Metrics */}
              <div className="rounded-3xl border border-slate-200 bg-white p-6">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="font-display text-lg font-extrabold text-slate-950">
                    Revenue, costs &amp; marketing profitability
                  </h2>
                  <span className="text-xs text-slate-500">
                    {overview.financials.costBasisNote}
                  </span>
                </div>
                <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                  {[
                    {
                      label: 'Gross retail revenue',
                      val: formatGbp(overview.financials.grossRevenuePence),
                      sub: `Discounts: -${formatGbp(overview.financials.totalDiscountsPence)}`,
                    },
                    {
                      label: 'Net revenue (ex-VAT)',
                      val: formatGbp(overview.financials.netExVatPence),
                      sub: `Refunds: ${formatGbp(overview.financials.refundsPence)} · Disputes: ${overview.financials.disputedCount}`,
                    },
                    {
                      label: 'Commission expenditure',
                      val: formatGbp(overview.financials.totalCommissionPence),
                      sub: `Liability: ${formatGbp(overview.financials.outstandingLiabilityPence)} · Paid: ${formatGbp(overview.financials.paidCommissionPence)}`,
                    },
                    {
                      label: 'Contribution profit',
                      val: formatGbp(overview.financials.contributionProfitPence),
                      sub: `ROMI: ${overview.financials.returnOnMarketingPct !== null ? `${overview.financials.returnOnMarketingPct}%` : 'N/A'} · CAC: ${formatGbp(overview.financials.cacPence)}`,
                    },
                    {
                      label: 'Supplier data costs (est.)',
                      val: formatGbp(overview.financials.supplierCostPence),
                      sub: 'One Auto / Experian / SalvageGuide',
                    },
                    {
                      label: 'AI processing costs (est.)',
                      val: formatGbp(overview.financials.aiCostPence),
                      sub: 'Gemini analysis & web enrichment',
                    },
                    {
                      label: 'Payment processing (est.)',
                      val: formatGbp(overview.financials.paymentFeePence),
                      sub: 'Stripe UK card fees',
                    },
                    {
                      label: 'Sponsorship expenditure',
                      val: formatGbp(overview.financials.sponsorshipSpendPence),
                      sub: 'Campaign fixed fees (actual/est.)',
                    },
                  ].map((m) => (
                    <div key={m.label} className="rounded-2xl border border-slate-200 bg-[#F9FBFF] p-4">
                      <p className="text-[11px] font-bold uppercase text-slate-500">{m.label}</p>
                      <p className="mt-1 font-display text-2xl font-extrabold text-slate-950">
                        {m.val}
                      </p>
                      <p className="mt-1 text-[11px] text-slate-500">{m.sub}</p>
                    </div>
                  ))}
                </div>
              </div>

              {/* Breakdowns */}
              <div className="grid gap-6 lg:grid-cols-3">
                <div className="rounded-3xl border border-slate-200 bg-white p-5">
                  <h3 className="font-display text-base font-extrabold text-slate-950">By Creator</h3>
                  <div className="mt-3 space-y-2 text-xs">
                    {overview.breakdowns.byCreator.length === 0 ? (
                      <p className="text-slate-500">No attributed sales yet.</p>
                    ) : (
                      overview.breakdowns.byCreator.map((r) => (
                        <div key={r.id} className="flex justify-between border-b border-slate-100 py-2">
                          <div>
                            <p className="font-bold text-slate-900">{r.name}</p>
                            <p className="text-slate-500">
                              {r.platform} · {r.sales} sales
                            </p>
                          </div>
                          <div className="text-right">
                            <p className="font-bold text-slate-900">{formatGbp(r.netExVatPence)}</p>
                            <p className="text-emerald-700">
                              Profit {formatGbp(r.contributionPence)}
                            </p>
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </div>

                <div className="rounded-3xl border border-slate-200 bg-white p-5">
                  <h3 className="font-display text-base font-extrabold text-slate-950">
                    By Social Platform
                  </h3>
                  <div className="mt-3 space-y-2 text-xs">
                    {overview.breakdowns.byPlatform.length === 0 ? (
                      <p className="text-slate-500">No platform traffic yet.</p>
                    ) : (
                      overview.breakdowns.byPlatform.map((p) => (
                        <div
                          key={p.platform}
                          className="flex justify-between border-b border-slate-100 py-2"
                        >
                          <div>
                            <p className="font-bold text-slate-900">{p.platform}</p>
                            <p className="text-slate-500">
                              {p.visits} visits · {p.sales} sales
                            </p>
                          </div>
                          <div className="text-right">
                            <p className="font-bold text-slate-900">{formatGbp(p.netExVatPence)}</p>
                            <p className="text-slate-500">Comm {formatGbp(p.commissionPence)}</p>
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </div>

                <div className="rounded-3xl border border-slate-200 bg-white p-5">
                  <h3 className="font-display text-base font-extrabold text-slate-950">
                    By Retail Package
                  </h3>
                  <div className="mt-3 space-y-2 text-xs">
                    {overview.breakdowns.byPackage.length === 0 ? (
                      <p className="text-slate-500">No retail package sales yet.</p>
                    ) : (
                      overview.breakdowns.byPackage.map((p) => (
                        <div
                          key={p.packageId}
                          className="flex justify-between border-b border-slate-100 py-2"
                        >
                          <div>
                            <p className="font-bold text-slate-900">
                              {formatPackageLabel(p.packageId)}
                            </p>
                            <p className="text-slate-500">
                              {p.sales} orders · {p.credits} credits
                            </p>
                          </div>
                          <div className="text-right">
                            <p className="font-bold text-slate-900">{formatGbp(p.netExVatPence)}</p>
                            <p className="text-slate-500">Comm {formatGbp(p.commissionPence)}</p>
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* =============================================================== */}
          {/* TAB 2: APPLICATIONS & MANUAL INVITES                            */}
          {/* =============================================================== */}
          {activeTab === 'applications' && (
            <div className="grid gap-6 lg:grid-cols-3">
              <div className="space-y-4 lg:col-span-2">
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-200 bg-white px-5 py-3.5">
                  <h2 className="font-display text-base font-extrabold text-slate-950">
                    Partner Applications Queue
                  </h2>
                  <select
                    value={appStatusFilter}
                    onChange={(e) => setAppStatusFilter(e.target.value)}
                    className="h-9 rounded-lg border border-slate-300 px-3 text-xs"
                  >
                    <option value="">All statuses</option>
                    <option value="submitted">Submitted</option>
                    <option value="under_review">Under review</option>
                    <option value="approved">Approved</option>
                    <option value="rejected">Rejected</option>
                    <option value="suspended">Suspended</option>
                    <option value="withdrawn">Withdrawn</option>
                  </select>
                </div>

                {applications.length === 0 ? (
                  <div className="rounded-3xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
                    No applications match this filter.
                  </div>
                ) : (
                  applications.map((app) => (
                    <div
                      key={app.id}
                      className="rounded-3xl border border-slate-200 bg-white p-5 shadow-xs"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <h3 className="font-display text-lg font-extrabold text-slate-950">
                            {app.creator_name}{' '}
                            <span className="text-sm font-medium text-slate-500">
                              ({app.full_name})
                            </span>
                          </h3>
                          <p className="text-xs text-slate-600">
                            {app.email} · {app.primary_platform} · {app.audience_size} ·{' '}
                            {app.content_category} · {app.country}
                          </p>
                        </div>
                        <span className="rounded-full bg-[#EEF4FF] px-3 py-1 text-[11px] font-extrabold uppercase text-[#0057FF]">
                          {app.status.replace('_', ' ')}
                        </span>
                      </div>
                      <p className="mt-3 text-xs leading-relaxed text-slate-700">
                        {app.proposed_collaboration}
                      </p>
                      {(app.social_urls?.length > 0 || app.website_url) && (
                        <div className="mt-2 flex flex-wrap gap-2 text-[11px] text-[#0057FF]">
                          {app.website_url && (
                            <a href={app.website_url} target="_blank" rel="noreferrer" className="underline">
                              {app.website_url}
                            </a>
                          )}
                          {app.social_urls?.map((u) => (
                            <a key={u} href={u} target="_blank" rel="noreferrer" className="underline">
                              {u}
                            </a>
                          ))}
                        </div>
                      )}
                      <div className="mt-4 flex flex-col gap-2 sm:flex-row">
                        <input
                          type="text"
                          placeholder="Internal review notes…"
                          value={appNotesMap[app.id] ?? app.internal_notes ?? ''}
                          onChange={(e) =>
                            setAppNotesMap((prev) => ({ ...prev, [app.id]: e.target.value }))
                          }
                          className="h-9 flex-1 rounded-lg border border-slate-300 px-3 text-xs"
                        />
                        <div className="flex flex-wrap gap-1.5">
                          <button
                            type="button"
                            onClick={() => void handleReviewApplication(app.id, 'under_review')}
                            className="cursor-pointer rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50"
                          >
                            Review
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleReviewApplication(app.id, 'approved')}
                            className="cursor-pointer rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-700"
                          >
                            Approve
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleReviewApplication(app.id, 'rejected')}
                            className="cursor-pointer rounded-lg bg-rose-600 px-2.5 py-1.5 text-xs font-bold text-white hover:bg-rose-700"
                          >
                            Reject
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleReviewApplication(app.id, 'suspended')}
                            className="cursor-pointer rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-xs font-bold text-amber-900"
                          >
                            Suspend
                          </button>
                        </div>
                      </div>
                    </div>
                  ))
                )}
              </div>

              {/* Manual Creator Invite */}
              <form
                onSubmit={(e) => void handleInviteCreator(e)}
                className="h-fit space-y-3 rounded-3xl border border-slate-200 bg-white p-5 shadow-xs"
              >
                <div className="flex items-center gap-2 text-[#0057FF]">
                  <UserPlus className="h-5 w-5" />
                  <h2 className="font-display text-base font-extrabold text-slate-950">
                    Manually invite creator
                  </h2>
                </div>
                <p className="text-xs text-slate-500">
                  Creates a partner account in <code>pending_agreement</code> status. They still
                  must accept their commercial terms before codes activate.
                </p>
                <input
                  type="text"
                  required
                  placeholder="Full name"
                  value={inviteName}
                  onChange={(e) => setInviteName(e.target.value)}
                  className="h-10 w-full rounded-xl border border-slate-300 px-3 text-xs"
                />
                <input
                  type="text"
                  placeholder="Channel / display name"
                  value={inviteDisplay}
                  onChange={(e) => setInviteDisplay(e.target.value)}
                  className="h-10 w-full rounded-xl border border-slate-300 px-3 text-xs"
                />
                <input
                  type="email"
                  required
                  placeholder="Creator email"
                  value={inviteEmail}
                  onChange={(e) => setInviteEmail(e.target.value)}
                  className="h-10 w-full rounded-xl border border-slate-300 px-3 text-xs"
                />
                <input
                  type="text"
                  placeholder="Primary platform (e.g. YouTube)"
                  value={invitePlatform}
                  onChange={(e) => setInvitePlatform(e.target.value)}
                  className="h-10 w-full rounded-xl border border-slate-300 px-3 text-xs"
                />
                <textarea
                  rows={2}
                  placeholder="Internal notes"
                  value={inviteNotes}
                  onChange={(e) => setInviteNotes(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 p-2.5 text-xs"
                />
                <button
                  type="submit"
                  className="inline-flex h-10 w-full cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-[#0057FF] text-xs font-extrabold text-white hover:bg-[#0046D5]"
                >
                  <Plus className="h-4 w-4" />
                  <span>Create invited partner</span>
                </button>
              </form>
            </div>
          )}

          {/* =============================================================== */}
          {/* TAB 3: CREATORS, COMMERCIAL AGREEMENTS & CAMPAIGNS              */}
          {/* =============================================================== */}
          {activeTab === 'creators' && (
            <div className="grid gap-6 lg:grid-cols-12">
              {/* Creator selector list */}
              <div className="space-y-3 lg:col-span-4">
                <div className="rounded-3xl border border-slate-200 bg-white p-4">
                  <h2 className="font-display text-sm font-extrabold uppercase tracking-wide text-slate-500">
                    Approved &amp; Invited Creators
                  </h2>
                  <div className="mt-3 space-y-2">
                    {creators.length === 0 ? (
                      <p className="text-xs text-slate-500">
                        Approve an application or invite a creator first.
                      </p>
                    ) : (
                      creators.map((c) => (
                        <button
                          key={c.id}
                          type="button"
                          onClick={() => setSelectedCreatorId(c.id)}
                          className={`w-full cursor-pointer rounded-2xl border p-3 text-left transition-colors ${
                            c.id === selectedCreatorId
                              ? 'border-[#0057FF] bg-[#EEF4FF]'
                              : 'border-slate-200 bg-white hover:bg-slate-50'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-display text-sm font-extrabold text-slate-950">
                              {c.display_name}
                            </span>
                            <span className="rounded-full bg-white px-2 py-0.5 text-[10px] font-bold uppercase text-slate-700 ring-1 ring-slate-200">
                              {c.status.replace('_', ' ')}
                            </span>
                          </div>
                          <p className="mt-0.5 text-[11px] text-slate-600">
                            {c.email} · {c.primary_platform}
                          </p>
                          <p className="mt-1 text-[11px] font-semibold text-[#0057FF]">
                            Demo credits: {c.demo_report_credits}
                          </p>
                        </button>
                      ))
                    )}
                  </div>
                </div>
              </div>

              {/* Selected Creator Commercial Controls */}
              <div className="space-y-6 lg:col-span-8">
                {!selectedCreator ? (
                  <div className="rounded-3xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
                    Select a creator on the left to manage their commercial agreement, campaigns,
                    and demo credits.
                  </div>
                ) : (
                  <>
                    {/* Status & Demo credits bar */}
                    <div className="flex flex-wrap items-center justify-between gap-4 rounded-3xl border border-slate-200 bg-white p-5">
                      <div>
                        <h2 className="font-display text-xl font-extrabold text-slate-950">
                          {selectedCreator.display_name}
                        </h2>
                        <p className="text-xs text-slate-500">
                          {selectedCreator.email} · Status:{' '}
                          <strong>{selectedCreator.status}</strong>
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <select
                          value={selectedCreator.status}
                          onChange={(e) =>
                            void callPartnerAdmin({
                              action: 'update_creator_status',
                              creatorId: selectedCreator.id,
                              creatorStatus: e.target.value as PartnerCreatorStatus,
                            }).then(() => loadAll())
                          }
                          className="h-9 rounded-lg border border-slate-300 px-2.5 text-xs font-bold"
                        >
                          <option value="pending_agreement">Pending agreement</option>
                          <option value="active">Active</option>
                          <option value="suspended">Suspended</option>
                          <option value="withdrawn">Withdrawn</option>
                        </select>
                        <div className="flex items-center gap-1 rounded-lg border border-slate-200 bg-[#F9FBFF] p-1">
                          <input
                            type="number"
                            min={1}
                            max={50}
                            value={demoGrantCount}
                            onChange={(e) =>
                              setDemoGrantCount(Math.max(1, Number(e.target.value) || 1))
                            }
                            className="h-7 w-12 rounded border border-slate-300 bg-white px-1.5 text-center text-xs"
                          />
                          <button
                            type="button"
                            onClick={() =>
                              void callPartnerAdmin({
                                action: 'grant_demo_credits',
                                creatorId: selectedCreator.id,
                                demoCreditsDelta: demoGrantCount,
                              }).then(() => {
                                setNotice(`Granted ${demoGrantCount} demo credits.`);
                                return loadAll();
                              })
                            }
                            className="inline-flex h-7 cursor-pointer items-center gap-1 rounded bg-[#0057FF] px-2.5 text-[11px] font-bold text-white"
                          >
                            <Gift className="h-3 w-3" /> Grant demo
                          </button>
                        </div>
                      </div>
                    </div>

                    {/* Commercial Agreement Form */}
                    <form
                      onSubmit={(e) => void handleSaveAgreement(e)}
                      className="space-y-4 rounded-3xl border border-slate-200 bg-white p-6"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h3 className="font-display text-base font-extrabold text-slate-950">
                          Issue / Revise Commercial Agreement
                        </h3>
                        <span className="text-[11px] font-semibold text-amber-700">
                          Requires creator acceptance before activation
                        </span>
                      </div>

                      <div className="grid gap-3 sm:grid-cols-2">
                        <input
                          type="text"
                          value={agTitle}
                          onChange={(e) => setAgTitle(e.target.value)}
                          placeholder="Agreement title"
                          className="h-9 rounded-lg border border-slate-300 px-3 text-xs"
                        />
                        <input
                          type="text"
                          value={agNotes}
                          onChange={(e) => setAgNotes(e.target.value)}
                          placeholder="Summary notes shown to creator"
                          className="h-9 rounded-lg border border-slate-300 px-3 text-xs"
                        />
                      </div>

                      <div className="grid gap-3 sm:grid-cols-4">
                        <div>
                          <label className="text-[11px] font-bold text-slate-500">
                            Attribution (days)
                          </label>
                          <input
                            type="number"
                            value={agAttrDays}
                            onChange={(e) => setAgAttrDays(Number(e.target.value) || 30)}
                            className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2.5 text-xs"
                          />
                        </div>
                        <div>
                          <label className="text-[11px] font-bold text-slate-500">
                            Holding period (days)
                          </label>
                          <input
                            type="number"
                            value={agHoldDays}
                            onChange={(e) => setAgHoldDays(Number(e.target.value) || 14)}
                            className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2.5 text-xs"
                          />
                        </div>
                        <div>
                          <label className="text-[11px] font-bold text-slate-500">
                            Min payout (£)
                          </label>
                          <input
                            type="text"
                            value={agMinPayoutGbp}
                            onChange={(e) => setAgMinPayoutGbp(e.target.value)}
                            className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2.5 text-xs"
                          />
                        </div>
                        <label className="flex cursor-pointer items-center gap-2 pt-5 text-xs font-semibold text-slate-700">
                          <input
                            type="checkbox"
                            checked={agFirstOnly}
                            onChange={(e) => setAgFirstOnly(e.target.checked)}
                          />
                          First retail purchase only
                        </label>
                      </div>

                      {/* Default fallback rules */}
                      <div className="grid gap-3 rounded-2xl border border-slate-200 bg-[#F9FBFF] p-3.5 sm:grid-cols-4">
                        <div>
                          <label className="text-[10px] font-bold uppercase text-slate-500">
                            Default commission type
                          </label>
                          <select
                            value={agDefaultCommType}
                            onChange={(e) =>
                              setAgDefaultCommType(e.target.value as PartnerCommissionType)
                            }
                            className="mt-1 h-9 w-full rounded-lg border border-slate-300 bg-white px-2 text-xs"
                          >
                            <option value="fixed_per_package">Fixed £ / package</option>
                            <option value="fixed_per_credit">Fixed £ / credit</option>
                            <option value="percent_net_revenue">% of net ex-VAT</option>
                          </select>
                        </div>
                        <div>
                          <label className="text-[10px] font-bold uppercase text-slate-500">
                            Default value (£ or %)
                          </label>
                          <input
                            type="text"
                            value={agDefaultCommInput}
                            onChange={(e) => setAgDefaultCommInput(e.target.value)}
                            className="mt-1 h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs"
                          />
                        </div>
                        <div>
                          <label className="text-[10px] font-bold uppercase text-slate-500">
                            Default discount type
                          </label>
                          <select
                            value={agDefaultDiscType}
                            onChange={(e) =>
                              setAgDefaultDiscType(e.target.value as PartnerDiscountType)
                            }
                            className="mt-1 h-9 w-full rounded-lg border border-slate-300 bg-white px-2 text-xs"
                          >
                            <option value="none">None</option>
                            <option value="percent_bps">Percentage (%)</option>
                            <option value="fixed_pence">Fixed (£)</option>
                          </select>
                        </div>
                        <div>
                          <label className="text-[10px] font-bold uppercase text-slate-500">
                            Discount (£ or %)
                          </label>
                          <input
                            type="text"
                            value={agDefaultDiscInput}
                            onChange={(e) => setAgDefaultDiscInput(e.target.value)}
                            className="mt-1 h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs"
                          />
                        </div>
                      </div>

                      {/* Per-package overrides */}
                      <div className="space-y-2">
                        <p className="text-xs font-bold text-slate-700">
                          Per-package retail commercial rules (configurable per package):
                        </p>
                        {RETAIL_PACKAGES.map((pkgId) => (
                          <div
                            key={pkgId}
                            className="grid items-center gap-2 rounded-xl border border-slate-200 p-2.5 text-xs sm:grid-cols-5"
                          >
                            <span className="font-bold text-slate-900">
                              {formatPackageLabel(pkgId)}
                            </span>
                            <select
                              value={pkgCommInputs[pkgId].type}
                              onChange={(e) =>
                                setPkgCommInputs((prev) => ({
                                  ...prev,
                                  [pkgId]: {
                                    ...prev[pkgId],
                                    type: e.target.value as PartnerCommissionType,
                                  },
                                }))
                              }
                              className="h-8 rounded border border-slate-300 px-2 text-xs"
                            >
                              <option value="fixed_per_package">Fixed £ / pack</option>
                              <option value="fixed_per_credit">Fixed £ / credit</option>
                              <option value="percent_net_revenue">% net ex-VAT</option>
                            </select>
                            <input
                              type="text"
                              value={pkgCommInputs[pkgId].value}
                              onChange={(e) =>
                                setPkgCommInputs((prev) => ({
                                  ...prev,
                                  [pkgId]: { ...prev[pkgId], value: e.target.value },
                                }))
                              }
                              placeholder="£ or %"
                              className="h-8 rounded border border-slate-300 px-2 text-xs"
                            />
                            <select
                              value={pkgCommInputs[pkgId].discType}
                              onChange={(e) =>
                                setPkgCommInputs((prev) => ({
                                  ...prev,
                                  [pkgId]: {
                                    ...prev[pkgId],
                                    discType: e.target.value as PartnerDiscountType,
                                  },
                                }))
                              }
                              className="h-8 rounded border border-slate-300 px-2 text-xs"
                            >
                              <option value="none">No discount</option>
                              <option value="percent_bps">% off</option>
                              <option value="fixed_pence">£ off</option>
                            </select>
                            <input
                              type="text"
                              value={pkgCommInputs[pkgId].discValue}
                              onChange={(e) =>
                                setPkgCommInputs((prev) => ({
                                  ...prev,
                                  [pkgId]: { ...prev[pkgId], discValue: e.target.value },
                                }))
                              }
                              placeholder="Disc £ / %"
                              className="h-8 rounded border border-slate-300 px-2 text-xs"
                            />
                          </div>
                        ))}
                      </div>

                      <button
                        type="submit"
                        className="inline-flex h-10 cursor-pointer items-center gap-2 rounded-xl bg-slate-950 px-5 text-xs font-extrabold text-white hover:bg-slate-800"
                      >
                        <span>Issue agreement version for creator acceptance</span>
                      </button>

                      {selectedCreatorAgreements.length > 0 && (
                        <div className="mt-3 space-y-1.5 border-t border-slate-100 pt-3 text-xs">
                          <p className="font-bold text-slate-600">Agreement history:</p>
                          {selectedCreatorAgreements.map((a) => (
                            <div key={a.id} className="flex justify-between text-slate-600">
                              <span>
                                v{a.version} — {a.title} (
                                {formatCommissionRule(
                                  a.default_commission_type,
                                  a.default_commission_value,
                                )}
                                )
                              </span>
                              <span className="font-bold uppercase text-[#0057FF]">{a.status}</span>
                            </div>
                          ))}
                        </div>
                      )}
                    </form>

                    {/* Campaign & Promo Code Form */}
                    <form
                      onSubmit={(e) => void handleSaveCampaign(e)}
                      className="space-y-4 rounded-3xl border border-slate-200 bg-white p-6"
                    >
                      <h3 className="font-display text-base font-extrabold text-slate-950">
                        Create Campaign, Promo Code &amp; Tracking Link
                      </h3>
                      <div className="grid gap-3 sm:grid-cols-3">
                        <input
                          type="text"
                          required
                          placeholder="Campaign name (e.g. YouTube Q2)"
                          value={campName}
                          onChange={(e) => setCampName(e.target.value)}
                          className="h-9 rounded-lg border border-slate-300 px-3 text-xs"
                        />
                        <input
                          type="text"
                          required
                          placeholder="Referral code (e.g. ALEX2026)"
                          value={campRefCode}
                          onChange={(e) => setCampRefCode(e.target.value.toUpperCase())}
                          className="h-9 rounded-lg border border-slate-300 px-3 font-mono text-xs"
                        />
                        <input
                          type="text"
                          placeholder="Checkout promo code (optional)"
                          value={campPromoCode}
                          onChange={(e) => setCampPromoCode(e.target.value.toUpperCase())}
                          className="h-9 rounded-lg border border-slate-300 px-3 font-mono text-xs"
                        />
                      </div>

                      <div className="grid gap-3 sm:grid-cols-4">
                        <select
                          value={campStatus}
                          onChange={(e) => setCampStatus(e.target.value as PartnerCampaignStatus)}
                          className="h-9 rounded-lg border border-slate-300 px-2.5 text-xs"
                        >
                          <option value="active">Active</option>
                          <option value="paused">Paused</option>
                          <option value="suspended">Suspended</option>
                          <option value="draft">Draft</option>
                        </select>
                        <select
                          value={campDiscType}
                          onChange={(e) => setCampDiscType(e.target.value as PartnerDiscountType)}
                          className="h-9 rounded-lg border border-slate-300 px-2.5 text-xs"
                        >
                          <option value="none">Use agreement discount</option>
                          <option value="percent_bps">Percentage (%)</option>
                          <option value="fixed_pence">Fixed (£)</option>
                        </select>
                        <input
                          type="text"
                          placeholder="Discount value (£ or %)"
                          value={campDiscInput}
                          onChange={(e) => setCampDiscInput(e.target.value)}
                          className="h-9 rounded-lg border border-slate-300 px-3 text-xs"
                        />
                        <input
                          type="number"
                          placeholder="Max redemptions"
                          value={campMaxRedemptions}
                          onChange={(e) => setCampMaxRedemptions(e.target.value)}
                          className="h-9 rounded-lg border border-slate-300 px-3 text-xs"
                        />
                      </div>

                      <div className="grid gap-3 sm:grid-cols-3">
                        <div>
                          <label className="text-[11px] font-bold text-slate-500">
                            Expiry date (optional)
                          </label>
                          <input
                            type="date"
                            value={campExpiresAt}
                            onChange={(e) => setCampExpiresAt(e.target.value)}
                            className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2.5 text-xs"
                          />
                        </div>
                        <div>
                          <label className="text-[11px] font-bold text-slate-500">
                            Sponsorship spend (£)
                          </label>
                          <input
                            type="text"
                            value={campSponsorshipGbp}
                            onChange={(e) => setCampSponsorshipGbp(e.target.value)}
                            className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2.5 text-xs"
                          />
                        </div>
                        <div>
                          <label className="text-[11px] font-bold text-slate-500">Cost basis</label>
                          <select
                            value={campSponsorshipBasis}
                            onChange={(e) =>
                              setCampSponsorshipBasis(e.target.value as 'actual' | 'estimated')
                            }
                            className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2.5 text-xs"
                          >
                            <option value="actual">Actual invoice</option>
                            <option value="estimated">Estimated</option>
                          </select>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-4 text-xs text-slate-700">
                        <span className="font-bold">Eligible retail packages:</span>
                        {RETAIL_PACKAGES.map((pkg) => (
                          <label key={pkg} className="flex cursor-pointer items-center gap-1.5">
                            <input
                              type="checkbox"
                              checked={campPackages[pkg]}
                              onChange={(e) =>
                                setCampPackages((prev) => ({ ...prev, [pkg]: e.target.checked }))
                              }
                            />
                            <span>{pkg}</span>
                          </label>
                        ))}
                        <label className="flex cursor-pointer items-center gap-1.5">
                          <input
                            type="checkbox"
                            checked={campFirstOnly}
                            onChange={(e) => setCampFirstOnly(e.target.checked)}
                          />
                          <span>First purchase only</span>
                        </label>
                        <label className="flex cursor-pointer items-center gap-1.5 font-semibold text-[#0057FF]">
                          <input
                            type="checkbox"
                            checked={campSyncStripe}
                            onChange={(e) => setCampSyncStripe(e.target.checked)}
                          />
                          <span>Sync Coupon &amp; Promo Code to Stripe</span>
                        </label>
                      </div>

                      <button
                        type="submit"
                        className="inline-flex h-10 cursor-pointer items-center gap-2 rounded-xl bg-[#0057FF] px-5 text-xs font-extrabold text-white hover:bg-[#0046D5]"
                      >
                        <Plus className="h-4 w-4" />
                        <span>Save campaign</span>
                      </button>

                      {selectedCreatorCampaigns.length > 0 && (
                        <div className="mt-4 space-y-2 border-t border-slate-100 pt-3 text-xs">
                          {selectedCreatorCampaigns.map((c) => (
                            <div
                              key={c.id}
                              className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-[#F9FBFF] px-3.5 py-2.5"
                            >
                              <div>
                                <p className="font-bold text-slate-900">
                                  {c.name} · <code>/r/{c.referral_code}</code>
                                  {c.promo_code ? ` · Promo: ${c.promo_code}` : ''}
                                </p>
                                <p className="text-slate-500">
                                  {formatDiscountRule(c.discount_type, c.discount_value)} ·
                                  Redemptions: {c.redemptions_count}
                                  {c.stripe_promotion_code_id ? ' · Synced to Stripe' : ''}
                                </p>
                              </div>
                              <span className="rounded-full bg-white px-2.5 py-0.5 font-bold uppercase text-slate-700 ring-1 ring-slate-200">
                                {c.status}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </form>
                  </>
                )}
              </div>
            </div>
          )}

          {/* =============================================================== */}
          {/* TAB 4: PROFITABILITY CALCULATOR & MARGIN SETTINGS               */}
          {/* =============================================================== */}
          {activeTab === 'calculator' && (
            <div className="grid gap-6 lg:grid-cols-3">
              <div className="space-y-4 rounded-3xl border border-slate-200 bg-white p-6 lg:col-span-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="font-display text-lg font-extrabold text-slate-950">
                      Proposed Deal Profitability Calculator
                    </h2>
                    <p className="text-xs text-slate-500">
                      Test proposed discounts and commissions across all retail packages against the
                      configured minimum contribution margin floor (
                      {((settingsForm?.minContributionMarginBps ?? 4000) / 100).toFixed(0)}%).
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={simLoading}
                    onClick={() => void handleSimulateProfitability()}
                    className="inline-flex h-10 cursor-pointer items-center gap-2 rounded-xl bg-[#0057FF] px-4 text-xs font-extrabold text-white hover:bg-[#0046D5]"
                  >
                    {simLoading ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Calculator className="h-3.5 w-3.5" />
                    )}
                    <span>Run margin check</span>
                  </button>
                </div>

                {/* Package Inputs */}
                <div className="space-y-2">
                  {RETAIL_PACKAGES.map((pkgId) => (
                    <div
                      key={pkgId}
                      className="grid items-center gap-2 rounded-xl border border-slate-200 bg-[#F9FBFF] p-3 text-xs sm:grid-cols-5"
                    >
                      <span className="font-bold text-slate-900">{formatPackageLabel(pkgId)}</span>
                      <select
                        value={pkgCommInputs[pkgId].discType}
                        onChange={(e) =>
                          setPkgCommInputs((prev) => ({
                            ...prev,
                            [pkgId]: {
                              ...prev[pkgId],
                              discType: e.target.value as PartnerDiscountType,
                            },
                          }))
                        }
                        className="h-8 rounded border border-slate-300 bg-white px-2 text-xs"
                      >
                        <option value="none">No discount</option>
                        <option value="percent_bps">Discount %</option>
                        <option value="fixed_pence">Discount £</option>
                      </select>
                      <input
                        type="text"
                        value={pkgCommInputs[pkgId].discValue}
                        onChange={(e) =>
                          setPkgCommInputs((prev) => ({
                            ...prev,
                            [pkgId]: { ...prev[pkgId], discValue: e.target.value },
                          }))
                        }
                        className="h-8 rounded border border-slate-300 bg-white px-2 text-xs"
                      />
                      <select
                        value={pkgCommInputs[pkgId].type}
                        onChange={(e) =>
                          setPkgCommInputs((prev) => ({
                            ...prev,
                            [pkgId]: {
                              ...prev[pkgId],
                              type: e.target.value as PartnerCommissionType,
                            },
                          }))
                        }
                        className="h-8 rounded border border-slate-300 bg-white px-2 text-xs"
                      >
                        <option value="fixed_per_package">Comm £ / pack</option>
                        <option value="fixed_per_credit">Comm £ / credit</option>
                        <option value="percent_net_revenue">Comm % net</option>
                      </select>
                      <input
                        type="text"
                        value={pkgCommInputs[pkgId].value}
                        onChange={(e) =>
                          setPkgCommInputs((prev) => ({
                            ...prev,
                            [pkgId]: { ...prev[pkgId], value: e.target.value },
                          }))
                        }
                        className="h-8 rounded border border-slate-300 bg-white px-2 text-xs"
                      />
                    </div>
                  ))}
                </div>

                {simResults.length > 0 && (
                  <div className="overflow-x-auto pt-2">
                    <table className="w-full min-w-[600px] text-left text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 text-slate-500">
                          <th className="py-2 pr-2">Package</th>
                          <th className="py-2 px-2">Net Paid</th>
                          <th className="py-2 px-2">Ex-VAT</th>
                          <th className="py-2 px-2">Comm.</th>
                          <th className="py-2 px-2">Data+AI+Fee</th>
                          <th className="py-2 px-2">Profit</th>
                          <th className="py-2 pl-2">Margin</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {simResults.map((r) => (
                          <tr
                            key={r.packageId}
                            className={!r.belowMarginThreshold ? '' : 'bg-rose-50/70'}
                          >
                            <td className="py-2.5 pr-2 font-bold text-slate-900">
                              {formatPackageLabel(r.packageId)}
                            </td>
                            <td className="py-2.5 px-2">{formatGbp(r.netPaidIncVatPence)}</td>
                            <td className="py-2.5 px-2">{formatGbp(r.netExVatPence)}</td>
                            <td className="py-2.5 px-2 font-semibold text-[#0057FF]">
                              {formatGbp(r.commissionPence)}
                            </td>
                            <td className="py-2.5 px-2 text-slate-600">
                              {formatGbp(r.supplierCostPence + r.aiCostPence + r.paymentFeePence)}
                            </td>
                            <td className="py-2.5 px-2 font-bold text-slate-900">
                              {formatGbp(r.contributionProfitPence)}
                            </td>
                            <td className="py-2.5 pl-2">
                              {!r.belowMarginThreshold ? (
                                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2.5 py-0.5 font-bold text-emerald-800">
                                  {r.contributionMarginPct.toFixed(1)}% OK
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 rounded-full bg-rose-100 px-2.5 py-0.5 font-bold text-rose-800">
                                  <AlertTriangle className="h-3 w-3" />
                                  {r.contributionMarginPct.toFixed(1)}% Below {r.minMarginPct}%
                                </span>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              {/* Configurable Programme Cost & Margin Settings */}
              {settingsForm && (
                <form
                  onSubmit={(e) => void handleSaveSettings(e)}
                  className="h-fit space-y-3 rounded-3xl border border-slate-200 bg-white p-5"
                >
                  <h3 className="font-display text-base font-extrabold text-slate-950">
                    Margin Floor &amp; Cost Assumptions
                  </h3>
                  <div className="grid grid-cols-2 gap-3 text-xs">
                    <div>
                      <label className="font-bold text-slate-500">Min margin (bps)</label>
                      <input
                        type="number"
                        value={settingsForm.minContributionMarginBps}
                        onChange={(e) =>
                          setSettingsForm({
                            ...settingsForm,
                            minContributionMarginBps: Number(e.target.value) || 0,
                          })
                        }
                        className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2.5"
                      />
                    </div>
                    <div>
                      <label className="font-bold text-slate-500">UK VAT (bps)</label>
                      <input
                        type="number"
                        value={settingsForm.vatRateBps}
                        onChange={(e) =>
                          setSettingsForm({
                            ...settingsForm,
                            vatRateBps: Number(e.target.value) || 0,
                          })
                        }
                        className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2.5"
                      />
                    </div>
                    <div>
                      <label className="font-bold text-slate-500">Est. supplier / credit (p)</label>
                      <input
                        type="number"
                        value={settingsForm.supplierCostPerCreditPence}
                        onChange={(e) =>
                          setSettingsForm({
                            ...settingsForm,
                            supplierCostPerCreditPence: Number(e.target.value) || 0,
                          })
                        }
                        className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2.5"
                      />
                    </div>
                    <div>
                      <label className="font-bold text-slate-500">Est. AI / credit (p)</label>
                      <input
                        type="number"
                        value={settingsForm.aiCostPerCreditPence}
                        onChange={(e) =>
                          setSettingsForm({
                            ...settingsForm,
                            aiCostPerCreditPence: Number(e.target.value) || 0,
                          })
                        }
                        className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2.5"
                      />
                    </div>
                  </div>
                  <button
                    type="submit"
                    className="h-10 w-full cursor-pointer rounded-xl bg-slate-950 text-xs font-extrabold text-white hover:bg-slate-800"
                  >
                    Save assumptions
                  </button>
                </form>
              )}
            </div>
          )}

          {/* =============================================================== */}
          {/* TAB 5: COMMISSION LEDGER & MANUAL SETTLEMENTS                   */}
          {/* =============================================================== */}
          {activeTab === 'settlements' && overview && (
            <div className="space-y-6">
              {/* Record Manual Payout */}
              <form
                onSubmit={(e) => void handleRecordPayout(e)}
                className="grid gap-3 rounded-3xl border border-slate-200 bg-white p-6 sm:grid-cols-2 lg:grid-cols-5"
              >
                <div>
                  <label className="text-[11px] font-bold uppercase text-slate-500">Creator</label>
                  <select
                    required
                    value={payoutCreatorId}
                    onChange={(e) => setPayoutCreatorId(e.target.value)}
                    className="mt-1 h-10 w-full rounded-xl border border-slate-300 px-3 text-xs"
                  >
                    <option value="">Select creator…</option>
                    {creators.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.display_name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="text-[11px] font-bold uppercase text-slate-500">
                    Bank / Payment Ref
                  </label>
                  <input
                    type="text"
                    placeholder="BACS-2026-04-001"
                    value={payoutRef}
                    onChange={(e) => setPayoutRef(e.target.value)}
                    className="mt-1 h-10 w-full rounded-xl border border-slate-300 px-3 text-xs"
                  />
                </div>
                <div>
                  <label className="text-[11px] font-bold uppercase text-slate-500">Method</label>
                  <select
                    value={payoutMethod}
                    onChange={(e) => setPayoutMethod(e.target.value)}
                    className="mt-1 h-10 w-full rounded-xl border border-slate-300 px-3 text-xs"
                  >
                    <option value="bank_transfer">UK Bank Transfer</option>
                    <option value="manual_invoice">Manual Invoice</option>
                  </select>
                </div>
                <div>
                  <label className="text-[11px] font-bold uppercase text-slate-500">Notes</label>
                  <input
                    type="text"
                    placeholder="Monthly settlement"
                    value={payoutNotes}
                    onChange={(e) => setPayoutNotes(e.target.value)}
                    className="mt-1 h-10 w-full rounded-xl border border-slate-300 px-3 text-xs"
                  />
                </div>
                <div className="flex items-end">
                  <button
                    type="submit"
                    className="h-10 w-full cursor-pointer rounded-xl bg-emerald-600 px-4 text-xs font-extrabold text-white hover:bg-emerald-700"
                  >
                    Record manual payout
                  </button>
                </div>
              </form>

              {/* Commission Ledger Table */}
              <div className="rounded-3xl border border-slate-200 bg-white p-6">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="font-display text-lg font-extrabold text-slate-950">
                    Commission Ledger ({overview.ledger.length})
                  </h2>
                  <button
                    type="button"
                    onClick={() => void handleExportCsv('payouts')}
                    className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 px-3 text-xs font-bold text-slate-700 hover:bg-slate-50"
                  >
                    <FileSpreadsheet className="h-3.5 w-3.5" />
                    <span>Export Payouts CSV</span>
                  </button>
                </div>

                {overview.ledger.length === 0 ? (
                  <p className="mt-4 text-sm text-slate-500">No commission ledger entries yet.</p>
                ) : (
                  <div className="mt-4 overflow-x-auto">
                    <table className="w-full min-w-[760px] text-left text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 text-slate-500">
                          <th className="py-2 pr-2">Date</th>
                          <th className="py-2 px-2">Creator</th>
                          <th className="py-2 px-2">Package</th>
                          <th className="py-2 px-2">Net Ex-VAT</th>
                          <th className="py-2 px-2">Commission</th>
                          <th className="py-2 px-2">Cost Basis</th>
                          <th className="py-2 px-2">Status</th>
                          <th className="py-2 pl-2">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {overview.ledger.map((row) => (
                          <tr key={row.id}>
                            <td className="py-2.5 pr-2 text-slate-600">
                              {row.created_at.slice(0, 10)}
                            </td>
                            <td className="py-2.5 px-2 font-bold text-slate-900">
                              {row.creatorName}
                            </td>
                            <td className="py-2.5 px-2">{formatPackageLabel(row.package_id)}</td>
                            <td className="py-2.5 px-2">{formatGbp(row.net_ex_vat_pence)}</td>
                            <td className="py-2.5 px-2 font-bold text-[#0057FF]">
                              {formatGbp(row.commission_pence)}
                            </td>
                            <td className="py-2.5 px-2 uppercase text-slate-500">
                              {row.cost_basis}
                            </td>
                            <td className="py-2.5 px-2 font-bold uppercase">{row.status}</td>
                            <td className="py-2.5 pl-2">
                              <div className="flex gap-1">
                                {(['approved', 'payable', 'reversed', 'disputed'] as const).map(
                                  (st) => (
                                    <button
                                      key={st}
                                      type="button"
                                      onClick={() => void handleUpdateLedgerStatus(row.id, st)}
                                      className="cursor-pointer rounded border border-slate-200 px-2 py-0.5 text-[10px] font-bold uppercase text-slate-700 hover:bg-slate-100"
                                    >
                                      {st}
                                    </button>
                                  ),
                                )}
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </section>
    </SiteLayout>
  );
};
