import { errorResponse, handleCorsPreflight, jsonResponse } from '../_shared/cors.ts';
import {
  checkOperationalSpendCap,
  checkUserRateLimit,
  getSupabaseServerConfig,
  logApiUsage,
  requireAuthenticatedUser,
} from '../_shared/auth.ts';
import {
  checkVehiclePaidAccess,
  commitVehiclePaidCredit,
  releaseVehiclePaidCredit,
  reserveVehiclePaidCredit,
} from '../_shared/entitlements.ts';
import {
  calculateRetailSupplierCostTotals,
  extractBestSolifiIdsCode,
  isChargeableOneAutoHttpStatus,
  isPureElectricVehicle,
  mapAnnualRoadTax,
  mapAutoPredictLifespan,
  mapBregoCurrentAndFuture,
  mapBregoDesirability,
  mapCazanaPreviousAdverts,
  mapCombinedRecalls,
  mapExperianMileage,
  mapMarketCheckComparables,
  mapServiceHistoryEvents,
  mapSolifiFuelCost,
  mapSolifiServiceSchedule,
  mapSolifiSmrBudget,
  mapSolifiStandardEquipment,
  mapSolifiTechnicalData,
  mapTaxiHistory,
  RETAIL_SPEC_BY_KEY,
  type AnnualRoadTaxData,
  type AutoPredictLifespanData,
  type BregoCombinedValuationData,
  type BregoDesirabilityRegion,
  type CombinedRecallData,
  type ComparableAdvertItem,
  type HistoricalAdvertItem,
  type IndependentMileageObservation,
  type ManufacturerServiceHistoryData,
  type RetailStreamKey,
  type RetailStreamOutcome,
  type SolifiFuelCostData,
  type SolifiServiceScheduleData,
  type SolifiSmrBudgetData,
  type SolifiStandardEquipmentItem,
  type SolifiTechnicalSpecData,
  type TaxiHistoryData,
} from '../_shared/retailOneAutoSpec.ts';

const DEFAULT_ONE_AUTO_BASE = 'https://api.oneautoapi.com';
const SANDBOX_TEST_VRMS = new Set(['AB21ABC']);
const TIMEOUT_MS = 16_000;
const SHORT_DEDUP_TTL_MS = 15 * 60 * 1000; // 15-min dedup to prevent repeat spend on refresh
const DERIVATIVE_CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30-day static Solifi derivative spec cache
const RATE_LIMIT_PER_HOUR = 60;
const DEFAULT_MILEAGE = 45_000;
const DEFAULT_MILES_PER_ANNUM = 10_000;
const DEFAULT_SMR_TERM_MONTHS = 36;
const DEFAULT_POSTCODE = 'CV11AA';
const DEFAULT_RADIUS_MILES = 100;

interface EnhancedRequest {
  action?: 'fetch' | 'poll_service_history';
  vrm: string;
  vin?: string;
  make?: string;
  yearOfManufacture?: number;
  fuelType?: string;
  firstRegistrationDate?: string;
  currentMileage?: number;
  milesPerAnnum?: number;
  postcode?: string;
  forceLive?: boolean;
  requestId?: string;
}

interface OneAutoCallResult {
  ok: boolean;
  status: number;
  timedOut: boolean;
  latencyMs: number;
  payload: Record<string, unknown> | null;
}

interface SupplierCallLogEntry {
  report_request_id: string;
  user_id: string;
  vrm: string;
  stream_key: RetailStreamKey;
  provider: string;
  endpoint: string;
  http_status: number;
  outcome_status: RetailStreamOutcome;
  cached: boolean;
  chargeable: boolean;
  est_cost_prepay_pence: number;
  est_cost_business_pence: number;
  est_cost_enterprise_pence: number;
  latency_ms: number;
  error_summary: string | null;
}

function normalizeVrm(raw: string): string {
  return raw.trim().toUpperCase().replace(/\s+/g, '');
}

function randomHexToken(bytes = 24): string {
  const arr = new Uint8Array(bytes);
  crypto.getRandomValues(arr);
  return Array.from(arr, (b) => b.toString(16).padStart(2, '0')).join('');
}

function futureIsoDateMonths(monthsAhead: number): string {
  const d = new Date();
  d.setUTCMonth(d.getUTCMonth() + monthsAhead);
  return d.toISOString().slice(0, 10);
}

async function callOneAuto(url: string, apiKey: string): Promise<OneAutoCallResult> {
  const started = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      method: 'GET',
      signal: controller.signal,
      headers: {
        'x-api-key': apiKey,
        Accept: 'application/json',
      },
    });
    const text = await res.text().catch(() => '');
    let payload: Record<string, unknown> | null = null;
    if (text.trim().length > 0) {
      try {
        payload = JSON.parse(text) as Record<string, unknown>;
      } catch {
        payload = null;
      }
    }
    return {
      ok: res.ok,
      status: res.status,
      timedOut: false,
      latencyMs: Date.now() - started,
      payload,
    };
  } catch (err) {
    const timedOut = err instanceof DOMException && err.name === 'AbortError';
    return {
      ok: false,
      status: timedOut ? 504 : 502,
      timedOut,
      latencyMs: Date.now() - started,
      payload: null,
    };
  } finally {
    clearTimeout(timer);
  }
}

function classifyFailureOutcome(res: OneAutoCallResult): RetailStreamOutcome {
  if (res.timedOut) return 'supplier_timeout';
  if (res.status === 204 || res.status === 404) return 'unavailable';
  if (res.status === 202) return 'pending';
  if (res.ok && res.payload?.success !== true) return 'invalid_response';
  return 'unavailable';
}

function extractResultObj(payload: Record<string, unknown> | null): Record<string, unknown> | null {
  if (!payload || payload.success !== true) return null;
  return payload.result && typeof payload.result === 'object' && !Array.isArray(payload.result)
    ? (payload.result as Record<string, unknown>)
    : null;
}

function buildCallLog(params: {
  reportRequestId: string;
  userId: string;
  vrm: string;
  streamKey: RetailStreamKey;
  httpStatus: number;
  outcomeStatus: RetailStreamOutcome;
  cached: boolean;
  latencyMs: number;
  errorSummary?: string | null;
}): SupplierCallLogEntry {
  const spec = RETAIL_SPEC_BY_KEY[params.streamKey];
  const chargeable = isChargeableOneAutoHttpStatus(params.httpStatus, params.cached);
  return {
    report_request_id: params.reportRequestId,
    user_id: params.userId,
    vrm: params.vrm,
    stream_key: params.streamKey,
    provider: spec.provider,
    endpoint: spec.endpoint,
    http_status: params.httpStatus,
    outcome_status: params.outcomeStatus,
    cached: params.cached,
    chargeable,
    est_cost_prepay_pence: chargeable ? spec.prepayPence : 0,
    est_cost_business_pence: chargeable ? spec.businessPence : 0,
    est_cost_enterprise_pence: chargeable ? spec.enterprisePence : 0,
    latency_ms: Math.max(0, Math.round(params.latencyMs)),
    error_summary: params.errorSummary ? params.errorSummary.slice(0, 300) : null,
  };
}

async function flushSupplierCallLogs(logs: SupplierCallLogEntry[]): Promise<void> {
  if (logs.length === 0) return;
  const cfg = getSupabaseServerConfig();
  if (!cfg?.serviceKey) return;
  try {
    await fetch(`${cfg.supabaseUrl}/rest/v1/retail_supplier_call_logs`, {
      method: 'POST',
      headers: {
        apikey: cfg.serviceKey,
        Authorization: `Bearer ${cfg.serviceKey}`,
        'Content-Type': 'application/json',
        Prefer: 'return=minimal',
      },
      body: JSON.stringify(logs),
    });
  } catch {
    // Non-blocking audit write
  }
}

Deno.serve(async (req: Request): Promise<Response> => {
  const preflight = handleCorsPreflight(req);
  if (preflight) return preflight;

  if (req.method !== 'POST') {
    return errorResponse('Method not allowed. Use POST.', 405, undefined, req);
  }

  const startedAt = Date.now();
  const auth = await requireAuthenticatedUser(req);
  if (!auth.ok) {
    return jsonResponse({ success: false, error: auth.message }, auth.status, req);
  }

  let body: EnhancedRequest;
  try {
    body = (await req.json()) as EnhancedRequest;
  } catch {
    return errorResponse('Invalid JSON request body.', 400, undefined, req);
  }

  const vrm = normalizeVrm(body.vrm ?? '');
  if (!/^[A-Z0-9]{2,8}$/.test(vrm)) {
    return errorResponse('Provide a valid UK registration mark (vrm).', 400, undefined, req);
  }

  const cfg = getSupabaseServerConfig();
  const dbHeaders = cfg?.serviceKey
    ? {
        apikey: cfg.serviceKey,
        Authorization: `Bearer ${cfg.serviceKey}`,
        'Content-Type': 'application/json',
      }
    : null;

  // =========================================================================
  // Free async polling action for Manufacturer Digital Service History status
  // =========================================================================
  if (body.action === 'poll_service_history') {
    if (!cfg || !dbHeaders) {
      return errorResponse('Database configuration unavailable.', 503, undefined, req);
    }
    const jobRes = await fetch(
      `${cfg.supabaseUrl}/rest/v1/retail_service_history_jobs?user_id=eq.${encodeURIComponent(auth.user.id)}&vrm=eq.${encodeURIComponent(vrm)}&order=created_at.desc&limit=1`,
      { headers: dbHeaders },
    );
    const jobs = jobRes.ok
      ? ((await jobRes.json().catch(() => [])) as Array<{
          id: string;
          status: 'pending' | 'completed' | 'unavailable' | 'failed';
          vin: string | null;
          service_events: unknown[];
          error_message: string | null;
        }>)
      : [];
    const job = jobs[0];
    if (!job) {
      return jsonResponse(
        {
          success: true,
          serviceHistory: {
            status: 'unavailable',
            vin: null,
            events: [],
            note: 'No active manufacturer service history request found for this vehicle.',
          } satisfies ManufacturerServiceHistoryData,
        },
        200,
        req,
      );
    }

    const events = Array.isArray(job.service_events)
      ? mapServiceHistoryEvents({ service_events: job.service_events })
      : [];
    return jsonResponse(
      {
        success: true,
        serviceHistory: {
          jobId: job.id,
          status: job.status,
          vin: job.vin,
          events,
          note: job.error_message,
        } satisfies ManufacturerServiceHistoryData,
      },
      200,
      req,
    );
  }

  // Fail-closed hourly rate limit
  const withinLimit = await checkUserRateLimit(
    auth.user.id,
    'vehicle-retail-enhanced',
    RATE_LIMIT_PER_HOUR,
    { failClosed: true },
  );
  if (!withinLimit) {
    return errorResponse(
      'Hourly enhanced retail report rate limit exceeded. Please retry shortly.',
      429,
      undefined,
      req,
    );
  }

  const rawBaseUrl = (
    Deno.env.get('ONE_AUTO_API_BASE_URL')?.trim().replace(/^["']|["']$/g, '') ||
    DEFAULT_ONE_AUTO_BASE
  ).replace(/\/+$/, '');
  const baseUrl = rawBaseUrl.replace(/\/(carguide|experian|autotrader|brego|solifi|percayso|marketcheck|ezyvin|autopredict|oneauto)\/.*$/i, '');
  const isSandboxMode = baseUrl.toLowerCase().includes('sandbox.oneautoapi.com');
  const isElectric = isPureElectricVehicle(body.fuelType);

  // Sandbox safeguard: never serve fictional supplier data on real plates
  if (isSandboxMode && !SANDBOX_TEST_VRMS.has(vrm)) {
    return jsonResponse(
      {
        success: true,
        vrm,
        cached: false,
        sandboxMode: true,
        isElectricVehicle: isElectric,
        solifiIdsCode: null,
        independentMileage: [],
        taxiHistory: null,
        recalls: null,
        serviceHistory: {
          status: 'unavailable',
          vin: null,
          events: [],
          note: 'Sandbox mode blocks live supplier queries on non-sandbox registrations.',
        },
        historicalAdverts: [],
        bregoValuations: null,
        desirability: [],
        comparables: [],
        technicalSpec: null,
        standardEquipment: [],
        serviceSchedule: null,
        smrBudget: null,
        fuelCost: null,
        predictedLifespan: null,
        annualRoadTax: null,
        streamStatuses: {
          experian_mileage: 'not_performed',
          taxi_history: 'not_performed',
          combined_recalls: 'not_performed',
          oe_service_history: 'not_performed',
          cazana_previous_adverts: 'not_performed',
          brego_valuations: 'not_performed',
          brego_desirability: 'not_performed',
          marketcheck_comparables: 'not_performed',
          solifi_ids_code: 'not_performed',
          solifi_technical_data: 'not_performed',
          solifi_standard_equipment: 'not_performed',
          solifi_service_schedule: 'not_performed',
          solifi_smr_budget: 'not_performed',
          solifi_ppm_fuel_cost: isElectric ? 'unsupported_ev' : 'not_performed',
          autopredict_lifespan: 'not_performed',
          oneauto_vehicle_tax: 'not_performed',
        },
        errors: [],
        checkedAt: new Date().toISOString(),
      },
      200,
      req,
    );
  }

  // Entitlement enforcement:
  // If user already unlocked this VRM (e.g. via vehicle-provenance in the same report run),
  // reuse that verified unlock without deducting a second credit. Otherwise reserve atomically!
  let reservationId: number | null = null;
  let sharedReservation = false;

  if (!isSandboxMode) {
    const access = await checkVehiclePaidAccess(auth.user, vrm);
    if (!access.allowed) {
      return jsonResponse({ success: false, error: access.reason }, 402, req);
    }
    if (!access.alreadyUnlocked) {
      const idempotencyKey =
        req.headers.get('x-idempotency-key')?.trim() || body.requestId?.trim() || null;
      const reservation = await reserveVehiclePaidCredit(auth.user, vrm, {
        requestId: idempotencyKey,
        operation: 'vehicle-retail-enhanced',
      });
      if (!reservation.allowed) {
        return jsonResponse({ success: false, error: reservation.reason }, reservation.statusCode, req);
      }
      reservationId = reservation.reservationId;
      sharedReservation = reservation.sharedReservation;
    }
  }

  const safeRelease = async (reason: string) => {
    if (reservationId !== null && !sharedReservation) {
      await releaseVehiclePaidCredit(reservationId, reason);
    }
  };

  // Short 15-min dedup cache check so page reloads never re-incur £5.17 supplier charges
  if (!isSandboxMode && !body.forceLive && cfg && dbHeaders) {
    try {
      const cacheRes = await fetch(
        `${cfg.supabaseUrl}/rest/v1/retail_enhanced_cache?vrm=eq.${encodeURIComponent(vrm)}&limit=1`,
        { headers: dbHeaders },
      );
      const rows = cacheRes.ok
        ? ((await cacheRes.json().catch(() => [])) as Array<{
            make: string | null;
            year_of_manufacture: number | null;
            enhanced_payload: Record<string, unknown>;
            checked_at: string;
          }>)
        : [];
      const row = rows[0];
      if (row && Date.now() - Date.parse(row.checked_at) < SHORT_DEDUP_TTL_MS) {
        const makeMatch =
          !body.make || !row.make || body.make.toUpperCase() === row.make.toUpperCase();
        const yearMatch =
          !body.yearOfManufacture ||
          !row.year_of_manufacture ||
          body.yearOfManufacture === row.year_of_manufacture;
        if (makeMatch && yearMatch && row.enhanced_payload) {
          if (reservationId !== null) {
            await commitVehiclePaidCredit(reservationId, {
              make: body.make,
              year: body.yearOfManufacture,
            });
          }
          return jsonResponse(
            {
              ...row.enhanced_payload,
              cached: true,
              checkedAt: row.checked_at,
            },
            200,
            req,
          );
        }
      }
    } catch {
      // Proceed to live fetch
    }
  }

  // Operational spend circuit-breaker BEFORE live One Auto API calls
  const estTotals = calculateRetailSupplierCostTotals({ isElectricVehicle: isElectric });
  // Subtract Experian AutoCheck (110p) + SalvageGuide (10p) which are logged by their own functions
  const enhancedEstEnterprisePence = Math.max(0, estTotals.enterprisePence - 120);
  if (!isSandboxMode) {
    const spendGuard = await checkOperationalSpendCap(enhancedEstEnterprisePence);
    if (!spendGuard.allowed) {
      await safeRelease('operational_spend_cap');
      return errorResponse(
        spendGuard.reason || 'Paid vehicle intelligence lookups are temporarily paused.',
        503,
        undefined,
        req,
      );
    }
  }

  const oneAutoApiKey = Deno.env.get('ONE_AUTO_API_KEY')?.trim().replace(/^["']|["']$/g, '');
  if (!oneAutoApiKey) {
    await safeRelease('missing_one_auto_api_key');
    return errorResponse(
      'Server misconfiguration: live One Auto API credentials are not configured.',
      503,
      undefined,
      req,
    );
  }

  // Licensing gate: new live enhanced endpoints require explicit approval flag unless in sandbox
  const enhancedEnabled =
    isSandboxMode ||
    Deno.env.get('RETAIL_ENHANCED_ONEAUTO_ENABLED')?.trim().toLowerCase() === 'true';

  if (!enhancedEnabled) {
    return jsonResponse(
      {
        success: true,
        vrm,
        cached: false,
        sandboxMode: false,
        isElectricVehicle: isElectric,
        solifiIdsCode: null,
        independentMileage: [],
        taxiHistory: null,
        recalls: null,
        serviceHistory: {
          status: 'unavailable',
          vin: body.vin ?? null,
          events: [],
          note: 'Enhanced One Auto API endpoints await supplier commercial redistribution sign-off (RETAIL_ENHANCED_ONEAUTO_ENABLED).',
        },
        historicalAdverts: [],
        bregoValuations: null,
        desirability: [],
        comparables: [],
        technicalSpec: null,
        standardEquipment: [],
        serviceSchedule: null,
        smrBudget: null,
        fuelCost: null,
        predictedLifespan: null,
        annualRoadTax: null,
        streamStatuses: {
          experian_mileage: 'not_performed',
          taxi_history: 'not_performed',
          combined_recalls: 'not_performed',
          oe_service_history: 'not_performed',
          cazana_previous_adverts: 'not_performed',
          brego_valuations: 'not_performed',
          brego_desirability: 'not_performed',
          marketcheck_comparables: 'not_performed',
          solifi_ids_code: 'not_performed',
          solifi_technical_data: 'not_performed',
          solifi_standard_equipment: 'not_performed',
          solifi_service_schedule: 'not_performed',
          solifi_smr_budget: 'not_performed',
          solifi_ppm_fuel_cost: isElectric ? 'unsupported_ev' : 'not_performed',
          autopredict_lifespan: 'not_performed',
          oneauto_vehicle_tax: 'not_performed',
        },
        errors: [
          'Enhanced One Auto endpoints are not yet enabled in production (set RETAIL_ENHANCED_ONEAUTO_ENABLED=true once supplier redistribution approval is confirmed).',
        ],
        checkedAt: new Date().toISOString(),
      },
      200,
      req,
    );
  }

  const reportRequestId = body.requestId?.trim() || `retail:${vrm}:${Date.now()}`;
  const currentMileage =
    typeof body.currentMileage === 'number' && body.currentMileage > 0
      ? Math.round(body.currentMileage)
      : DEFAULT_MILEAGE;
  const milesPerAnnum =
    typeof body.milesPerAnnum === 'number' && body.milesPerAnnum >= 1000
      ? Math.round(body.milesPerAnnum)
      : DEFAULT_MILES_PER_ANNUM;
  const cleanPostcode =
    (body.postcode ?? DEFAULT_POSTCODE).trim().toUpperCase().replace(/[^A-Z0-9]/g, '') ||
    DEFAULT_POSTCODE;
  const forecastDate = futureIsoDateMonths(36);
  const encVrm = encodeURIComponent(vrm);

  // Prepare async service history job token & callback URL (prevents duplicate calls!)
  let existingServiceJob: {
    id: string;
    status: 'pending' | 'completed' | 'unavailable' | 'failed';
    vin: string | null;
    service_events: unknown[];
  } | null = null;

  if (cfg && dbHeaders && !body.forceLive) {
    const existingRes = await fetch(
      `${cfg.supabaseUrl}/rest/v1/retail_service_history_jobs?user_id=eq.${encodeURIComponent(auth.user.id)}&vrm=eq.${encVrm}&status=in.(pending,completed)&order=created_at.desc&limit=1`,
      { headers: dbHeaders },
    ).catch(() => null);
    if (existingRes?.ok) {
      const rows = (await existingRes.json().catch(() => [])) as Array<{
        id: string;
        status: 'pending' | 'completed' | 'unavailable' | 'failed';
        vin: string | null;
        service_events: unknown[];
      }>;
      existingServiceJob = rows[0] ?? null;
    }
  }

  let newJobId: string | null = null;
  let serviceHistoryUrl = `${baseUrl}/ezyvin/servicehistoryfromvrm/?vehicle_registration_mark=${encVrm}`;
  if (!existingServiceJob && cfg && dbHeaders) {
    const jobToken = randomHexToken(24);
    const callbackUrl = `${cfg.supabaseUrl}/functions/v1/oneauto-service-history-callback?token=${encodeURIComponent(jobToken)}`;
    serviceHistoryUrl = `${serviceHistoryUrl}&callback_url=${encodeURIComponent(callbackUrl)}&return_data_in_callback=true`;

    const insRes = await fetch(`${cfg.supabaseUrl}/rest/v1/retail_service_history_jobs`, {
      method: 'POST',
      headers: { ...dbHeaders, Prefer: 'return=representation' },
      body: JSON.stringify({
        job_token: jobToken,
        user_id: auth.user.id,
        vrm,
        vin: body.vin ?? null,
        status: 'pending',
      }),
    }).catch(() => null);
    if (insRes?.ok) {
      const rows = (await insRes.json().catch(() => [])) as Array<{ id: string }>;
      newJobId = rows[0]?.id ?? null;
    }
  }

  // =========================================================================
  // WAVE 1: Parallel VRM-based One Auto API calls
  // =========================================================================
  const [
    mileageRes,
    taxiRes,
    recallsRes,
    serviceRes,
    advertsRes,
    bregoValRes,
    desirabilityRes,
    comparablesRes,
    solifiIdsRes,
    lifespanRes,
    roadTaxRes,
  ] = await Promise.all([
    callOneAuto(`${baseUrl}/experian/mileagecheck/v3?vehicle_registration_mark=${encVrm}`, oneAutoApiKey),
    callOneAuto(`${baseUrl}/carguide/taxicheck/v2?vehicle_registration_mark=${encVrm}`, oneAutoApiKey),
    callOneAuto(`${baseUrl}/oneauto/combinedrecallcheckfromvrm/v2?vehicle_registration_mark=${encVrm}`, oneAutoApiKey),
    existingServiceJob
      ? Promise.resolve<OneAutoCallResult | null>(null)
      : callOneAuto(serviceHistoryUrl, oneAutoApiKey),
    callOneAuto(`${baseUrl}/percayso/previousadvertsfromvrm/?vehicle_registration_mark=${encVrm}`, oneAutoApiKey),
    callOneAuto(
      `${baseUrl}/brego/currentandfuturevaluationsfromvrm/v2?vehicle_registration_mark=${encVrm}&current_mileage=${currentMileage}&miles_per_annum=${milesPerAnnum}&forecast_date=${forecastDate}`,
      oneAutoApiKey,
    ),
    callOneAuto(`${baseUrl}/brego/desirabilityratingfromvrm/v2?vehicle_registration_mark=${encVrm}`, oneAutoApiKey),
    callOneAuto(
      `${baseUrl}/marketcheck/similarlistingsfromvrm/v2?vehicle_registration_mark=${encVrm}&radius_miles=${DEFAULT_RADIUS_MILES}&post_code=${encodeURIComponent(cleanPostcode)}&number_items=8`,
      oneAutoApiKey,
    ),
    callOneAuto(`${baseUrl}/solifi/searchforidscodefromvrm/v2?vehicle_registration_mark=${encVrm}`, oneAutoApiKey),
    callOneAuto(`${baseUrl}/autopredict/predict/v2?vehicle_registration_mark=${encVrm}`, oneAutoApiKey),
    callOneAuto(`${baseUrl}/oneauto/vehicletaxfromvrm/v2?vehicle_registration_mark=${encVrm}`, oneAutoApiKey),
  ]);

  const callLogs: SupplierCallLogEntry[] = [];
  const streamStatuses: Record<string, RetailStreamOutcome> = {};
  const errors: string[] = [];

  // Map Wave 1 streams individually (NEVER treating failed/unavailable as clear!)
  let independentMileage: IndependentMileageObservation[] = [];
  const mileageObj = extractResultObj(mileageRes.payload);
  if (mileageRes.ok && mileageObj) {
    independentMileage = mapExperianMileage(mileageObj);
    streamStatuses.experian_mileage = 'verified_clear';
  } else {
    streamStatuses.experian_mileage = classifyFailureOutcome(mileageRes);
    errors.push('Independent mileage verification unavailable.');
  }
  callLogs.push(
    buildCallLog({
      reportRequestId,
      userId: auth.user.id,
      vrm,
      streamKey: 'experian_mileage',
      httpStatus: mileageRes.status,
      outcomeStatus: streamStatuses.experian_mileage,
      cached: false,
      latencyMs: mileageRes.latencyMs,
    }),
  );

  let taxiHistory: TaxiHistoryData | null = null;
  const taxiObj = extractResultObj(taxiRes.payload);
  if (taxiRes.ok && taxiObj) {
    taxiHistory = mapTaxiHistory(taxiObj);
    streamStatuses.taxi_history = taxiHistory.isPossibleTaxi ? 'verified_adverse' : 'verified_clear';
  } else {
    streamStatuses.taxi_history = classifyFailureOutcome(taxiRes);
    errors.push('Taxi & private hire check unavailable.');
  }
  callLogs.push(
    buildCallLog({
      reportRequestId,
      userId: auth.user.id,
      vrm,
      streamKey: 'taxi_history',
      httpStatus: taxiRes.status,
      outcomeStatus: streamStatuses.taxi_history,
      cached: false,
      latencyMs: taxiRes.latencyMs,
    }),
  );

  let recalls: CombinedRecallData | null = null;
  const recallsObj = extractResultObj(recallsRes.payload);
  if (recallsRes.ok && recallsObj) {
    recalls = mapCombinedRecalls(recallsObj);
    streamStatuses.combined_recalls =
      recalls.recallCount > 0 || /outstanding|open/i.test(recalls.recallStatus ?? '')
        ? 'verified_adverse'
        : 'verified_clear';
  } else {
    streamStatuses.combined_recalls = classifyFailureOutcome(recallsRes);
    errors.push('Manufacturer recall check unavailable.');
  }
  callLogs.push(
    buildCallLog({
      reportRequestId,
      userId: auth.user.id,
      vrm,
      streamKey: 'combined_recalls',
      httpStatus: recallsRes.status,
      outcomeStatus: streamStatuses.combined_recalls,
      cached: false,
      latencyMs: recallsRes.latencyMs,
    }),
  );

  // Async Manufacturer Digital Service History
  let serviceHistory: ManufacturerServiceHistoryData;
  if (existingServiceJob) {
    const events = Array.isArray(existingServiceJob.service_events)
      ? mapServiceHistoryEvents({ service_events: existingServiceJob.service_events })
      : [];
    serviceHistory = {
      jobId: existingServiceJob.id,
      status: existingServiceJob.status,
      vin: existingServiceJob.vin,
      events,
    };
    streamStatuses.oe_service_history =
      existingServiceJob.status === 'completed'
        ? 'verified_clear'
        : existingServiceJob.status === 'pending'
          ? 'pending'
          : 'unavailable';
    callLogs.push(
      buildCallLog({
        reportRequestId,
        userId: auth.user.id,
        vrm,
        streamKey: 'oe_service_history',
        httpStatus: 200,
        outcomeStatus: streamStatuses.oe_service_history,
        cached: true,
        latencyMs: 0,
      }),
    );
  } else if (serviceRes) {
    const srvObj = extractResultObj(serviceRes.payload);
    if (serviceRes.status === 200 && srvObj) {
      const events = mapServiceHistoryEvents(srvObj);
      serviceHistory = {
        jobId: newJobId,
        status: 'completed',
        vin: (srvObj.vehicle_identification_number as string) ?? body.vin ?? null,
        events,
      };
      streamStatuses.oe_service_history = 'verified_clear';
      if (newJobId && cfg && dbHeaders) {
        await fetch(
          `${cfg.supabaseUrl}/rest/v1/retail_service_history_jobs?id=eq.${encodeURIComponent(newJobId)}`,
          {
            method: 'PATCH',
            headers: { ...dbHeaders, Prefer: 'return=minimal' },
            body: JSON.stringify({
              status: 'completed',
              vin: serviceHistory.vin,
              service_events: srvObj.service_events ?? [],
              chargeable: true,
              callback_received_at: new Date().toISOString(),
              updated_at: new Date().toISOString(),
            }),
          },
        ).catch(() => {});
      }
    } else if (serviceRes.status === 202) {
      serviceHistory = {
        jobId: newJobId,
        status: 'pending',
        vin: body.vin ?? null,
        events: [],
        note: 'Manufacturer digital service history request accepted and awaiting OEM portal response. This report will update automatically when returned.',
      };
      streamStatuses.oe_service_history = 'pending';
    } else {
      const failOutcome = classifyFailureOutcome(serviceRes);
      serviceHistory = {
        jobId: newJobId,
        status: serviceRes.status === 204 ? 'unavailable' : 'failed',
        vin: body.vin ?? null,
        events: [],
        note:
          serviceRes.status === 204
            ? 'No digital service history held for this vehicle or manufacturer.'
            : 'Manufacturer digital service history could not be retrieved.',
      };
      streamStatuses.oe_service_history = failOutcome;
      if (newJobId && cfg && dbHeaders) {
        await fetch(
          `${cfg.supabaseUrl}/rest/v1/retail_service_history_jobs?id=eq.${encodeURIComponent(newJobId)}`,
          {
            method: 'PATCH',
            headers: { ...dbHeaders, Prefer: 'return=minimal' },
            body: JSON.stringify({
              status: serviceHistory.status,
              error_message: serviceHistory.note,
              updated_at: new Date().toISOString(),
            }),
          },
        ).catch(() => {});
      }
    }
    callLogs.push(
      buildCallLog({
        reportRequestId,
        userId: auth.user.id,
        vrm,
        streamKey: 'oe_service_history',
        httpStatus: serviceRes.status,
        outcomeStatus: streamStatuses.oe_service_history,
        cached: false,
        latencyMs: serviceRes.latencyMs,
      }),
    );
  } else {
    serviceHistory = { status: 'unavailable', vin: body.vin ?? null, events: [] };
    streamStatuses.oe_service_history = 'unavailable';
  }

  let historicalAdverts: HistoricalAdvertItem[] = [];
  const advertsObj = extractResultObj(advertsRes.payload);
  if (advertsRes.ok && advertsObj) {
    historicalAdverts = mapCazanaPreviousAdverts(advertsObj);
    streamStatuses.cazana_previous_adverts = 'verified_clear';
  } else {
    streamStatuses.cazana_previous_adverts = classifyFailureOutcome(advertsRes);
  }
  callLogs.push(
    buildCallLog({
      reportRequestId,
      userId: auth.user.id,
      vrm,
      streamKey: 'cazana_previous_adverts',
      httpStatus: advertsRes.status,
      outcomeStatus: streamStatuses.cazana_previous_adverts,
      cached: false,
      latencyMs: advertsRes.latencyMs,
    }),
  );

  let bregoValuations: BregoCombinedValuationData | null = null;
  const bregoObj = extractResultObj(bregoValRes.payload);
  if (bregoValRes.ok && bregoObj) {
    bregoValuations = mapBregoCurrentAndFuture(bregoObj, currentMileage, milesPerAnnum);
    streamStatuses.brego_valuations = bregoValuations.current ? 'verified_clear' : 'invalid_response';
  } else {
    streamStatuses.brego_valuations = classifyFailureOutcome(bregoValRes);
    errors.push('Brego current & future valuation unavailable.');
  }
  callLogs.push(
    buildCallLog({
      reportRequestId,
      userId: auth.user.id,
      vrm,
      streamKey: 'brego_valuations',
      httpStatus: bregoValRes.status,
      outcomeStatus: streamStatuses.brego_valuations,
      cached: false,
      latencyMs: bregoValRes.latencyMs,
    }),
  );

  let desirability: BregoDesirabilityRegion[] = [];
  const desObj = extractResultObj(desirabilityRes.payload);
  if (desirabilityRes.ok && desObj) {
    desirability = mapBregoDesirability(desObj);
    streamStatuses.brego_desirability = desirability.length > 0 ? 'verified_clear' : 'unavailable';
  } else {
    streamStatuses.brego_desirability = classifyFailureOutcome(desirabilityRes);
  }
  callLogs.push(
    buildCallLog({
      reportRequestId,
      userId: auth.user.id,
      vrm,
      streamKey: 'brego_desirability',
      httpStatus: desirabilityRes.status,
      outcomeStatus: streamStatuses.brego_desirability,
      cached: false,
      latencyMs: desirabilityRes.latencyMs,
    }),
  );

  let comparables: ComparableAdvertItem[] = [];
  const compObj = extractResultObj(comparablesRes.payload);
  if (comparablesRes.ok && compObj) {
    comparables = mapMarketCheckComparables(compObj);
    streamStatuses.marketcheck_comparables = 'verified_clear';
  } else {
    streamStatuses.marketcheck_comparables = classifyFailureOutcome(comparablesRes);
  }
  callLogs.push(
    buildCallLog({
      reportRequestId,
      userId: auth.user.id,
      vrm,
      streamKey: 'marketcheck_comparables',
      httpStatus: comparablesRes.status,
      outcomeStatus: streamStatuses.marketcheck_comparables,
      cached: false,
      latencyMs: comparablesRes.latencyMs,
    }),
  );

  let predictedLifespan: AutoPredictLifespanData | null = null;
  const lifeObj = extractResultObj(lifespanRes.payload);
  if (lifespanRes.ok && lifeObj) {
    predictedLifespan = mapAutoPredictLifespan(lifeObj);
    streamStatuses.autopredict_lifespan = 'verified_clear';
  } else {
    streamStatuses.autopredict_lifespan = classifyFailureOutcome(lifespanRes);
  }
  callLogs.push(
    buildCallLog({
      reportRequestId,
      userId: auth.user.id,
      vrm,
      streamKey: 'autopredict_lifespan',
      httpStatus: lifespanRes.status,
      outcomeStatus: streamStatuses.autopredict_lifespan,
      cached: false,
      latencyMs: lifespanRes.latencyMs,
    }),
  );

  let annualRoadTax: AnnualRoadTaxData | null = null;
  const taxObj = extractResultObj(roadTaxRes.payload);
  if (roadTaxRes.ok && taxObj) {
    annualRoadTax = mapAnnualRoadTax(taxObj);
    streamStatuses.oneauto_vehicle_tax = 'verified_clear';
  } else {
    streamStatuses.oneauto_vehicle_tax = classifyFailureOutcome(roadTaxRes);
  }
  callLogs.push(
    buildCallLog({
      reportRequestId,
      userId: auth.user.id,
      vrm,
      streamKey: 'oneauto_vehicle_tax',
      httpStatus: roadTaxRes.status,
      outcomeStatus: streamStatuses.oneauto_vehicle_tax,
      cached: false,
      latencyMs: roadTaxRes.latencyMs,
    }),
  );

  // Solifi IDS Code (retrieved ONCE and reused across all 5 Solifi endpoints!)
  const bestIds =
    solifiIdsRes.ok && solifiIdsRes.payload?.success === true
      ? extractBestSolifiIdsCode(solifiIdsRes.payload.result)
      : { idsCode: null, vehicleDesc: null, confidenceRanking: null };
  const solifiIdsCode = bestIds.idsCode;
  streamStatuses.solifi_ids_code = solifiIdsCode
    ? 'verified_clear'
    : classifyFailureOutcome(solifiIdsRes);
  callLogs.push(
    buildCallLog({
      reportRequestId,
      userId: auth.user.id,
      vrm,
      streamKey: 'solifi_ids_code',
      httpStatus: solifiIdsRes.status,
      outcomeStatus: streamStatuses.solifi_ids_code,
      cached: false,
      latencyMs: solifiIdsRes.latencyMs,
    }),
  );

  // =========================================================================
  // WAVE 2: Solifi Derivative-Keyed Streams (reusing single ids_code!)
  // =========================================================================
  let technicalSpec: SolifiTechnicalSpecData | null = null;
  let standardEquipment: SolifiStandardEquipmentItem[] = [];
  let serviceSchedule: SolifiServiceScheduleData | null = null;
  let smrBudget: SolifiSmrBudgetData | null = null;
  let fuelCost: SolifiFuelCostData | null = null;

  if (solifiIdsCode) {
    const encIds = encodeURIComponent(solifiIdsCode);

    interface CachedDerivativeRow {
      technical_data: SolifiTechnicalSpecData | null;
      standard_equipment: SolifiStandardEquipmentItem[] | null;
      service_schedule: SolifiServiceScheduleData | null;
      updated_at: string;
    }

    // Check derivative-level static cache for technical data, standard equipment & service schedules
    let cachedDeriv: CachedDerivativeRow | null = null;

    if (cfg && dbHeaders && !body.forceLive) {
      const dRes = await fetch(
        `${cfg.supabaseUrl}/rest/v1/solifi_derivative_cache?ids_code=eq.${encIds}&limit=1`,
        { headers: dbHeaders },
      ).catch(() => null);
      if (dRes?.ok) {
        const rows = (await dRes.json().catch(() => [])) as CachedDerivativeRow[];
        const first = rows[0];
        if (first && Date.now() - Date.parse(first.updated_at) < DERIVATIVE_CACHE_TTL_MS) {
          cachedDeriv = first;
        }
      }
    }

    const regDateParam = body.firstRegistrationDate
      ? `&first_registration_date=${encodeURIComponent(body.firstRegistrationDate.slice(0, 10))}`
      : '';

    const [techRes, equipRes, schedRes, smrRes, fuelRes] = await Promise.all([
      cachedDeriv?.technical_data
        ? Promise.resolve<OneAutoCallResult | null>(null)
        : callOneAuto(`${baseUrl}/solifi/technicaldatafromidscode/v2?ids_code=${encIds}`, oneAutoApiKey),
      cachedDeriv?.standard_equipment
        ? Promise.resolve<OneAutoCallResult | null>(null)
        : callOneAuto(`${baseUrl}/solifi/standardequipmentfromidscode/v2?ids_code=${encIds}`, oneAutoApiKey),
      cachedDeriv?.service_schedule
        ? Promise.resolve<OneAutoCallResult | null>(null)
        : callOneAuto(`${baseUrl}/solifi/serviceschedulefromidscode/v2?ids_code=${encIds}`, oneAutoApiKey),
      callOneAuto(
        `${baseUrl}/solifi/smrbudgetfromidscode/v2?ids_code=${encIds}&miles_per_annum=${milesPerAnnum}&smr_budget_term_months=${DEFAULT_SMR_TERM_MONTHS}&current_mileage=${currentMileage}${regDateParam}`,
        oneAutoApiKey,
      ),
      isElectric
        ? Promise.resolve<OneAutoCallResult | null>(null)
        : callOneAuto(
            `${baseUrl}/solifi/ppmfuelcost/v2?ids_code=${encIds}&miles_per_annum=${milesPerAnnum}`,
            oneAutoApiKey,
          ),
    ]);

    if (cachedDeriv?.technical_data) {
      technicalSpec = cachedDeriv.technical_data;
      streamStatuses.solifi_technical_data = 'verified_clear';
      callLogs.push(
        buildCallLog({
          reportRequestId,
          userId: auth.user.id,
          vrm,
          streamKey: 'solifi_technical_data',
          httpStatus: 200,
          outcomeStatus: 'verified_clear',
          cached: true,
          latencyMs: 0,
        }),
      );
    } else if (techRes) {
      const obj = extractResultObj(techRes.payload);
      if (techRes.ok && obj) {
        technicalSpec = mapSolifiTechnicalData(solifiIdsCode, obj);
        streamStatuses.solifi_technical_data = 'verified_clear';
      } else {
        streamStatuses.solifi_technical_data = classifyFailureOutcome(techRes);
      }
      callLogs.push(
        buildCallLog({
          reportRequestId,
          userId: auth.user.id,
          vrm,
          streamKey: 'solifi_technical_data',
          httpStatus: techRes.status,
          outcomeStatus: streamStatuses.solifi_technical_data,
          cached: false,
          latencyMs: techRes.latencyMs,
        }),
      );
    }

    if (cachedDeriv?.standard_equipment) {
      standardEquipment = cachedDeriv.standard_equipment;
      streamStatuses.solifi_standard_equipment = 'verified_clear';
      callLogs.push(
        buildCallLog({
          reportRequestId,
          userId: auth.user.id,
          vrm,
          streamKey: 'solifi_standard_equipment',
          httpStatus: 200,
          outcomeStatus: 'verified_clear',
          cached: true,
          latencyMs: 0,
        }),
      );
    } else if (equipRes) {
      if (equipRes.ok && equipRes.payload?.success === true) {
        standardEquipment = mapSolifiStandardEquipment(equipRes.payload.result);
        streamStatuses.solifi_standard_equipment =
          standardEquipment.length > 0 ? 'verified_clear' : 'unavailable';
      } else {
        streamStatuses.solifi_standard_equipment = classifyFailureOutcome(equipRes);
      }
      callLogs.push(
        buildCallLog({
          reportRequestId,
          userId: auth.user.id,
          vrm,
          streamKey: 'solifi_standard_equipment',
          httpStatus: equipRes.status,
          outcomeStatus: streamStatuses.solifi_standard_equipment,
          cached: false,
          latencyMs: equipRes.latencyMs,
        }),
      );
    }

    if (cachedDeriv?.service_schedule) {
      serviceSchedule = cachedDeriv.service_schedule;
      streamStatuses.solifi_service_schedule = 'verified_clear';
      callLogs.push(
        buildCallLog({
          reportRequestId,
          userId: auth.user.id,
          vrm,
          streamKey: 'solifi_service_schedule',
          httpStatus: 200,
          outcomeStatus: 'verified_clear',
          cached: true,
          latencyMs: 0,
        }),
      );
    } else if (schedRes) {
      const obj = extractResultObj(schedRes.payload);
      if (schedRes.ok && obj) {
        serviceSchedule = mapSolifiServiceSchedule(obj);
        streamStatuses.solifi_service_schedule = 'verified_clear';
      } else {
        streamStatuses.solifi_service_schedule = classifyFailureOutcome(schedRes);
      }
      callLogs.push(
        buildCallLog({
          reportRequestId,
          userId: auth.user.id,
          vrm,
          streamKey: 'solifi_service_schedule',
          httpStatus: schedRes.status,
          outcomeStatus: streamStatuses.solifi_service_schedule,
          cached: false,
          latencyMs: schedRes.latencyMs,
        }),
      );
    }

    const smrObj = extractResultObj(smrRes.payload);
    if (smrRes.ok && smrObj) {
      smrBudget = mapSolifiSmrBudget(smrObj, DEFAULT_SMR_TERM_MONTHS, milesPerAnnum);
      streamStatuses.solifi_smr_budget = 'verified_clear';
    } else {
      streamStatuses.solifi_smr_budget = classifyFailureOutcome(smrRes);
    }
    callLogs.push(
      buildCallLog({
        reportRequestId,
        userId: auth.user.id,
        vrm,
        streamKey: 'solifi_smr_budget',
        httpStatus: smrRes.status,
        outcomeStatus: streamStatuses.solifi_smr_budget,
        cached: false,
        latencyMs: smrRes.latencyMs,
      }),
    );

    if (isElectric) {
      streamStatuses.solifi_ppm_fuel_cost = 'unsupported_ev';
      callLogs.push(
        buildCallLog({
          reportRequestId,
          userId: auth.user.id,
          vrm,
          streamKey: 'solifi_ppm_fuel_cost',
          httpStatus: 0,
          outcomeStatus: 'unsupported_ev',
          cached: false,
          latencyMs: 0,
          errorSummary: 'Skipped ICE fuel cost endpoint on pure Battery Electric Vehicle.',
        }),
      );
    } else if (fuelRes) {
      const obj = extractResultObj(fuelRes.payload);
      if (fuelRes.ok && obj) {
        fuelCost = mapSolifiFuelCost(obj, milesPerAnnum);
        streamStatuses.solifi_ppm_fuel_cost = 'verified_clear';
      } else {
        streamStatuses.solifi_ppm_fuel_cost = classifyFailureOutcome(fuelRes);
      }
      callLogs.push(
        buildCallLog({
          reportRequestId,
          userId: auth.user.id,
          vrm,
          streamKey: 'solifi_ppm_fuel_cost',
          httpStatus: fuelRes.status,
          outcomeStatus: streamStatuses.solifi_ppm_fuel_cost,
          cached: false,
          latencyMs: fuelRes.latencyMs,
        }),
      );
    }

    // Persist static derivative specs into solifi_derivative_cache (non-blocking)
    if (cfg && dbHeaders && (technicalSpec || standardEquipment.length > 0 || serviceSchedule)) {
      await fetch(`${cfg.supabaseUrl}/rest/v1/solifi_derivative_cache?on_conflict=ids_code`, {
        method: 'POST',
        headers: { ...dbHeaders, Prefer: 'resolution=merge-duplicates,return=minimal' },
        body: JSON.stringify({
          ids_code: solifiIdsCode,
          technical_data: technicalSpec,
          standard_equipment: standardEquipment.length > 0 ? standardEquipment : null,
          service_schedule: serviceSchedule,
          updated_at: new Date().toISOString(),
        }),
      }).catch(() => {});
    }
  } else {
    streamStatuses.solifi_technical_data = 'unavailable';
    streamStatuses.solifi_standard_equipment = 'unavailable';
    streamStatuses.solifi_service_schedule = 'unavailable';
    streamStatuses.solifi_smr_budget = 'unavailable';
    streamStatuses.solifi_ppm_fuel_cost = isElectric ? 'unsupported_ev' : 'unavailable';
  }

  const checkedAt = new Date().toISOString();
  const responseBody = {
    success: true,
    vrm,
    cached: false,
    sandboxMode: isSandboxMode,
    isElectricVehicle: isElectric,
    solifiIdsCode,
    independentMileage,
    taxiHistory,
    recalls,
    serviceHistory,
    historicalAdverts,
    bregoValuations,
    desirability,
    comparables,
    technicalSpec,
    standardEquipment,
    serviceSchedule,
    smrBudget,
    fuelCost,
    predictedLifespan,
    annualRoadTax,
    streamStatuses,
    errors,
    checkedAt,
  };

  if (reservationId !== null) {
    await commitVehiclePaidCredit(reservationId, {
      vin: bregoValuations?.vin ?? body.vin ?? null,
      make: body.make ?? null,
      year: body.yearOfManufacture ?? null,
    });
  }

  // Persist short dedup cache + granular operational call logs
  if (!isSandboxMode && cfg && dbHeaders) {
    await fetch(`${cfg.supabaseUrl}/rest/v1/retail_enhanced_cache?on_conflict=vrm`, {
      method: 'POST',
      headers: { ...dbHeaders, Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify({
        vrm,
        vin: bregoValuations?.vin ?? body.vin ?? null,
        make: body.make?.toUpperCase() ?? null,
        year_of_manufacture: body.yearOfManufacture ?? null,
        is_electric_vehicle: isElectric,
        solifi_ids_code: solifiIdsCode,
        enhanced_payload: responseBody,
        stream_statuses: streamStatuses,
        checked_at: checkedAt,
        updated_at: checkedAt,
      }),
    }).catch(() => {});
  }

  await flushSupplierCallLogs(callLogs);

  const totalEnterprisePence = callLogs.reduce((sum, l) => sum + l.est_cost_enterprise_pence, 0);
  await logApiUsage({
    userId: auth.user.id,
    functionName: 'vehicle-retail-enhanced',
    provider: 'oneauto_retail_enhanced',
    vrm,
    statusCode: 200,
    latencyMs: Date.now() - startedAt,
    estCostPence: isSandboxMode ? 0 : totalEnterprisePence,
  });

  return jsonResponse(responseBody, 200, req);
});
