import { lazy, Suspense, useCallback, useEffect, useMemo, useState, type DragEvent } from 'react';
import { App as CapacitorApp } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import type {
  ApiMode,
  AppScreen,
  DossierTab,
  OptimisedImageResult,
  PipelineStageStatus,
  PlanTier,
  PlateCandidate,
  SalvageCheckResponse,
  ScanBatchItem,
  ScanHistoryEntry,
  SourceError,
  VehicleLookupResponse,
  VehicleOsintRequest,
  VehicleOsintResponse,
  VehicleProvenanceResponse,
} from './types/plateIntel';
import {
  captureSinglePhoto,
  extractImagesFromDropEvent,
  extractImagesFromPasteEvent,
  getPlatformCapabilities,
  pickGalleryImages,
} from './lib/mediaInput';
import {
  extractPlates,
  fetchQuickTop3Checks,
  getApiConnectionInfo,
  loadSavedApiMode,
  lookupVehicle,
  PlateIntelApiError,
  saveApiMode,
  searchVehicleOsint,
} from './lib/plateIntelApi';
import { fetchVehicleSalvage } from './lib/vehicleSalvage';
import { fetchVehicleProvenance } from './lib/vehicleProvenance';
import { fetchUserBillingProfile, type UserBillingProfile } from './lib/billing';
import {
  deleteCloudFreeReport,
  fetchCloudReports,
  saveCloudReportSnapshot,
} from './lib/cloudReports';
import { getPlanCapabilities } from './lib/planAccess';
import { supabase } from './lib/supabaseClient';
import {
  loadTradeWatchlist,
  toggleWatchlistVehicle,
  type TradeWatchlistItem,
} from './lib/tradeWatchlist';
import { useAuth } from './contexts/AuthContext';

const LazyPaywallModal = lazy(() =>
  import('./components/PaywallModal').then((m) => ({ default: m.PaywallModal })),
);

const MAX_BATCH_LOOKUPS = 10;
const MAX_CONCURRENT_LOOKUPS = 3;
import { DEMO_EXTRACTED_PLATES } from './lib/mockFixtures';
import {
  clearScanHistory,
  deleteHistoryEntry,
  loadScanHistory,
  upsertScanHistoryEntry,
} from './lib/storage';
import { formatUkVrm, normaliseVrm, parseBatchVrmInput } from './lib/vrm';
import { HeaderNav } from './components/HeaderNav';
import { BottomNav } from './components/BottomNav';
import { BatchSwitcher } from './components/BatchSwitcher';
import { ProtectedRoute } from './components/ProtectedRoute';
import { CaptureScreen } from './components/CaptureScreen';
import { DossierScreen } from './components/DossierScreen';
import { HistoryScreen } from './components/HistoryScreen';

const HASH_TO_SCREEN: Record<string, AppScreen> = {
  '#/scan': 'capture',
  '#/report': 'dossier',
  '#/history': 'history',
};

const SCREEN_TO_HASH: Record<AppScreen, string> = {
  capture: '#/scan',
  dossier: '#/report',
  history: '#/history',
};

function readScreenFromHash(): AppScreen {
  if (typeof window === 'undefined') return 'capture';
  return HASH_TO_SCREEN[window.location.hash] ?? 'capture';
}

function makeId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

function buildVehicleOsintContext(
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
      (dvsa?.firstUsedDate ? Number.parseInt(dvsa.firstUsedDate.slice(0, 4), 10) || undefined : undefined),
    engineCapacity: dvla?.engineCapacity,
    fuelType: dvla?.fuelType ?? dvsa?.fuelType,
    currentMileage: latestWithOdo?.odometerValue,
    latestMotDate,
    motHistorySummary: motLines.length > 0 ? motLines.join(' | ') : undefined,
  };
}

function classifyVehicleStage(data: VehicleLookupResponse): PipelineStageStatus {
  if (data.dvla && data.dvsa && data.errors.length === 0) return 'success';
  if (data.dvla || data.dvsa) return 'partial';
  return 'error';
}

function classifyOsintStage(data: VehicleOsintResponse): PipelineStageStatus {
  if (data.errors.length === 0) return 'success';
  if (
    (data.adverts?.length ?? 0) > 0 ||
    (data.sightings?.length ?? 0) > 0 ||
    data.mentions.length > 0 ||
    data.photos.length > 0
  ) {
    return 'partial';
  }
  return 'error';
}

function toSourceError(err: unknown, fallbackSource: SourceError['source']): SourceError {
  if (err instanceof PlateIntelApiError) {
    return err.toSourceError();
  }
  return {
    source: fallbackSource,
    message: err instanceof Error ? err.message : 'Unexpected error',
    retryable: true,
  };
}

function mergeStageErrors(
  existing: SourceError[],
  sourcesToReplace: Array<SourceError['source']>,
  incoming: SourceError[],
): SourceError[] {
  const replaceSet = new Set(sourcesToReplace);
  return [...existing.filter((e) => !replaceSet.has(e.source)), ...incoming];
}

export function App() {
  const { user } = useAuth();
  const capabilities = useMemo(() => getPlatformCapabilities(), []);
  const apiConnection = useMemo(() => getApiConnectionInfo(), []);

  const [apiMode, setApiMode] = useState<ApiMode>(() => loadSavedApiMode());
  const [activeScreen, setActiveScreenState] = useState<AppScreen>(() => readScreenFromHash());
  const [billingProfile, setBillingProfile] = useState<UserBillingProfile>({
    planTier: 'free',
    effectivePaid: false,
    buyerPassCredits: 0,
    tradeProUsed: 0,
    tradeProLimit: 40,
    planExpiresAt: null,
    unlockedVrms: [],
    billingProvider: null,
  });
  const planTier: PlanTier = billingProfile.planTier;
  const [paywallOpen, setPaywallOpen] = useState(false);
  const [paywallTargetItemId, setPaywallTargetItemId] = useState<string | null>(null);
  const [watchlist, setWatchlist] = useState<TradeWatchlistItem[]>(() => loadTradeWatchlist(user?.id));

  const planCaps = useMemo(
    () => getPlanCapabilities(planTier, apiMode),
    [planTier, apiMode],
  );

  const openPaywall = useCallback((itemId?: string) => {
    if (itemId) setPaywallTargetItemId(itemId);
    setPaywallOpen(true);
  }, []);

  const setActiveScreen = useCallback((next: AppScreen) => {
    setActiveScreenState(next);
    if (typeof window !== 'undefined') {
      const targetHash = SCREEN_TO_HASH[next];
      if (window.location.hash !== targetHash) {
        window.history.pushState(null, '', targetHash);
      }
    }
  }, []);

  useEffect(() => {
    const onHashChange = () => {
      setActiveScreenState(readScreenFromHash());
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);
  const [activeDossierTab, setActiveDossierTab] = useState<DossierTab>('summary');
  const [candidates, setCandidates] = useState<PlateCandidate[]>([]);
  const [batchItems, setBatchItems] = useState<ScanBatchItem[]>([]);
  const [selectedBatchId, setSelectedBatchId] = useState<string | null>(null);
  const [history, setHistory] = useState<ScanHistoryEntry[]>(() => loadScanHistory(user?.id));
  const [lastImage, setLastImage] = useState<OptimisedImageResult | null>(null);
  const [isExtracting, setIsExtracting] = useState(false);
  const [ocrError, setOcrError] = useState<string | null>(null);
  const [burstMode, setBurstMode] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const showToast = useCallback((msg: string) => {
    setToastMessage(msg);
    setTimeout(() => {
      setToastMessage((curr) => (curr === msg ? null : curr));
    }, 3400);
  }, []);

  const refreshEntitlement = useCallback(async () => {
    if (!user?.id) return;
    const profile = await fetchUserBillingProfile(user.id);
    setBillingProfile(profile);
  }, [user?.id]);

  // Account isolation (#16), cloud report hydration (#15, #17), Realtime billing sync (#18) & Android lifecycle (#22)
  useEffect(() => {
    let active = true;

    if (!user?.id) {
      setBillingProfile({
        planTier: 'free',
        effectivePaid: false,
        buyerPassCredits: 0,
        tradeProUsed: 0,
        tradeProLimit: 40,
        planExpiresAt: null,
        unlockedVrms: [],
        billingProvider: null,
      });
      setBatchItems([]);
      setSelectedBatchId(null);
      setCandidates([]);
      setHistory([]);
      setWatchlist([]);
      return;
    }

    // Hydrate user-scoped local caches immediately, then merge permanent cloud reports
    setWatchlist(loadTradeWatchlist(user.id));
    setHistory(loadScanHistory(user.id));

    void fetchUserBillingProfile(user.id).then((profile) => {
      if (active) setBillingProfile(profile);
    });

    void fetchCloudReports(user.id).then((cloudEntries) => {
      if (!active || cloudEntries.length === 0) return;
      setHistory((localPrev) => {
        const seen = new Set(cloudEntries.map((c) => c.id));
        const merged = [
          ...cloudEntries,
          ...localPrev.filter((l) => !seen.has(l.id)),
        ].slice(0, 100);
        return merged;
      });
    });

    // Subscribe to live Realtime updates on public.profiles so Stripe/Play upgrades reflect instantly
    const realtimeChannel = supabase
      ? supabase
          .channel(`profile-entitlement-${user.id}`)
          .on(
            'postgres_changes',
            {
              event: 'UPDATE',
              schema: 'public',
              table: 'profiles',
              filter: `id=eq.${user.id}`,
            },
            () => {
              void fetchUserBillingProfile(user.id).then((p) => {
                if (active) setBillingProfile(p);
              });
            },
          )
          .subscribe()
      : null;

    // Backoff polling after Stripe checkout return (?checkout=success)
    const timers: number[] = [];
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      if (params.get('checkout') === 'success') {
        showToast('Payment received! Syncing your upgraded Car AI plan…');
        window.history.replaceState(null, '', window.location.pathname + window.location.hash);
        [1200, 3500, 7500, 14000].forEach((delay) => {
          const id = window.setTimeout(() => {
            void fetchUserBillingProfile(user.id).then((p) => {
              if (active) setBillingProfile(p);
            });
          }, delay);
          timers.push(id);
        });
      }
    }

    // Refresh entitlement when Android app resumes from background (#22)
    let appResumeCleanup: (() => void) | null = null;
    if (Capacitor.isNativePlatform()) {
      void CapacitorApp.addListener('appStateChange', ({ isActive }) => {
        if (isActive && active) {
          void fetchUserBillingProfile(user.id).then((p) => {
            if (active) setBillingProfile(p);
          });
        }
      }).then((handle) => {
        appResumeCleanup = () => {
          void handle.remove();
        };
      });
    }

    return () => {
      active = false;
      timers.forEach((t) => window.clearTimeout(t));
      if (realtimeChannel && supabase) {
        void supabase.removeChannel(realtimeChannel);
      }
      if (appResumeCleanup) appResumeCleanup();
    };
  }, [user?.id, showToast]);

  const handleToggleWatchlist = useCallback(
    (targetItem: ScanBatchItem) => {
      if (!planCaps.canAccessTradePro) {
        openPaywall(targetItem.id);
        return;
      }
      setWatchlist((prev) => {
        const already = prev.some((w) => w.normalisedVrm === targetItem.candidate.normalised);
        showToast(
          already
            ? `Removed ${targetItem.candidate.formatted} from Trade Watchlist`
            : `Saved ${targetItem.candidate.formatted} to Trade Watchlist`,
        );
        return toggleWatchlistVehicle(prev, targetItem, user?.id);
      });
    },
    [planCaps.canAccessTradePro, openPaywall, showToast, user?.id],
  );

  const handleToggleApiMode = useCallback(() => {
    if (!apiConnection.isLiveConfigured) {
      showToast(
        'Live API not configured yet — add VITE_SUPABASE_URL & VITE_SUPABASE_ANON_KEY to .env.local',
      );
      return;
    }

    setApiMode((prev) => {
      const next: ApiMode = prev === 'live' ? 'mock' : 'live';
      saveApiMode(next);
      showToast(
        next === 'live'
          ? 'Switched to Live Supabase Edge Functions'
          : 'Switched to Offline Mock Fixtures',
      );
      return next;
    });
  }, [apiConnection.isLiveConfigured, showToast]);

  /**
   * Executes Stage B (DVLA VES + DVSA MOT), Stage C (Deep Web OSINT), and Stage D
   * (One Auto API SalvageGuide) with fully decoupled error boundaries so SalvageGuide
   * always runs even if DVLA/DVSA return 404 (e.g. sandbox test reg AB21 ABC).
   */
  const enrichSingleItem = useCallback(
    async (item: ScanBatchItem, mode: ApiMode, allowPaidOneAuto: boolean) => {
      // Launch Stage D (SalvageGuide) ONLY for paid tiers (or Demo/Sandbox test plate AB21ABC)
      // so Free users never burn One Auto API spend or see ugly HTTP 403 banners.
      const salvagePromise = (async (): Promise<{
        data: SalvageCheckResponse | null;
        stage: PipelineStageStatus;
        error: string | null;
      }> => {
        if (!allowPaidOneAuto) {
          return { data: null, stage: 'idle', error: null };
        }
        try {
          const data = await fetchVehicleSalvage(item.candidate.normalised, { mode });
          setBatchItems((prev) =>
            prev.map((row) =>
              row.id === item.id
                ? {
                    ...row,
                    salvageData: data,
                    salvageError: null,
                    stages: { ...row.stages, salvage: 'success' },
                  }
                : row,
            ),
          );
          return { data, stage: 'success', error: null };
        } catch (err) {
          const message =
            err instanceof Error ? err.message : 'SalvageGuide lookup failed.';
          setBatchItems((prev) =>
            prev.map((row) =>
              row.id === item.id
                ? {
                    ...row,
                    salvageData: null,
                    salvageError: message,
                    stages: { ...row.stages, salvage: 'error' },
                  }
                : row,
            ),
          );
          return { data: null, stage: 'error', error: message };
        }
      })();

      let resolvedVehicle: VehicleLookupResponse | null = null;
      let vehicleStage: PipelineStageStatus = 'error';
      let vehicleErrors: SourceError[] = [];

      // Stage B: Official DVLA VES + DVSA MOT
      try {
        resolvedVehicle = await lookupVehicle(item.candidate.normalised, { mode });
        vehicleStage = classifyVehicleStage(resolvedVehicle);
        vehicleErrors = resolvedVehicle.errors;
      } catch (err) {
        vehicleStage = 'error';
        vehicleErrors = [toSourceError(err, 'dvla')];
      }

      setBatchItems((prev) =>
        prev.map((row) =>
          row.id === item.id
            ? {
                ...row,
                vehicleData: resolvedVehicle,
                errors: mergeStageErrors(row.errors, ['dvla', 'dvsa'], vehicleErrors),
                stages: {
                  ...row.stages,
                  vehicle: vehicleStage,
                  osint: allowPaidOneAuto ? 'running' : 'idle',
                  provenance: allowPaidOneAuto ? 'running' : 'idle',
                },
              }
            : row,
        ),
      );

      // Extract latest recorded odometer reading for accurate Auto Trader Valuation
      const latestMileage = resolvedVehicle?.dvsa?.motTests?.find(
        (t) => typeof t.odometerValue === 'number' && t.odometerValue > 0,
      )?.odometerValue;

      const vehicleContext = buildVehicleOsintContext(resolvedVehicle);

      // Fast (~2s) decoupled Top 3 Checks so buyers see actionable advice while OSINT streams in
      const quickChecksPromise = (async (): Promise<string[]> => {
        const checks = await fetchQuickTop3Checks(
          { vrm: item.candidate.normalised, vehicleContext },
          { mode },
        );
        if (checks.length > 0) {
          setBatchItems((prev) =>
            prev.map((row) =>
              row.id === item.id ? { ...row, quickTop3Checks: checks } : row,
            ),
          );
        }
        return checks;
      })();

      // Stage E: Official UK Provenance (Experian AutoCheck) + Auto Trader Valuation
      const provenancePromise = (async (): Promise<{
        data: VehicleProvenanceResponse | null;
        stage: PipelineStageStatus;
        error: string | null;
      }> => {
        if (!allowPaidOneAuto) {
          return { data: null, stage: 'idle', error: null };
        }
        try {
          const data = await fetchVehicleProvenance(
            item.candidate.normalised,
            latestMileage,
            {
              mode,
              make: resolvedVehicle?.dvla?.make ?? resolvedVehicle?.dvsa?.make,
              yearOfManufacture: resolvedVehicle?.dvla?.yearOfManufacture,
            },
          );
          const stage: PipelineStageStatus = data.errors.length > 0 ? 'partial' : 'success';
          setBatchItems((prev) =>
            prev.map((row) =>
              row.id === item.id
                ? {
                    ...row,
                    provenanceData: data,
                    provenanceError: null,
                    stages: { ...row.stages, provenance: stage },
                  }
                : row,
            ),
          );
          return { data, stage, error: null };
        } catch (err) {
          const message =
            err instanceof Error ? err.message : 'Official provenance & valuation lookup failed.';
          setBatchItems((prev) =>
            prev.map((row) =>
              row.id === item.id
                ? {
                    ...row,
                    provenanceData: null,
                    provenanceError: message,
                    stages: { ...row.stages, provenance: 'error' },
                  }
                : row,
            ),
          );
          return { data: null, stage: 'error', error: message };
        }
      })();

      // Stage C: Deep Web & Photo OSINT (runs ONLY for unlocked/paid vehicles or mock mode
      // so free lookups do not consume Serper or Gemini Vision credits)
      let resolvedOsint: VehicleOsintResponse | null = null;
      let osintStage: PipelineStageStatus = 'idle';
      let osintErrors: SourceError[] = [];

      if (allowPaidOneAuto) {
        try {
          resolvedOsint = await searchVehicleOsint(
            {
              vrm: item.candidate.normalised,
              includeFullGuide: false,
              vehicleContext: buildVehicleOsintContext(resolvedVehicle),
            },
            { mode },
          );
          osintStage = classifyOsintStage(resolvedOsint);
          osintErrors = resolvedOsint.errors;
        } catch (err) {
          osintStage = 'error';
          osintErrors = [toSourceError(err, 'osint')];
        }
      }

      const [salvageOutcome, provenanceOutcome, quickChecks] = await Promise.all([
        salvagePromise,
        provenancePromise,
        quickChecksPromise,
      ]);
      const completedAt = new Date().toISOString();

      // If OSINT failed or returned empty top_3_checks, retain fast quickTop3Checks
      const mergedOsint: VehicleOsintResponse | null =
        resolvedOsint &&
        (!resolvedOsint.top_3_checks || resolvedOsint.top_3_checks.length === 0) &&
        quickChecks.length > 0
          ? { ...resolvedOsint, top_3_checks: quickChecks }
          : resolvedOsint;

      setBatchItems((prev) =>
        prev.map((row) => {
          if (row.id !== item.id) return row;
          const finished: ScanBatchItem = {
            ...row,
            vehicleData: resolvedVehicle,
            osintData: mergedOsint,
            quickTop3Checks: quickChecks.length > 0 ? quickChecks : row.quickTop3Checks,
            salvageData: salvageOutcome.data,
            salvageError: salvageOutcome.error,
            provenanceData: provenanceOutcome.data,
            provenanceError: provenanceOutcome.error,
            errors: mergeStageErrors(
              mergeStageErrors(row.errors, ['dvla', 'dvsa'], vehicleErrors),
              ['osint'],
              osintErrors,
            ),
            completedAt,
            stages: {
              ocr: 'success',
              vehicle: vehicleStage,
              osint: osintStage,
              salvage: salvageOutcome.stage,
              provenance: provenanceOutcome.stage,
            },
          };

          if (
            resolvedVehicle?.dvla ||
            resolvedVehicle?.dvsa ||
            mergedOsint ||
            salvageOutcome.data ||
            provenanceOutcome.data
          ) {
            setHistory((histPrev) => upsertScanHistoryEntry(histPrev, finished, user?.id));
            if (user?.id) {
              void saveCloudReportSnapshot(user.id, finished);
            }
          }

          return finished;
        }),
      );
    },
    [],
  );

  const runEnrichmentBatch = useCallback(
    async (confirmed: PlateCandidate[]) => {
      if (confirmed.length === 0) return;

      const capped = confirmed.slice(0, MAX_BATCH_LOOKUPS);
      if (confirmed.length > MAX_BATCH_LOOKUPS) {
        showToast(`Batch capped at ${MAX_BATCH_LOOKUPS} vehicles per run to protect API quotas.`);
      }

      const newItems: ScanBatchItem[] = capped.map((candidate) => {
        // On multi-car batches (2+ vehicles), NEVER auto-fire paid One Auto API calls on
        // background cars (#6, #21) — run free DVLA/MOT + Buy Score first, then let the user
        // tap "Run Official Check" on the specific cars they want to spend a credit on!
        const isSingleScan = capped.length === 1;
        const alreadyUnlocked = billingProfile.unlockedVrms.includes(candidate.normalised);
        const allowPaid =
          (isSingleScan && planCaps.shouldAutoFetchPaidApis(candidate.normalised)) ||
          alreadyUnlocked ||
          candidate.normalised === 'AB21ABC';

        return {
          id: makeId('batch'),
          candidate: { ...candidate, confirmed: true },
          stages: {
            ocr: 'success',
            vehicle: 'running',
            osint: 'pending',
            salvage: allowPaid ? 'running' : 'idle',
            provenance: allowPaid ? 'pending' : 'idle',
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
      });

      setBatchItems((prev) => {
        const incomingVrms = new Set(newItems.map((i) => i.candidate.normalised));
        const retained = prev.filter((item) => !incomingVrms.has(item.candidate.normalised));
        return [...newItems, ...retained];
      });
      setSelectedBatchId((prev) => prev ?? newItems[0]?.id ?? null);

      const modeSnapshot = apiMode;
      // Concurrency-capped worker pool (max 3 simultaneous lookups, #23)
      const queue = [...newItems];
      const workers = Array.from(
        { length: Math.min(MAX_CONCURRENT_LOOKUPS, queue.length) },
        async () => {
          while (queue.length > 0) {
            const nextItem = queue.shift();
            if (!nextItem) break;
            const allowPaid = nextItem.stages.salvage === 'running';
            await enrichSingleItem(nextItem, modeSnapshot, allowPaid);
          }
        },
      );
      await Promise.allSettled(workers);
      if (user?.id) {
        void fetchUserBillingProfile(user.id).then(setBillingProfile);
      }
    },
    [apiMode, billingProfile.unlockedVrms, enrichSingleItem, planCaps, showToast, user?.id],
  );

  /** Retry only Stage B (DVLA + DVSA) without disturbing existing OSINT results */
  const handleRetryVehicle = useCallback(
    async (itemId: string) => {
      const target = batchItems.find((b) => b.id === itemId);
      if (!target) return;

      setBatchItems((prev) =>
        prev.map((row) =>
          row.id === itemId
            ? { ...row, stages: { ...row.stages, vehicle: 'running' } }
            : row,
        ),
      );

      try {
        const vehicleData = await lookupVehicle(target.candidate.normalised, { mode: apiMode });
        const vehicleStage = classifyVehicleStage(vehicleData);

        setBatchItems((prev) =>
          prev.map((row) => {
            if (row.id !== itemId) return row;
            const updated: ScanBatchItem = {
              ...row,
              vehicleData,
              stages: { ...row.stages, vehicle: vehicleStage },
              errors: mergeStageErrors(row.errors, ['dvla', 'dvsa'], vehicleData.errors),
              completedAt: new Date().toISOString(),
            };
            setHistory((histPrev) => upsertScanHistoryEntry(histPrev, updated));
            return updated;
          }),
        );
      } catch (err) {
        const errItem = toSourceError(err, 'dvla');
        setBatchItems((prev) =>
          prev.map((row) =>
            row.id === itemId
              ? {
                  ...row,
                  stages: { ...row.stages, vehicle: 'error' },
                  errors: mergeStageErrors(row.errors, ['dvla', 'dvsa'], [errItem]),
                }
              : row,
          ),
        );
      }
    },
    [apiMode, batchItems],
  );

  /** Retry only Stage C (OSINT) while preserving existing DVLA/DVSA records */
  const handleRetryOsint = useCallback(
    async (itemId: string) => {
      const target = batchItems.find((b) => b.id === itemId);
      if (!target) return;

      setBatchItems((prev) =>
        prev.map((row) =>
          row.id === itemId
            ? { ...row, stages: { ...row.stages, osint: 'running' } }
            : row,
        ),
      );

      try {
        const osintData = await searchVehicleOsint(
          {
            vrm: target.candidate.normalised,
            includeFullGuide: Boolean(target.osintData?.premium_full_guide),
            vehicleContext: buildVehicleOsintContext(target.vehicleData),
          },
          { mode: apiMode },
        );
        const osintStage = classifyOsintStage(osintData);

        setBatchItems((prev) =>
          prev.map((row) => {
            if (row.id !== itemId) return row;
            const updated: ScanBatchItem = {
              ...row,
              osintData,
              stages: { ...row.stages, osint: osintStage },
              errors: mergeStageErrors(row.errors, ['osint'], osintData.errors),
              completedAt: new Date().toISOString(),
            };
            setHistory((histPrev) => upsertScanHistoryEntry(histPrev, updated));
            return updated;
          }),
        );
      } catch (err) {
        const errItem = toSourceError(err, 'osint');
        setBatchItems((prev) =>
          prev.map((row) =>
            row.id === itemId
              ? {
                  ...row,
                  stages: { ...row.stages, osint: 'error' },
                  errors: mergeStageErrors(row.errors, ['osint'], [errItem]),
                }
              : row,
          ),
        );
      }
    },
    [apiMode, batchItems],
  );

  /** Retry only Stage D (One Auto API SalvageGuide) */
  const handleRetrySalvage = useCallback(
    async (itemId: string) => {
      const target = batchItems.find((b) => b.id === itemId);
      if (!target) return;

      setBatchItems((prev) =>
        prev.map((row) =>
          row.id === itemId
            ? { ...row, salvageError: null, stages: { ...row.stages, salvage: 'running' } }
            : row,
        ),
      );

      try {
        const salvageData = await fetchVehicleSalvage(target.candidate.normalised, {
          mode: apiMode,
        });
        setBatchItems((prev) =>
          prev.map((row) => {
            if (row.id !== itemId) return row;
            const updated: ScanBatchItem = {
              ...row,
              salvageData,
              salvageError: null,
              stages: { ...row.stages, salvage: 'success' },
              completedAt: new Date().toISOString(),
            };
            setHistory((histPrev) => upsertScanHistoryEntry(histPrev, updated));
            return updated;
          }),
        );
      } catch (err) {
        const message = err instanceof Error ? err.message : 'SalvageGuide lookup failed.';
        setBatchItems((prev) =>
          prev.map((row) =>
            row.id === itemId
              ? {
                  ...row,
                  salvageData: null,
                  salvageError: message,
                  stages: { ...row.stages, salvage: 'error' },
                }
              : row,
          ),
        );
      }
    },
    [apiMode, batchItems],
  );

  /** Retry only Stage E (One Auto API Experian AutoCheck Provenance + Auto Trader Valuation) */
  const handleRetryProvenance = useCallback(
    async (itemId: string) => {
      const target = batchItems.find((b) => b.id === itemId);
      if (!target) return;

      setBatchItems((prev) =>
        prev.map((row) =>
          row.id === itemId
            ? {
                ...row,
                provenanceError: null,
                stages: { ...row.stages, provenance: 'running' },
              }
            : row,
        ),
      );

      const latestMileage = target.vehicleData?.dvsa?.motTests?.find(
        (t) => typeof t.odometerValue === 'number' && t.odometerValue > 0,
      )?.odometerValue;

      try {
        const provenanceData = await fetchVehicleProvenance(
          target.candidate.normalised,
          latestMileage,
          { mode: apiMode },
        );
        setBatchItems((prev) =>
          prev.map((row) => {
            if (row.id !== itemId) return row;
            const updated: ScanBatchItem = {
              ...row,
              provenanceData,
              provenanceError: null,
              stages: { ...row.stages, provenance: 'success' },
              completedAt: new Date().toISOString(),
            };
            setHistory((histPrev) => upsertScanHistoryEntry(histPrev, updated));
            return updated;
          }),
        );
      } catch (err) {
        const message =
          err instanceof Error ? err.message : 'Official provenance & valuation lookup failed.';
        setBatchItems((prev) =>
          prev.map((row) =>
            row.id === itemId
              ? {
                  ...row,
                  provenanceData: null,
                  provenanceError: message,
                  stages: { ...row.stages, provenance: 'error' },
                }
              : row,
          ),
        );
      }
    },
    [apiMode, batchItems],
  );

  /** Explicit user-triggered Official Paid Check (Experian + Auto Trader + SalvageGuide) (#6, #21) */
  const handleRunPaidChecks = useCallback(
    async (itemId: string) => {
      const target = batchItems.find((b) => b.id === itemId);
      if (!target) return;
      if (target.stages.provenance === 'running' || target.stages.salvage === 'running') return;

      if (!planCaps.canAccessBuyerPass) {
        openPaywall(itemId);
        return;
      }

      setBatchItems((prev) =>
        prev.map((row) =>
          row.id === itemId
            ? {
                ...row,
                provenanceError: null,
                salvageError: null,
                stages: {
                  ...row.stages,
                  provenance: 'running',
                  salvage: 'running',
                  osint: row.osintData ? row.stages.osint : 'running',
                },
              }
            : row,
        ),
      );

      const latestMileage = target.vehicleData?.dvsa?.motTests?.find(
        (t) => typeof t.odometerValue === 'number' && t.odometerValue > 0,
      )?.odometerValue;
      const make = target.vehicleData?.dvla?.make ?? target.vehicleData?.dvsa?.make;
      const year = target.vehicleData?.dvla?.yearOfManufacture;
      const shouldRunOsint = !target.osintData || !target.osintData.premium_full_guide;

      const [provSettled, salvSettled, osintSettled] = await Promise.allSettled([
        fetchVehicleProvenance(target.candidate.normalised, latestMileage, {
          mode: apiMode,
          make,
          yearOfManufacture: year,
        }),
        fetchVehicleSalvage(target.candidate.normalised, {
          mode: apiMode,
          make,
          yearOfManufacture: year,
        }),
        shouldRunOsint
          ? searchVehicleOsint(
              {
                vrm: target.candidate.normalised,
                includeFullGuide: true,
                vehicleContext: buildVehicleOsintContext(target.vehicleData),
              },
              { mode: apiMode },
            )
          : Promise.resolve(target.osintData!),
      ]);

      const provData = provSettled.status === 'fulfilled' ? provSettled.value : null;
      const provErr =
        provSettled.status === 'rejected'
          ? provSettled.reason instanceof Error
            ? provSettled.reason.message
            : 'Provenance lookup failed.'
          : null;
      const salvData = salvSettled.status === 'fulfilled' ? salvSettled.value : null;
      const salvErr =
        salvSettled.status === 'rejected'
          ? salvSettled.reason instanceof Error
            ? salvSettled.reason.message
            : 'Salvage lookup failed.'
          : null;
      const osintData = osintSettled.status === 'fulfilled' ? osintSettled.value : null;

      setBatchItems((prev) =>
        prev.map((row) => {
          if (row.id !== itemId) return row;
          const updated: ScanBatchItem = {
            ...row,
            provenanceData: provData ?? row.provenanceData,
            provenanceError: provErr,
            salvageData: salvData ?? row.salvageData,
            salvageError: salvErr,
            osintData: osintData ?? row.osintData,
            stages: {
              ...row.stages,
              provenance: provData
                ? provData.errors.length > 0
                  ? 'partial'
                  : 'success'
                : 'error',
              salvage: salvData ? 'success' : 'error',
              osint: osintData ? classifyOsintStage(osintData) : shouldRunOsint ? 'error' : row.stages.osint,
            },
            completedAt: new Date().toISOString(),
          };
          setHistory((histPrev) => upsertScanHistoryEntry(histPrev, updated, user?.id));
          if (user?.id && (provData || salvData)) {
            void saveCloudReportSnapshot(user.id, updated);
          }
          return updated;
        }),
      );

      if (user?.id) {
        void fetchUserBillingProfile(user.id).then(setBillingProfile);
      }
    },
    [apiMode, batchItems, openPaywall, planCaps.canAccessBuyerPass, user?.id],
  );

  /** Re-runs valuation using buyer-supplied actual odometer mileage (#12) */
  const handleRevalueMileage = useCallback(
    async (itemId: string, actualMileage: number) => {
      const target = batchItems.find((b) => b.id === itemId);
      if (!target) return;
      if (target.stages.provenance === 'running') return;

      setBatchItems((prev) =>
        prev.map((row) =>
          row.id === itemId
            ? { ...row, provenanceError: null, stages: { ...row.stages, provenance: 'running' } }
            : row,
        ),
      );

      try {
        const provenanceData = await fetchVehicleProvenance(
          target.candidate.normalised,
          actualMileage,
          {
            mode: apiMode,
            make: target.vehicleData?.dvla?.make ?? target.vehicleData?.dvsa?.make,
            yearOfManufacture: target.vehicleData?.dvla?.yearOfManufacture,
            forceLive: true,
          },
        );
        setBatchItems((prev) =>
          prev.map((row) => {
            if (row.id !== itemId) return row;
            const updated: ScanBatchItem = {
              ...row,
              provenanceData,
              provenanceError: null,
              stages: {
                ...row.stages,
                provenance: provenanceData.errors.length > 0 ? 'partial' : 'success',
              },
              completedAt: new Date().toISOString(),
            };
            setHistory((histPrev) => upsertScanHistoryEntry(histPrev, updated, user?.id));
            return updated;
          }),
        );
        showToast(`Valuation updated for ${actualMileage.toLocaleString('en-GB')} miles.`);
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Re-valuation failed.';
        setBatchItems((prev) =>
          prev.map((row) =>
            row.id === itemId
              ? { ...row, provenanceError: message, stages: { ...row.stages, provenance: 'error' } }
              : row,
          ),
        );
      }
    },
    [apiMode, batchItems, showToast, user?.id],
  );

  /** Requests the Paid Full Buying Guide (server-verified entitlement + cached in vehicle_buying_guides) */
  const handleUnlockFullGuide = useCallback(
    async (itemId: string) => {
      const target = batchItems.find((b) => b.id === itemId);
      if (!target) return;

      setBatchItems((prev) =>
        prev.map((row) =>
          row.id === itemId
            ? { ...row, stages: { ...row.stages, osint: 'running' } }
            : row,
        ),
      );

      try {
        const osintData = await searchVehicleOsint(
          {
            vrm: target.candidate.normalised,
            includeFullGuide: true,
            vehicleContext: buildVehicleOsintContext(target.vehicleData),
          },
          { mode: apiMode },
        );
        const osintStage = classifyOsintStage(osintData);

        if (!osintData.premium_full_guide) {
          setPaywallTargetItemId(itemId);
          setPaywallOpen(true);
        }

        setBatchItems((prev) =>
          prev.map((row) => {
            if (row.id !== itemId) return row;
            const updated: ScanBatchItem = {
              ...row,
              osintData,
              stages: { ...row.stages, osint: osintStage },
              errors: mergeStageErrors(row.errors, ['osint'], osintData.errors),
              completedAt: new Date().toISOString(),
            };
            setHistory((histPrev) => upsertScanHistoryEntry(histPrev, updated));
            return updated;
          }),
        );
      } catch (err) {
        const errItem = toSourceError(err, 'osint');
        setBatchItems((prev) =>
          prev.map((row) =>
            row.id === itemId
              ? {
                  ...row,
                  stages: { ...row.stages, osint: 'error' },
                  errors: mergeStageErrors(row.errors, ['osint'], [errItem]),
                }
              : row,
          ),
        );
      }
    },
    [apiMode, batchItems, showToast],
  );

  /**
   * Processes one or more optimised images through Stage A OCR extraction and populates
   * the Triage & Confirmation Strip, handling per-image failures gracefully.
   */
  const handleOptimisedImages = useCallback(
    async (images: OptimisedImageResult[], source: PlateCandidate['source']) => {
      if (images.length === 0) return;
      setLastImage(images[images.length - 1] ?? null);
      setOcrError(null);
      setIsExtracting(true);

      try {
        const settled = await Promise.allSettled(
          images.map((img) =>
            extractPlates(
              { imageBase64: img.base64, mimeType: img.mimeType },
              { fileName: img.fileName, mode: apiMode },
            ),
          ),
        );

        const nextCandidates: PlateCandidate[] = [];
        const seen = new Set<string>();
        const failedMessages: string[] = [];

        settled.forEach((outcome, idx) => {
          const imgName = images[idx]?.fileName;
          if (outcome.status === 'rejected') {
            const err = toSourceError(outcome.reason, 'ocr');
            failedMessages.push(`${imgName ?? 'Photo'}: ${err.message}`);
            return;
          }

          for (const plate of outcome.value.plates) {
            if (seen.has(plate.normalised)) continue;
            seen.add(plate.normalised);
            nextCandidates.push({
              ...plate,
              id: makeId('cand'),
              confirmed: !plate.ambiguousChars,
              source,
              sourceImageName: imgName,
            });
          }
        });

        if (failedMessages.length > 0) {
          setOcrError(failedMessages.join(' · '));
        }

        if (nextCandidates.length > 0) {
          setCandidates((prev) => {
            const existing = new Set(prev.map((p) => p.normalised));
            return [...prev, ...nextCandidates.filter((c) => !existing.has(c.normalised))];
          });

          showToast(
            `Detected ${nextCandidates.length} UK plate${nextCandidates.length === 1 ? '' : 's'} — review in Triage Strip`,
          );
        } else if (failedMessages.length === 0) {
          showToast('No legible UK registration plates found in image — enter manually below');
        }
      } finally {
        setIsExtracting(false);
      }
    },
    [apiMode, showToast],
  );

  // Global Cmd+V / Ctrl+V clipboard image paste listener
  useEffect(() => {
    const onPaste = async (event: ClipboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)
      ) {
        return;
      }

      const images = await extractImagesFromPasteEvent(event);
      if (images.length > 0) {
        event.preventDefault();
        setActiveScreen('capture');
        await handleOptimisedImages(images, 'paste');
      }
    };

    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [handleOptimisedImages]);

  const handleCameraSnap = async () => {
    const img = await captureSinglePhoto();
    if (img) {
      await handleOptimisedImages([img], 'camera');
    }
  };

  const handleGalleryPick = async () => {
    const imgs = await pickGalleryImages();
    if (imgs.length > 0) {
      await handleOptimisedImages(imgs, 'upload');
    }
  };

  const handleDropFiles = async (event: DragEvent<HTMLDivElement>) => {
    const imgs = await extractImagesFromDropEvent(event.nativeEvent);
    if (imgs.length > 0) {
      await handleOptimisedImages(imgs, 'upload');
    }
  };

  const handleLoadDemoForecourt = async () => {
    setOcrError(null);
    setIsExtracting(true);
    await new Promise((r) => setTimeout(r, 420));
    const demoCandidates: PlateCandidate[] = DEMO_EXTRACTED_PLATES.map((p) => ({
      ...p,
      id: makeId('demo'),
      confirmed: !p.ambiguousChars,
      source: 'demo',
      sourceImageName: 'uk-forecourt-demo.jpg',
    }));
    setCandidates(demoCandidates);
    setIsExtracting(false);
    showToast('Loaded 3-plate UK forecourt fixture — verify GX19 PWO or launch batch lookup');
  };

  const handleManualBatchSubmit = async (rawInput: string) => {
    const vrms = parseBatchVrmInput(rawInput);
    if (vrms.length === 0) return;

    const manualCandidates: PlateCandidate[] = vrms.map((clean) => ({
      id: makeId('manual'),
      rawText: clean,
      normalised: clean,
      formatted: formatUkVrm(clean),
      confidence: 1,
      vehicleHint: 'Direct VRM entry',
      ambiguousChars: false,
      confirmed: true,
      source: 'manual',
    }));

    await runEnrichmentBatch(manualCandidates);
  };

  const handleUpdateCandidateVrm = (id: string, nextVrm: string) => {
    const clean = normaliseVrm(nextVrm);
    setCandidates((prev) =>
      prev.map((c) =>
        c.id === id
          ? {
              ...c,
              normalised: clean,
              formatted: formatUkVrm(clean),
              ambiguousChars: false,
              confidence: 1,
              confirmed: true,
            }
          : c,
      ),
    );
  };

  const handleRemoveCandidate = (id: string) => {
    setCandidates((prev) => prev.filter((c) => c.id !== id));
  };

  const handleAddManualCandidate = (vrm: string, hint: string) => {
    const clean = normaliseVrm(vrm);
    if (clean.length < 2) return;
    setCandidates((prev) => [
      ...prev,
      {
        id: makeId('triage'),
        rawText: vrm,
        normalised: clean,
        formatted: formatUkVrm(clean),
        confidence: 1,
        vehicleHint: hint,
        ambiguousChars: false,
        confirmed: true,
        source: 'manual',
      },
    ]);
  };

  const handleRunConfirmedLookup = async () => {
    if (candidates.length === 0) return;
    const toRun = [...candidates];
    setCandidates([]);
    await runEnrichmentBatch(toRun);
  };

  const handleOpenDossier = (itemId: string) => {
    setSelectedBatchId(itemId);
    setActiveDossierTab('summary');
    setActiveScreen('dossier');
  };

  const handleOpenHistoryEntry = (entry: ScanHistoryEntry) => {
    const existing = batchItems.find((b) => b.candidate.normalised === entry.normalisedVrm);
    if (existing) {
      setSelectedBatchId(existing.id);
      setActiveDossierTab('summary');
      setActiveScreen('dossier');
      return;
    }

    const hydrated: ScanBatchItem = {
      id: makeId('hist'),
      candidate: {
        id: entry.id,
        rawText: entry.vrm,
        normalised: entry.normalisedVrm,
        formatted: entry.vrm,
        confidence: 1,
        vehicleHint: `${entry.colour} ${entry.make} ${entry.model}`.trim(),
        ambiguousChars: false,
        confirmed: true,
        source: entry.source,
      },
      stages: {
        ocr: 'success',
        vehicle: entry.vehicleData ? classifyVehicleStage(entry.vehicleData) : 'idle',
        osint: entry.osintData ? classifyOsintStage(entry.osintData) : 'idle',
        salvage: entry.salvageData ? 'success' : 'idle',
        provenance: entry.provenanceData ? 'success' : 'idle',
      },
      vehicleData: entry.vehicleData,
      osintData: entry.osintData,
      salvageData: entry.salvageData ?? null,
      salvageError: null,
      provenanceData: entry.provenanceData ?? null,
      provenanceError: null,
      errors: [
        ...(entry.vehicleData?.errors ?? []),
        ...(entry.osintData?.errors ?? []),
      ],
      startedAt: entry.scannedAt,
      completedAt: entry.scannedAt,
    };

    setBatchItems((prev) => [hydrated, ...prev]);
    setSelectedBatchId(hydrated.id);
    setActiveDossierTab('summary');
    setActiveScreen('dossier');
  };

  const selectedBatchItem = useMemo(
    () => batchItems.find((b) => b.id === selectedBatchId) ?? batchItems[0] ?? null,
    [batchItems, selectedBatchId],
  );

  return (
    <ProtectedRoute>
      <div className="min-h-screen bg-[#F5F7FB] text-slate-900">
        <HeaderNav
          activeScreen={activeScreen}
          onSelectScreen={setActiveScreen}
          capabilities={capabilities}
          apiMode={apiMode}
          isLiveConfigured={apiConnection.isLiveConfigured}
          onToggleApiMode={handleToggleApiMode}
          planTier={planTier}
          buyerPassCredits={billingProfile.buyerPassCredits}
          onOpenPaywall={() => openPaywall()}
        />

        {/* Horizontal multi-plate switcher visible on Capture & Dossier screens */}
        {activeScreen !== 'history' && (
          <BatchSwitcher
            items={batchItems}
            selectedId={selectedBatchItem?.id ?? null}
            onSelect={(id) => {
              setSelectedBatchId(id);
              setActiveScreen('dossier');
            }}
          />
        )}

        <main className="pb-24">
          {activeScreen === 'capture' && (
            <CaptureScreen
              candidates={candidates}
              batchItems={batchItems}
              lastImage={lastImage}
              isExtracting={isExtracting}
              ocrError={ocrError}
              onDismissOcrError={() => setOcrError(null)}
              burstMode={burstMode}
              onToggleBurstMode={() => {
                if (!planCaps.canAccessTradePro) {
                  openPaywall();
                  return;
                }
                setBurstMode((v) => !v);
              }}
              canAccessTradePro={planCaps.canAccessTradePro}
              onUnlockTradePro={() => openPaywall()}
              onCameraSnap={handleCameraSnap}
              onGalleryPick={handleGalleryPick}
              onDropFiles={handleDropFiles}
              onLoadDemoForecourt={handleLoadDemoForecourt}
              onManualBatchSubmit={handleManualBatchSubmit}
              onUpdateCandidateVrm={handleUpdateCandidateVrm}
              onRemoveCandidate={handleRemoveCandidate}
              onAddManualCandidate={handleAddManualCandidate}
              onRunConfirmedLookup={handleRunConfirmedLookup}
              onClearTriage={() => setCandidates([])}
              onOpenDossier={handleOpenDossier}
              watchlist={watchlist}
              onToggleWatchlist={handleToggleWatchlist}
            />
          )}

          {activeScreen === 'dossier' && (
            <DossierScreen
              item={selectedBatchItem}
              activeTab={activeDossierTab}
              apiMode={apiMode}
              canAccessBuyerPass={planCaps.canAccessBuyerPass}
              canAccessTradePro={planCaps.canAccessTradePro}
              isVehicleUnlocked={Boolean(
                selectedBatchItem &&
                  billingProfile.unlockedVrms.includes(selectedBatchItem.candidate.normalised),
              )}
              onOpenPaywall={() => openPaywall(selectedBatchItem?.id)}
              onRunPaidCheck={handleRunPaidChecks}
              onRevalueMileage={handleRevalueMileage}
              isWatchlisted={Boolean(
                selectedBatchItem &&
                  watchlist.some(
                    (w) => w.normalisedVrm === selectedBatchItem.candidate.normalised,
                  ),
              )}
              onToggleWatchlist={handleToggleWatchlist}
              onSelectTab={setActiveDossierTab}
              onBackToCapture={() => setActiveScreen('capture')}
              onRetryVehicle={handleRetryVehicle}
              onRetryOsint={handleRetryOsint}
              onRetrySalvage={handleRetrySalvage}
              onRetryProvenance={handleRetryProvenance}
              onRequestFullGuide={handleUnlockFullGuide}
            />
          )}

          {activeScreen === 'history' && (
            <HistoryScreen
              entries={history}
              onOpenEntry={handleOpenHistoryEntry}
              onDeleteEntry={(id) => {
                const entry = history.find((h) => h.id === id);
                if (user?.id && entry?.cloudReportId && !entry.isPaid) {
                  void deleteCloudFreeReport(user.id, entry.cloudReportId);
                }
                setHistory((prev) => deleteHistoryEntry(prev, id, user?.id));
              }}
              onClearAll={() => {
                clearScanHistory(user?.id);
                setHistory((prev) => prev.filter((e) => e.isPaid));
              }}
            />
          )}
        </main>

        {/* Native Android Material-style Bottom Navigation */}
        <BottomNav
          activeScreen={activeScreen}
          onSelectScreen={setActiveScreen}
          batchCount={batchItems.length}
          historyCount={history.length}
          hasSelectedVehicle={selectedBatchItem !== null}
        />

        {/* Lazy-loaded Stripe (Web) / Google Play Billing (Android) Upgrade Paywall */}
        {paywallOpen && (
          <Suspense fallback={null}>
            <LazyPaywallModal
              open={paywallOpen}
              currentPlan={planTier}
              buyerPassCredits={billingProfile.buyerPassCredits}
              tradeProUsed={billingProfile.tradeProUsed}
              tradeProLimit={billingProfile.tradeProLimit}
              onClose={() => setPaywallOpen(false)}
              onRefreshEntitlement={refreshEntitlement}
              onAlreadyEntitledRetry={
                paywallTargetItemId
                  ? () => handleUnlockFullGuide(paywallTargetItemId)
                  : undefined
              }
            />
          </Suspense>
        )}

        {/* Clean Android Snackbar Toast above BottomNav */}
        {toastMessage && (
          <div
            role="status"
            className="fixed bottom-20 left-1/2 z-50 w-[calc(100%-2rem)] max-w-md -translate-x-1/2 rounded-2xl bg-slate-900 px-4 py-3 text-center text-xs font-medium text-white shadow-lg"
          >
            {toastMessage}
          </div>
        )}
      </div>
    </ProtectedRoute>
  );
}

export default App;
