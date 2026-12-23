import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type FC } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Database,
  Loader2,
  Lock,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import type {
  ApiMode,
  DossierTab,
  ScanBatchItem,
  VehicleLookupResponse,
  VehicleOsintRequest,
} from '../../types/plateIntel';
import { useAuth } from '../../contexts/AuthContext';
import {
  fetchQuickTop3Checks,
  getApiConnectionInfo,
  lookupVehicle,
  searchVehicleOsint,
} from '../../lib/plateIntelApi';
import { fetchVehicleProvenance } from '../../lib/vehicleProvenance';
import { fetchVehicleSalvage } from '../../lib/vehicleSalvage';
import {
  buildEnhancedAiContextSummary,
  fetchRetailEnhancedReport,
  pollRetailServiceHistory,
} from '../../lib/retailEnhancedApi';
import { EnhancedRetailReport } from '../../components/EnhancedRetailReport';
import {
  fetchUserBillingProfile,
  startPlanUpgrade,
  type UserBillingProfile,
} from '../../lib/billing';
import { fetchCloudReports, saveCloudReportSnapshot } from '../../lib/cloudReports';
import {
  fetchCloudWatchlist,
  removeCloudWatchlistItem,
  toggleWatchlistVehicle,
  upsertCloudWatchlistItem,
  type TradeWatchlistItem,
} from '../../lib/tradeWatchlist';
import { getPlanCapabilities } from '../../lib/planAccess';
import { supabase } from '../../lib/supabaseClient';
import { formatUkVrm, isPlausibleUkVrm, normaliseVrm } from '../../lib/vrm';
import { computeUnifiedVerdict } from '../../lib/vehicleVerdict';
import type { CheckoutPlanId } from '../../lib/pricingCatalog';
import { trackPartnerFunnelEvent, type AffiliateAttribution } from '../../lib/affiliate';
import { DossierScreen } from '../../components/DossierScreen';
import { MileageChart } from '../../components/MileageChart';
import { UkPlateBadge } from '../../components/UkPlateBadge';
import { SiteLayout } from '../components/SiteLayout';
import { VrmSearchBar } from '../components/VrmSearchBar';
import { MultiCarBundleSection } from '../components/MultiCarBundleSection';
import { AuthModal } from '../components/AuthModal';
import { Link, usePageMeta, useRouter } from '../router';

const LazyPaywallModal = lazy(() =>
  import('../../components/PaywallModal').then((m) => ({ default: m.PaywallModal })),
);

function buildOsintContext(
  vehicleData: VehicleLookupResponse | null,
): VehicleOsintRequest['vehicleContext'] {
  if (!vehicleData) return undefined;
  const dvla = vehicleData.dvla;
  const dvsa = vehicleData.dvsa;
  const motTests = dvsa?.motTests ?? [];
  const latestWithOdo = motTests.find((t) => typeof t.odometerValue === 'number');
  const latestMotDate = motTests[0]?.completedDate?.slice(0, 10);
  const motLines = motTests.slice(0, 4).map((test) => {
    const date = test.completedDate.slice(0, 10);
    const odo =
      typeof test.odometerValue === 'number'
        ? `${test.odometerValue.toLocaleString()} ${test.odometerUnit ?? 'MI'}`
        : 'N/A';
    const defects =
      test.defects.length > 0
        ? test.defects
            .slice(0, 4)
            .map((d) => `[${d.type}] ${d.text}`)
            .join('; ')
        : 'No defects';
    return `${date} (${test.testResult}, ${odo}): ${defects}`;
  });

  return {
    make: dvla?.make ?? dvsa?.make,
    model: dvsa?.model,
    colour: dvla?.colour ?? dvsa?.primaryColour,
    yearOfManufacture:
      dvla?.yearOfManufacture ??
      (dvsa?.firstUsedDate
        ? Number.parseInt(dvsa.firstUsedDate.slice(0, 4), 10) || undefined
        : undefined),
    engineCapacity: dvla?.engineCapacity,
    fuelType: dvla?.fuelType ?? dvsa?.fuelType,
    currentMileage: latestWithOdo?.odometerValue,
    latestMotDate,
    motHistorySummary: motLines.length > 0 ? motLines.join(' | ') : undefined,
  };
}

function makeEmptyBatchItem(normalised: string): ScanBatchItem {
  const formatted = formatUkVrm(normalised);
  return {
    id: `web-${normalised}-${Date.now()}`,
    candidate: {
      id: `cand-${normalised}`,
      rawText: formatted,
      normalised,
      formatted,
      confidence: 1,
      confirmed: true,
      source: 'manual',
      vehicleHint: '',
      ambiguousChars: false,
    },
    stages: {
      ocr: 'success',
      vehicle: 'running',
      osint: 'idle',
      salvage: 'idle',
      provenance: 'idle',
    },
    vehicleData: null,
    osintData: null,
    salvageData: null,
    salvageError: null,
    provenanceData: null,
    provenanceError: null,
    errors: [],
    startedAt: new Date().toISOString(),
  };
}

const DEFAULT_BILLING: UserBillingProfile = {
  planTier: 'free',
  effectivePaid: false,
  buyerPassCredits: 0,
  tradeProUsed: 0,
  tradeProLimit: 40,
  planExpiresAt: null,
  unlockedVrms: [],
  billingProvider: null,
};

interface CheckVehiclePageProps {
  rawVrm?: string;
  affiliate?: AffiliateAttribution | null;
}

export const CheckVehiclePage: FC<CheckVehiclePageProps> = ({ rawVrm, affiliate = null }) => {
  const { user } = useAuth();
  const { location, navigate } = useRouter();
  const apiInfo = useMemo(() => getApiConnectionInfo(), []);
  const apiMode: ApiMode = apiInfo.defaultMode;

  const normalisedVrm = rawVrm ? normaliseVrm(decodeURIComponent(rawVrm)) : '';
  const validVrm = normalisedVrm ? isPlausibleUkVrm(normalisedVrm) : false;
  const formattedVrm = validVrm ? formatUkVrm(normalisedVrm) : '';

  const params = useMemo(() => new URLSearchParams(location.search), [location.search]);
  const reportIdParam = params.get('reportId');
  const checkoutSuccess = params.get('checkout') === 'success';
  const checkoutCancelled = params.get('checkout') === 'cancelled';

  const [item, setItem] = useState<ScanBatchItem | null>(null);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [isSnapshotView, setIsSnapshotView] = useState(false);
  const [activeTab, setActiveTab] = useState<DossierTab>('summary');
  const [billing, setBilling] = useState<UserBillingProfile>(DEFAULT_BILLING);
  const [watchlist, setWatchlist] = useState<TradeWatchlistItem[]>([]);
  const [paywallOpen, setPaywallOpen] = useState(false);
  const [authOpen, setAuthOpen] = useState(false);
  const [pendingCheckout, setPendingCheckout] = useState<{
    planId: CheckoutPlanId;
    promoCode?: string;
  } | null>(null);
  const [busyPlan, setBusyPlan] = useState<CheckoutPlanId | null>(null);
  const [checkoutError, setCheckoutError] = useState<string | null>(null);
  const [expandedMotIndex, setExpandedMotIndex] = useState<number | null>(0);
  const [pollingServiceHistory, setPollingServiceHistory] = useState(false);
  const [reportViewMode, setReportViewMode] = useState<'enhanced' | 'classic'>('enhanced');
  const savedSnapshotRef = useRef<string | null>(null);
  const autoUnlockedAfterCheckoutRef = useRef<string | null>(null);

  usePageMeta({
    title: formattedVrm
      ? `${formattedVrm} Vehicle Check Report — Car AI`
      : 'Free UK Vehicle Check — Car AI',
    description:
      'Enter any UK vehicle registration for a free initial DVLA & DVSA MOT check, then unlock full Experian provenance, salvage auction history, valuation, and AI inspection guidance.',
    canonicalPath: formattedVrm ? `/check/${normalisedVrm}` : '/check',
    noIndex: Boolean(formattedVrm),
  });

  const refreshBilling = useCallback(async () => {
    if (!user?.id) {
      setBilling(DEFAULT_BILLING);
      return;
    }
    const next = await fetchUserBillingProfile(user.id);
    setBilling(next);
  }, [user?.id]);

  // Hydrate entitlement + cloud watchlist + Realtime profile updates when signed in
  useEffect(() => {
    if (!user?.id) {
      setBilling(DEFAULT_BILLING);
      setWatchlist([]);
      return;
    }
    void refreshBilling();
    void fetchCloudWatchlist(user.id).then(setWatchlist);

    if (!supabase) return;
    const channel = supabase
      .channel(`web-profile-${user.id}`)
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'profiles', filter: `id=eq.${user.id}` },
        () => {
          void refreshBilling();
        },
      )
      .subscribe();

    return () => {
      void supabase?.removeChannel(channel);
    };
  }, [user?.id, refreshBilling]);

  // Poll entitlement briefly on return from Stripe Checkout
  useEffect(() => {
    if (!checkoutSuccess || !user?.id) return;
    const timers = [1500, 3500, 7000].map((ms) => setTimeout(() => void refreshBilling(), ms));
    return () => timers.forEach(clearTimeout);
  }, [checkoutSuccess, user?.id, refreshBilling]);

  const planCaps = useMemo(
    () => getPlanCapabilities(billing.planTier, apiMode),
    [billing.planTier, apiMode],
  );
  const isVehicleUnlocked = Boolean(
    validVrm && (billing.unlockedVrms.includes(normalisedVrm) || isSnapshotView),
  );

  // Resume pending Stripe Checkout automatically after guest signs in
  useEffect(() => {
    if (!user || !pendingCheckout) return;
    const next = pendingCheckout;
    setPendingCheckout(null);
    setAuthOpen(false);
    setBusyPlan(next.planId);
    setCheckoutError(null);
    void startPlanUpgrade(next.planId, {
      returnPath: validVrm ? `/check/${encodeURIComponent(normalisedVrm)}` : '/check',
      promoCode: next.promoCode,
    })
      .catch((err) => {
        setCheckoutError(err instanceof Error ? err.message : 'Unable to start Stripe Checkout.');
      })
      .finally(() => setBusyPlan(null));
  }, [user, pendingCheckout, validVrm, normalisedVrm]);

  const runLiveLookup = useCallback(
    async (vrm: string) => {
      setLookupError(null);
      setIsSnapshotView(false);
      setActiveTab('summary');
      savedSnapshotRef.current = null;

      const fresh = makeEmptyBatchItem(vrm);
      setItem(fresh);

      try {
        const vehicleData = await lookupVehicle(vrm, { mode: apiMode });
        const vehicleStage =
          vehicleData.dvla && vehicleData.dvsa && vehicleData.errors.length === 0
            ? 'success'
            : vehicleData.dvla || vehicleData.dvsa
              ? 'partial'
              : 'error';

        if (vehicleStage === 'error') {
          setLookupError(
            vehicleData.errors[0]?.message || 'Vehicle not found in DVLA/DVSA records.',
          );
        } else {
          void trackPartnerFunnelEvent('free_check');
        }

        setItem((prev) =>
          prev
            ? {
                ...prev,
                stages: { ...prev.stages, vehicle: vehicleStage },
                vehicleData,
                errors: vehicleData.errors,
                completedAt: new Date().toISOString(),
              }
            : prev,
        );

        // If signed in, kick off fast AI top-3 checks & background OSINT
        if (user?.id && (vehicleData.dvla || vehicleData.dvsa)) {
          const ctx = buildOsintContext(vehicleData);
          const alreadyPaid = billing.unlockedVrms.includes(vrm);

          void fetchQuickTop3Checks({ vrm, vehicleContext: ctx }, { mode: apiMode }).then(
            (checks) => {
              if (checks.length === 0) return;
              setItem((prev) =>
                prev
                  ? {
                      ...prev,
                      quickTop3Checks: checks,
                    }
                  : prev,
              );
            },
          );

          // Only run Deep Web OSINT (Serper + Gemini Vision) automatically when this VRM
          // is already unlocked, so free checks never incur Serper or Vision API spend.
          if (alreadyPaid) {
            setItem((prev) =>
              prev ? { ...prev, stages: { ...prev.stages, osint: 'running' } } : prev,
            );
            void searchVehicleOsint(
              {
                vrm,
                vehicleContext: ctx,
                includeFullGuide: true,
              },
              { mode: apiMode },
            )
              .then((osintData) => {
                setItem((prev) => {
                  if (!prev) return prev;
                  const mergedChecks =
                    osintData.top_3_checks && osintData.top_3_checks.length > 0
                      ? osintData.top_3_checks
                      : prev.quickTop3Checks ?? [];
                  return {
                    ...prev,
                    stages: {
                      ...prev.stages,
                      osint: osintData.errors.length > 0 ? 'partial' : 'success',
                    },
                    osintData: { ...osintData, top_3_checks: mergedChecks },
                    completedAt: new Date().toISOString(),
                  };
                });
              })
              .catch(() => {
                setItem((prev) =>
                  prev ? { ...prev, stages: { ...prev.stages, osint: 'error' } } : prev,
                );
              });
          }
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unable to look up this registration.';
        setLookupError(msg);
        setItem((prev) =>
          prev
            ? {
                ...prev,
                stages: { ...prev.stages, vehicle: 'error' },
                errors: [{ source: 'dvla', message: msg }],
              }
            : prev,
        );
      }
    },
    [apiMode, user?.id, billing.unlockedVrms],
  );

  // Trigger lookup (or load saved cloud snapshot if ?reportId= is present)
  useEffect(() => {
    if (!validVrm) {
      setItem(null);
      setLookupError(null);
      return;
    }

    if (reportIdParam && user?.id) {
      let active = true;
      setItem(makeEmptyBatchItem(normalisedVrm));
      void fetchCloudReports(user.id).then((rows) => {
        if (!active) return;
        const match = rows.find((r) => r.id === reportIdParam);
        if (match) {
          setIsSnapshotView(true);
          setItem({
            id: match.id,
            candidate: {
              id: `cand-${match.id}`,
              rawText: match.vrm,
              normalised: match.normalisedVrm,
              formatted: match.vrm,
              confidence: 1,
              confirmed: true,
              source: match.source,
              vehicleHint:
                [match.yearOfManufacture, match.make, match.model].filter(Boolean).join(' ') ||
                match.vrm,
              ambiguousChars: false,
            },
            stages: {
              ocr: 'success',
              vehicle: match.vehicleData ? 'success' : 'idle',
              osint: match.osintData ? 'success' : 'idle',
              salvage: match.salvageData ? 'success' : 'idle',
              provenance: match.provenanceData ? 'success' : 'idle',
              enhanced: match.enhancedData ? 'success' : 'idle',
            },
            vehicleData: match.vehicleData,
            osintData: match.osintData,
            salvageData: match.salvageData ?? null,
            salvageError: null,
            provenanceData: match.provenanceData ?? null,
            provenanceError: null,
            enhancedData: match.enhancedData ?? null,
            enhancedError: null,
            errors: [],
            startedAt: match.scannedAt,
            completedAt: match.scannedAt,
          });
        } else {
          void runLiveLookup(normalisedVrm);
        }
      });
      return () => {
        active = false;
      };
    }

    void runLiveLookup(normalisedVrm);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [normalisedVrm, validVrm, reportIdParam, user?.id]);

  // Save free/paid snapshot once key data completes (for signed-in live lookups)
  useEffect(() => {
    if (!user?.id || !item || isSnapshotView) return;
    if (item.stages.vehicle !== 'success' && item.stages.vehicle !== 'partial') return;
    const isPaidNow = Boolean(
      (item.provenanceData?.provenance && !item.provenanceData.sandboxMode) ||
        (item.salvageData && !item.salvageData.sandboxMode) ||
        (item.enhancedData && !item.enhancedData.sandboxMode && !item.enhancedData.isDemoData) ||
        item.osintData?.premium_full_guide,
    );
    const sig = `${item.id}:${isPaidNow ? 'paid' : 'free'}:${item.enhancedData ? 'enh' : 'base'}`;
    if (savedSnapshotRef.current === sig) return;
    savedSnapshotRef.current = sig;
    void saveCloudReportSnapshot(user.id, item);
  }, [user?.id, item, isSnapshotView]);

  const handleRunPaidChecks = useCallback(async () => {
    if (!item || !user?.id) {
      setAuthOpen(true);
      return;
    }

    const vrm = item.candidate.normalised;
    const hasAccess =
      planCaps.canAccessBuyerPass ||
      planCaps.canAccessTradePro ||
      billing.unlockedVrms.includes(vrm);

    if (!hasAccess) {
      setPaywallOpen(true);
      return;
    }

    const mileage = item.vehicleData?.dvsa?.motTests.find(
      (t) => typeof t.odometerValue === 'number',
    )?.odometerValue;
    const make = item.vehicleData?.dvla?.make ?? item.vehicleData?.dvsa?.make;
    const year = item.vehicleData?.dvla?.yearOfManufacture;
    const fuelType = item.vehicleData?.dvla?.fuelType ?? item.vehicleData?.dvsa?.fuelType;
    const firstReg =
      item.vehicleData?.dvsa?.firstUsedDate ?? item.vehicleData?.dvla?.monthOfFirstRegistration;
    const ctx = buildOsintContext(item.vehicleData);
    const attemptRequestId = `web:${vrm}:${Date.now()}`;

    setItem((prev) =>
      prev
        ? {
            ...prev,
            stages: { ...prev.stages, provenance: 'running', salvage: 'running', enhanced: 'running' },
            provenanceError: null,
            salvageError: null,
            enhancedError: null,
          }
        : prev,
    );

    // Run Experian AutoCheck (skipValuation: true so Brego combined valuation is fetched ONCE
    // inside vehicle-retail-enhanced!), SalvageGuide, and all B2C enhanced One Auto streams.
    const [provRes, salvRes, enhRes] = await Promise.allSettled([
      fetchVehicleProvenance(vrm, mileage, {
        mode: apiMode,
        make,
        yearOfManufacture: year,
        skipValuation: true,
      }),
      fetchVehicleSalvage(vrm, {
        mode: apiMode,
        make,
        yearOfManufacture: year,
        requestId: attemptRequestId,
      }),
      fetchRetailEnhancedReport(vrm, {
        mode: apiMode,
        make,
        yearOfManufacture: year,
        fuelType,
        firstRegistrationDate: firstReg,
        currentMileage: mileage,
        requestId: attemptRequestId,
      }),
    ]);

    const provenanceData = provRes.status === 'fulfilled' ? provRes.value : item.provenanceData;
    const salvageData = salvRes.status === 'fulfilled' ? salvRes.value : item.salvageData;
    const enhancedData = enhRes.status === 'fulfilled' ? enhRes.value : item.enhancedData ?? null;

    // Feed ALL verified supplier intelligence into Gemini AI analysis (never inventing missing data!)
    const enhancedSummary = buildEnhancedAiContextSummary({
      provenance: provenanceData,
      salvage: salvageData,
      enhanced: enhancedData,
    });

    const [osintRes] = await Promise.allSettled([
      searchVehicleOsint(
        {
          vrm,
          vehicleContext: { ...ctx, enhancedSummary },
          includeFullGuide: true,
        },
        { mode: apiMode },
      ),
    ]);

    setItem((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        stages: {
          ...prev.stages,
          provenance: provRes.status === 'fulfilled' ? 'success' : 'error',
          salvage: salvRes.status === 'fulfilled' ? 'success' : 'error',
          enhanced: enhRes.status === 'fulfilled' ? 'success' : 'error',
          osint: osintRes.status === 'fulfilled' ? 'success' : prev.stages.osint,
        },
        provenanceData,
        provenanceError:
          provRes.status === 'rejected'
            ? provRes.reason instanceof Error
              ? provRes.reason.message
              : 'Provenance lookup failed.'
            : null,
        salvageData,
        salvageError:
          salvRes.status === 'rejected'
            ? salvRes.reason instanceof Error
              ? salvRes.reason.message
              : 'Salvage lookup failed.'
            : null,
        enhancedData,
        enhancedError:
          enhRes.status === 'rejected'
            ? enhRes.reason instanceof Error
              ? enhRes.reason.message
              : 'Enhanced retail data lookup failed.'
            : null,
        osintData: osintRes.status === 'fulfilled' ? osintRes.value : prev.osintData,
        completedAt: new Date().toISOString(),
      };
    });

    if (provRes.status === 'fulfilled' || salvRes.status === 'fulfilled' || enhRes.status === 'fulfilled') {
      void trackPartnerFunnelEvent('report_delivered');
    }

    void refreshBilling();
  }, [item, user?.id, planCaps, billing.unlockedVrms, apiMode, refreshBilling]);

  const handlePollServiceHistory = useCallback(async () => {
    if (!normalisedVrm) return;
    setPollingServiceHistory(true);
    try {
      const updated = await pollRetailServiceHistory(normalisedVrm);
      if (updated) {
        setItem((prev) =>
          prev?.enhancedData
            ? {
                ...prev,
                enhancedData: {
                  ...prev.enhancedData,
                  serviceHistory: updated,
                  streamStatuses: {
                    ...prev.enhancedData.streamStatuses,
                    oe_service_history:
                      updated.status === 'completed'
                        ? 'verified_clear'
                        : updated.status === 'pending'
                          ? 'pending'
                          : 'unavailable',
                  },
                },
              }
            : prev,
        );
      }
    } finally {
      setPollingServiceHistory(false);
    }
  }, [normalisedVrm]);

  // Automatically start paid report generation once server-verified Stripe entitlement arrives
  // (NEVER grants access from ?checkout=success URL parameter alone)
  useEffect(() => {
    if (!checkoutSuccess || !user?.id || !item || !validVrm || isSnapshotView) return;
    const hasVerifiedServerCredit =
      billing.effectivePaid &&
      (billing.buyerPassCredits > 0 ||
        billing.planTier === 'trade_pro' ||
        billing.unlockedVrms.includes(normalisedVrm));
    if (!hasVerifiedServerCredit) return;
    if (
      item.stages.vehicle !== 'success' &&
      item.stages.vehicle !== 'partial'
    ) {
      return;
    }
    if (item.stages.provenance !== 'idle' || item.stages.salvage !== 'idle') return;
    const runKey = `${user.id}:${normalisedVrm}`;
    if (autoUnlockedAfterCheckoutRef.current === runKey) return;
    autoUnlockedAfterCheckoutRef.current = runKey;
    void handleRunPaidChecks();
  }, [
    checkoutSuccess,
    user?.id,
    item,
    validVrm,
    isSnapshotView,
    billing.effectivePaid,
    billing.buyerPassCredits,
    billing.planTier,
    billing.unlockedVrms,
    normalisedVrm,
    handleRunPaidChecks,
  ]);

  const handleRevalueMileage = useCallback(
    async (_itemId: string, actualMileage: number) => {
      if (!item || !user?.id) return;
      const vrm = item.candidate.normalised;
      setItem((prev) =>
        prev
          ? { ...prev, stages: { ...prev.stages, provenance: 'running' }, provenanceError: null }
          : prev,
      );
      try {
        const updated = await fetchVehicleProvenance(vrm, actualMileage, {
          mode: apiMode,
          forceLive: true,
        });
        setItem((prev) =>
          prev
            ? {
                ...prev,
                stages: { ...prev.stages, provenance: 'success' },
                provenanceData: updated,
              }
            : prev,
        );
      } catch (err) {
        setItem((prev) =>
          prev
            ? {
                ...prev,
                stages: { ...prev.stages, provenance: 'error' },
                provenanceError: err instanceof Error ? err.message : 'Re-valuation failed.',
              }
            : prev,
        );
      }
    },
    [item, user?.id, apiMode],
  );

  const handleToggleWatchlist = useCallback(
    (target: ScanBatchItem) => {
      if (!user?.id) {
        setAuthOpen(true);
        return;
      }
      const wasSaved = watchlist.some((w) => w.normalisedVrm === target.candidate.normalised);
      const next = toggleWatchlistVehicle(watchlist, target, user.id);
      setWatchlist(next);
      if (wasSaved) {
        void removeCloudWatchlistItem(user.id, target.candidate.normalised);
      } else {
        const added = next.find((w) => w.normalisedVrm === target.candidate.normalised);
        if (added) void upsertCloudWatchlistItem(user.id, added);
      }
    },
    [user?.id, watchlist],
  );

  const handleGuestSelectPlan = (planId: CheckoutPlanId, promoCode?: string) => {
    setCheckoutError(null);
    if (!user) {
      setPendingCheckout({ planId, promoCode });
      setAuthOpen(true);
      return;
    }
    setBusyPlan(planId);
    void startPlanUpgrade(planId, {
      returnPath: validVrm ? `/check/${encodeURIComponent(normalisedVrm)}` : '/check',
      promoCode,
    })
      .catch((err) => {
        setCheckoutError(err instanceof Error ? err.message : 'Unable to start Stripe Checkout.');
      })
      .finally(() => setBusyPlan(null));
  };

  // Empty /check landing page
  if (!validVrm) {
    return (
      <SiteLayout affiliateNotice={affiliate}>
        <section className="bg-gradient-to-b from-[#F0F6FF] via-[#F4F7FC] to-white py-20 sm:py-24">
          <div className="mx-auto max-w-3xl px-4 text-center sm:px-6">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-[#0057FF]/20 bg-white px-3.5 py-1.5 text-xs font-bold text-[#0057FF] shadow-2xs">
              <Sparkles className="h-3.5 w-3.5" />
              Free initial UK vehicle check
            </span>
            <h1 className="mt-4 font-display text-4xl font-extrabold text-slate-950 sm:text-5xl">
              Pop in any UK number plate.
            </h1>
            <p className="mx-auto mt-4 max-w-xl text-base leading-relaxed text-slate-600">
              See the car&apos;s make, model, road tax, full DVSA MOT history, and mileage chart in
              seconds — no account required to start.
            </p>

            <div className="mt-8 text-left">
              <VrmSearchBar
                initialValue={normalisedVrm}
                variant="hero"
                buttonLabel="Get free check"
                onSubmitVrm={(vrm) => navigate(`/check/${encodeURIComponent(vrm)}`)}
              />
            </div>

            {rawVrm && !validVrm && (
              <p className="mt-3 text-xs font-semibold text-rose-600">
                &ldquo;{decodeURIComponent(rawVrm)}&rdquo; is not a valid UK registration format.
              </p>
            )}

            <div className="mt-12 grid gap-5 text-left sm:grid-cols-2">
              <div className="rounded-2xl border border-emerald-200/80 bg-white p-6 shadow-xs">
                <span className="inline-block rounded-full bg-emerald-50 px-3 py-1 text-[11px] font-extrabold uppercase tracking-wide text-emerald-700">
                  Included free · No sign-in
                </span>
                <ul className="mt-4 space-y-2.5 text-sm text-slate-700">
                  <li className="flex items-start gap-2">
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
                    <span>DVLA identity, tax &amp; export status</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
                    <span>Full DVSA MOT history &amp; advisories</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
                    <span>Odometer chart &amp; rollback checks</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
                    <span>Automated red-flag risk rules</span>
                  </li>
                </ul>
              </div>
              <div className="rounded-2xl border border-[#0057FF]/20 bg-white p-6 shadow-xs">
                <span className="inline-block rounded-full bg-[#EEF4FF] px-3 py-1 text-[11px] font-extrabold uppercase tracking-wide text-[#0057FF]">
                  In a full report
                </span>
                <ul className="mt-4 space-y-2.5 text-sm text-slate-700">
                  <li className="flex items-start gap-2">
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#0057FF]" />
                    <span>Experian finance, stolen &amp; MIAFTR write-off</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#0057FF]" />
                    <span>SalvageGuide UK auction history &amp; photos</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#0057FF]" />
                    <span>Auto Trader retail, private &amp; trade values</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#0057FF]" />
                    <span>AI buying guide, £ repair ranges &amp; PDF</span>
                  </li>
                </ul>
              </div>
            </div>
          </div>
        </section>
      </SiteLayout>
    );
  }

  const dvla = item?.vehicleData?.dvla ?? null;
  const dvsa = item?.vehicleData?.dvsa ?? null;
  const motTests = dvsa?.motTests ?? [];
  const latestMileage = motTests.find((t) => typeof t.odometerValue === 'number')?.odometerValue;
  const verdict = item ? computeUnifiedVerdict(item) : null;

  return (
    <SiteLayout affiliateNotice={affiliate}>
      {/* Compact top report search bar + source transparency legend */}
      <div className="border-b border-[#DCE3EE] bg-white">
        <div className="mx-auto flex max-w-6xl flex-col gap-3 px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-6 lg:px-8">
          <div className="flex items-center gap-3">
            <UkPlateBadge vrm={formattedVrm} size="sm" />
            <div className="min-w-0">
              <p className="truncate font-display text-sm font-bold text-[#071120] sm:text-base">
                {[dvla?.yearOfManufacture, dvla?.make ?? dvsa?.make, dvsa?.model]
                  .filter(Boolean)
                  .join(' ') || (item?.stages.vehicle === 'running' ? 'Looking up vehicle…' : formattedVrm)}
              </p>
              <p className="text-xs text-slate-500">
                {isSnapshotView
                  ? 'Saved immutable report snapshot'
                  : 'Verified supplier records are labelled separately from AI guidance'}
              </p>
            </div>
          </div>

          <div className="w-full sm:w-80">
            <VrmSearchBar
              key={normalisedVrm}
              initialValue={formattedVrm}
              variant="compact"
              buttonLabel="Check"
              onSubmitVrm={(vrm) => navigate(`/check/${encodeURIComponent(vrm)}`)}
            />
          </div>
        </div>
      </div>

      {/* Checkout return banners — access is ONLY granted after server-side webhook verification */}
      {checkoutSuccess && user && (
        <div className="mx-auto mt-4 max-w-6xl px-4 sm:px-6 lg:px-8">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-950">
            <div className="flex items-start gap-2">
              {billing.effectivePaid ? (
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700" />
              ) : (
                <Loader2 className="mt-0.5 h-4 w-4 shrink-0 animate-spin text-emerald-700" />
              )}
              <span>
                {billing.effectivePaid
                  ? item?.stages.provenance === 'running'
                    ? 'Payment verified on your account — generating your full vehicle report now…'
                    : 'Payment verified on your account. Your full report credits are ready.'
                  : 'Confirming your payment with Stripe… Credits are unlocked automatically once server verification completes.'}
              </span>
            </div>
            <button
              type="button"
              onClick={() =>
                billing.effectivePaid ? void handleRunPaidChecks() : void refreshBilling()
              }
              className="cursor-pointer rounded-lg bg-emerald-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-800"
            >
              {billing.effectivePaid ? 'Unlock Full Report now' : 'Check payment status'}
            </button>
          </div>
        </div>
      )}

      {(item?.provenanceError || item?.salvageError) && (
        <div className="mx-auto mt-3 max-w-6xl px-4 sm:px-6 lg:px-8">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-950 sm:text-sm">
            <div className="flex items-start gap-2">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
              <span>
                One or more upstream data checks could not be completed. Missing checks are never
                treated as clear, and if official provenance failed no report credit was deducted —
                you can retry without purchasing again.
              </span>
            </div>
            <button
              type="button"
              onClick={() => void handleRunPaidChecks()}
              className="cursor-pointer rounded-lg border border-amber-300 bg-white px-3 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-100"
            >
              Retry failed checks
            </button>
          </div>
        </div>
      )}

      {checkoutCancelled && (
        <div className="mx-auto mt-4 max-w-6xl px-4 sm:px-6 lg:px-8">
          <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-950">
            Checkout was cancelled. Your free initial check remains below.
          </div>
        </div>
      )}

      {/* Signed-in full interactive dossier experience */}
      {user ? (
        item && item.enhancedData && reportViewMode === 'enhanced' ? (
          <div className="bg-[#F4F7FC] py-6">
            <div className="mx-auto max-w-6xl space-y-4 px-4 sm:px-6 lg:px-8">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-slate-500">
                  Enhanced 8-section B2C retail report view
                </span>
                <button
                  type="button"
                  onClick={() => setReportViewMode('classic')}
                  className="cursor-pointer font-bold text-[#0057FF] hover:underline"
                >
                  Switch to classic dossier tabs →
                </button>
              </div>
              <EnhancedRetailReport
                item={item}
                apiMode={apiMode}
                isWatchlisted={Boolean(watchlist.some((w) => w.normalisedVrm === normalisedVrm))}
                onToggleWatchlist={handleToggleWatchlist}
                onPollServiceHistory={() => void handlePollServiceHistory()}
                pollingServiceHistory={pollingServiceHistory}
                onRetryFailedStreams={() => void handleRunPaidChecks()}
              />
            </div>
          </div>
        ) : (
        <>
          <div className="sticky top-16 z-30 border-b border-slate-200 bg-white/95 backdrop-blur-md">
            <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 overflow-x-auto px-4 py-2.5 no-scrollbar sm:px-6 lg:px-8">
              <div className="flex items-center gap-1.5">
                {item?.enhancedData && (
                  <button
                    type="button"
                    onClick={() => setReportViewMode('enhanced')}
                    className="shrink-0 cursor-pointer rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-bold text-white hover:bg-emerald-700"
                  >
                    ← Enhanced Report
                  </button>
                )}
                {(
                  [
                    { id: 'summary', label: 'Overview & Provenance' },
                    { id: 'mot', label: `MOT & Mileage${motTests.length ? ` (${motTests.length})` : ''}` },
                    { id: 'timeline', label: 'Timeline' },
                    { id: 'osint', label: 'Web Intel & Adverts' },
                    { id: 'photos', label: 'Photos' },
                    { id: 'copilot', label: 'Viewing Co-Pilot' },
                  ] as Array<{ id: DossierTab; label: string }>
                ).map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setActiveTab(t.id)}
                    className={`shrink-0 cursor-pointer rounded-xl px-4 py-2 text-xs font-bold transition-colors ${
                      activeTab === t.id
                        ? 'bg-[#0057FF] text-white shadow-xs'
                        : 'text-slate-600 hover:bg-[#EEF4FF] hover:text-[#0057FF]'
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
              {!isSnapshotView && (
                <button
                  type="button"
                  onClick={() => void runLiveLookup(normalisedVrm)}
                  className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:border-[#0057FF]/40 hover:text-[#0057FF]"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  <span>Refresh</span>
                </button>
              )}
            </div>
          </div>

          <div className="bg-[#F4F7FC] py-6">
          <div className="mx-auto max-w-6xl px-0 sm:px-6 lg:px-8">
            <DossierScreen
              item={item}
              activeTab={activeTab}
              apiMode={apiMode}
              canAccessBuyerPass={planCaps.canAccessBuyerPass}
              canAccessTradePro={planCaps.canAccessTradePro}
              isVehicleUnlocked={isVehicleUnlocked}
              onOpenPaywall={() => setPaywallOpen(true)}
              onRunPaidCheck={() => void handleRunPaidChecks()}
              onRevalueMileage={(id, miles) => void handleRevalueMileage(id, miles)}
              isWatchlisted={Boolean(
                watchlist.some((w) => w.normalisedVrm === normalisedVrm),
              )}
              onToggleWatchlist={handleToggleWatchlist}
              onSelectTab={setActiveTab}
              onBackToCapture={() => navigate('/check')}
              onRetryVehicle={() => void runLiveLookup(normalisedVrm)}
              onRetryOsint={() => void handleRunPaidChecks()}
              onRetrySalvage={() => void handleRunPaidChecks()}
              onRetryProvenance={() => void handleRunPaidChecks()}
              onRequestFullGuide={() => void handleRunPaidChecks()}
            />
          </div>
          </div>
        </>
        )
      ) : (
        /* Signed-out guest initial check view — zero forced registration barrier */
        <div className="bg-[#F4F7FC] py-8">
        <div className="mx-auto max-w-6xl space-y-6 px-4 sm:px-6 lg:px-8">
          {item?.stages.vehicle === 'running' && (
            <div className="flex min-h-[260px] flex-col items-center justify-center rounded-xl border border-[#DCE3EE] bg-white p-10 text-center">
              <Loader2 className="h-6 w-6 animate-spin text-blue-700" />
              <p className="mt-3 text-sm font-semibold text-[#071120]">
                Checking DVLA &amp; DVSA records for {formattedVrm}…
              </p>
              <p className="mt-1 text-xs text-slate-500">
                Retrieving official vehicle specification, tax status, and MOT history.
              </p>
            </div>
          )}

          {lookupError && item?.stages.vehicle === 'error' && (
            <div className="rounded-xl border border-rose-200 bg-white p-8">
              <div className="flex items-start gap-3">
                <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-rose-700" />
                <div>
                  <h2 className="font-display text-lg font-bold text-[#071120]">
                    Could not retrieve {formattedVrm}
                  </h2>
                  <p className="mt-1 text-sm text-slate-600">{lookupError}</p>
                  <div className="mt-4 flex flex-wrap gap-3">
                    <button
                      type="button"
                      onClick={() => void runLiveLookup(normalisedVrm)}
                      className="cursor-pointer rounded-lg bg-[#071120] px-4 py-2 text-xs font-semibold text-white hover:bg-[#132542]"
                    >
                      Try again
                    </button>
                    <button
                      type="button"
                      onClick={() => setAuthOpen(true)}
                      className="cursor-pointer rounded-lg border border-[#CBD5E1] px-4 py-2 text-xs font-semibold text-[#071120] hover:bg-slate-50"
                    >
                      Sign in for higher limits
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}

          {item?.vehicleData && (dvla || dvsa) && (
            <>
              {/* Source label & verdict */}
              <div className="rounded-3xl border border-slate-200/80 bg-white p-6 shadow-xs sm:p-8">
                <div className="flex flex-col gap-4 border-b border-slate-100 pb-6 sm:flex-row sm:items-start sm:justify-between">
                  <div>
                    <div className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-3 py-1 text-xs font-bold text-emerald-700">
                      <Database className="h-3.5 w-3.5" />
                      <span>Verified supplier record · DVLA &amp; DVSA</span>
                    </div>
                    <h1 className="mt-3 font-display text-3xl font-extrabold text-slate-950 sm:text-4xl">
                      {[dvla?.yearOfManufacture, dvla?.make ?? dvsa?.make, dvsa?.model]
                        .filter(Boolean)
                        .join(' ')}
                    </h1>
                    <p className="mt-1.5 text-sm font-medium text-slate-600">
                      {[
                        dvla?.colour ?? dvsa?.primaryColour,
                        dvla?.fuelType ?? dvsa?.fuelType,
                        dvla?.engineCapacity ? `${dvla.engineCapacity.toLocaleString()} cc` : null,
                        dvla?.euroStatus,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </p>
                  </div>

                  <div className="flex flex-col items-start gap-2 sm:items-end">
                    <button
                      type="button"
                      onClick={() => {
                        const el = document.getElementById('unlock-full-report');
                        el?.scrollIntoView({ behavior: 'smooth' });
                      }}
                      className="inline-flex h-12 cursor-pointer items-center gap-2 rounded-xl bg-[#0057FF] px-6 text-sm font-bold text-white shadow-md shadow-[#0057FF]/25 hover:bg-[#0046D5]"
                    >
                      <Lock className="h-4 w-4" />
                      <span>Unlock full report</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setAuthOpen(true)}
                      className="cursor-pointer text-xs font-semibold text-slate-600 underline-offset-2 hover:text-[#0057FF] hover:underline"
                    >
                      Already have an account or credits? Sign in
                    </button>
                  </div>
                </div>

                {/* Partial supplier error disclosure */}
                {item.vehicleData.errors.length > 0 && (
                  <div className="mt-5 flex items-start gap-2.5 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3.5 text-xs text-amber-950">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                    <div>
                      <strong>Partial lookup:</strong>{' '}
                      {item.vehicleData.errors.map((e) => e.message).join(' · ')}. Missing supplier
                      data is not treated as clear.
                    </div>
                  </div>
                )}

                {/* Unified automated summary */}
                {verdict && (
                  <div
                    className={`mt-5 flex items-start gap-3 rounded-2xl border px-4 py-3.5 text-sm ${
                      verdict.level === 'critical'
                        ? 'border-rose-200 bg-rose-50 text-rose-950'
                        : verdict.level === 'warning' || verdict.level === 'incomplete'
                          ? 'border-amber-200 bg-amber-50 text-amber-950'
                          : 'border-emerald-200 bg-emerald-50 text-emerald-950'
                    }`}
                  >
                    {verdict.level === 'critical' ? (
                      <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-rose-600" />
                    ) : verdict.level === 'warning' || verdict.level === 'incomplete' ? (
                      <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
                    ) : (
                      <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600" />
                    )}
                    <div>
                      <strong className="font-bold">{verdict.headline}:</strong>{' '}
                      {verdict.subDetail}
                    </div>
                  </div>
                )}

                {/* Key DVLA / DVSA Metrics */}
                <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                  <div
                    className={`rounded-2xl border p-4 ${
                      dvla?.taxStatus?.toLowerCase() === 'taxed'
                        ? 'border-emerald-200/80 bg-emerald-50/40'
                        : dvla?.taxStatus
                          ? 'border-amber-200/80 bg-amber-50/40'
                          : 'border-slate-200 bg-[#F4F7FC]'
                    }`}
                  >
                    <p className="text-xs font-semibold text-slate-500">Road tax (DVLA)</p>
                    <p className="mt-1 font-display text-lg font-extrabold text-slate-950">
                      {dvla?.taxStatus ?? 'Unavailable'}
                    </p>
                    {dvla?.taxDueDate && (
                      <p className="mt-0.5 text-xs text-slate-500">Due {dvla.taxDueDate}</p>
                    )}
                  </div>
                  <div
                    className={`rounded-2xl border p-4 ${
                      dvla?.motStatus?.toLowerCase() === 'valid'
                        ? 'border-emerald-200/80 bg-emerald-50/40'
                        : dvla?.motStatus
                          ? 'border-amber-200/80 bg-amber-50/40'
                          : 'border-slate-200 bg-[#F4F7FC]'
                    }`}
                  >
                    <p className="text-xs font-semibold text-slate-500">MOT status</p>
                    <p className="mt-1 font-display text-lg font-extrabold text-slate-950">
                      {dvla?.motStatus ?? 'Unavailable'}
                    </p>
                    {dvla?.motExpiryDate && (
                      <p className="mt-0.5 text-xs text-slate-500">
                        Expires {dvla.motExpiryDate}
                      </p>
                    )}
                  </div>
                  <div className="rounded-2xl border border-slate-200 bg-[#F4F7FC] p-4">
                    <p className="text-xs font-semibold text-slate-500">Latest MOT mileage</p>
                    <p className="mt-1 font-display text-lg font-extrabold text-slate-950">
                      {typeof latestMileage === 'number'
                        ? `${latestMileage.toLocaleString()} mi`
                        : 'Not recorded'}
                    </p>
                    <p className="mt-0.5 text-xs text-slate-500">
                      {motTests.length} MOT test{motTests.length === 1 ? '' : 's'} on record
                    </p>
                  </div>
                  <div className="rounded-2xl border border-slate-200 bg-[#F4F7FC] p-4">
                    <p className="text-xs font-semibold text-slate-500">Last V5C issued</p>
                    <p className="mt-1 font-display text-lg font-extrabold text-slate-950">
                      {dvla?.dateOfLastV5CIssued ?? 'Unavailable'}
                    </p>
                    <p className="mt-0.5 text-xs text-slate-500">
                      Export marker: {dvla?.markedForExport ? 'Yes' : 'No'}
                    </p>
                  </div>
                </div>
              </div>

              {/* Mileage chart & MOT history */}
              {motTests.length > 0 && (
                <div className="rounded-3xl border border-slate-200/80 bg-white p-6 shadow-xs sm:p-8">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h2 className="font-display text-xl font-extrabold text-slate-950">
                      MOT history &amp; mileage progression
                    </h2>
                    <span className="rounded-full bg-emerald-50 px-3 py-1 text-xs font-bold text-emerald-700">
                      Verified supplier record · DVSA
                    </span>
                  </div>
                  <div className="mt-5">
                    <MileageChart motTests={motTests} />
                  </div>
                  <div className="mt-6 divide-y divide-slate-100 rounded-lg border border-[#E2E8F0]">
                    {motTests.slice(0, 8).map((test, idx) => {
                      const open = expandedMotIndex === idx;
                      const passed = test.testResult.toUpperCase() === 'PASSED';
                      return (
                        <div key={`${test.completedDate}-${idx}`}>
                          <button
                            type="button"
                            onClick={() => setExpandedMotIndex(open ? null : idx)}
                            className="flex w-full cursor-pointer flex-wrap items-center justify-between gap-2 px-4 py-3 text-left text-sm hover:bg-slate-50"
                          >
                            <div className="flex items-center gap-3">
                              <span
                                className={`font-mono text-xs font-bold ${
                                  passed ? 'text-emerald-700' : 'text-rose-700'
                                }`}
                              >
                                {passed ? 'PASS' : 'FAIL'}
                              </span>
                              <span className="font-medium text-[#071120]">
                                {test.completedDate.slice(0, 10)}
                              </span>
                              {typeof test.odometerValue === 'number' && (
                                <span className="font-mono text-xs text-slate-500">
                                  {test.odometerValue.toLocaleString()} {test.odometerUnit ?? 'MI'}
                                </span>
                              )}
                            </div>
                            <span className="text-xs text-slate-500">
                              {test.defects.length}{' '}
                              {test.defects.length === 1 ? 'note' : 'notes'}
                            </span>
                          </button>
                          {open && test.defects.length > 0 && (
                            <ul className="space-y-1.5 border-t border-slate-100 bg-[#F7F9FC] px-4 py-3 text-xs text-slate-700">
                              {test.defects.map((d, dIdx) => (
                                <li key={dIdx}>
                                  <strong className="font-semibold text-[#071120]">
                                    [{d.type}]
                                  </strong>{' '}
                                  {d.text}
                                </li>
                              ))}
                            </ul>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Locked paid checks + upgrade packages */}
              <div
                id="unlock-full-report"
                className="rounded-3xl border border-slate-200/80 bg-white p-6 shadow-xs sm:p-8"
              >
                <div className="flex flex-col gap-3 border-b border-slate-100 pb-6 sm:flex-row sm:items-end sm:justify-between">
                  <div>
                    <div className="inline-flex items-center gap-1.5 rounded-full bg-[#EEF4FF] px-3 py-1 text-xs font-extrabold text-[#0057FF]">
                      <Sparkles className="h-3.5 w-3.5" />
                      <span>Not yet checked on {formattedVrm}</span>
                    </div>
                    <h2 className="mt-2.5 font-display text-2xl font-extrabold text-slate-950 sm:text-3xl">
                      Unlock the full Car AI report
                    </h2>
                    <p className="mt-1.5 max-w-2xl text-sm text-slate-600">
                      The checks below require a paid supplier lookup and a free Car AI account so
                      your report snapshot and credits remain saved to you.
                    </p>
                  </div>
                  <Link
                    to="/sample-report"
                    className="inline-flex shrink-0 items-center gap-1 text-xs font-semibold text-blue-700 hover:text-blue-900"
                  >
                    <span>See sample report</span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </Link>
                </div>

                <div className="mt-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {[
                    { title: 'Outstanding finance, stolen & MIAFTR write-off', source: 'Experian AutoCheck' },
                    { title: 'Salvage auctions, taxi history & safety recalls', source: 'SalvageGuide · CarGuide · DVSA+SMMT' },
                    { title: 'Manufacturer digital service & NMR mileage', source: 'OEM Portals · Experian NMR' },
                    { title: 'Historical UK adverts & price timeline', source: 'Cazana / Percayso + Web Intel' },
                    { title: 'Current & 3-year values, demand & comparables', source: 'Brego · MarketCheck UK' },
                    { title: 'Spec, SMR maintenance, tax, fuel & AI guide', source: 'Solifi · AutoPredict · AI' },
                  ].map((locked) => (
                    <div
                      key={locked.title}
                      className="flex items-center justify-between rounded-2xl border border-dashed border-slate-300 bg-[#F4F7FC] px-4 py-3.5"
                    >
                      <div>
                        <p className="text-sm font-semibold text-[#071120]">{locked.title}</p>
                        <p className="text-xs text-slate-500">{locked.source}</p>
                      </div>
                      <Lock className="h-4 w-4 shrink-0 text-slate-400" />
                    </div>
                  ))}
                </div>

                {checkoutError && (
                  <div className="mt-5 rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-900">
                    {checkoutError}
                  </div>
                )}

                <div className="mt-8">
                  <MultiCarBundleSection
                    showHeader={false}
                    onCheckout={handleGuestSelectPlan}
                    busyPlanId={busyPlan}
                  />
                </div>
              </div>
            </>
          )}
        </div>
        </div>
      )}

      {paywallOpen && (
        <Suspense fallback={null}>
          <LazyPaywallModal
            open={paywallOpen}
            currentPlan={billing.planTier}
            buyerPassCredits={billing.buyerPassCredits}
            tradeProUsed={billing.tradeProUsed}
            tradeProLimit={billing.tradeProLimit}
            onClose={() => setPaywallOpen(false)}
            onRefreshEntitlement={refreshBilling}
            onAlreadyEntitledRetry={() => void handleRunPaidChecks()}
          />
        </Suspense>
      )}

      <AuthModal
        open={authOpen}
        onClose={() => {
          setAuthOpen(false);
          setPendingCheckout(null);
        }}
        contextMessage={
          pendingCheckout
            ? `Sign in or create a free Car AI account to continue to Stripe Checkout and unlock ${formattedVrm}.`
            : `Sign in to save ${formattedVrm}, access AI top-3 checks, and unlock full provenance reports.`
        }
      />
    </SiteLayout>
  );
};
