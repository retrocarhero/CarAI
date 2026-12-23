import { errorResponse, handleCorsPreflight, jsonResponse } from '../_shared/cors.ts';
import {
  checkOperationalSpendCap,
  checkUserRateLimit,
  getSupabaseServerConfig,
  logApiUsage,
  requireAuthenticatedUser,
  sanitizeClientError,
} from '../_shared/auth.ts';
import {
  commitVehiclePaidCredit,
  releaseVehiclePaidCredit,
  reserveVehiclePaidCredit,
} from '../_shared/entitlements.ts';
import {
  buildExperianCheckStatuses,
  validateExperianAutoCheckPayload,
} from '../_shared/supplierStatus.ts';
import { verifyInternalTradeReportCall } from '../_shared/trade.ts';
import type {
  ProvenanceColourChange,
  ProvenanceFinanceItem,
  ProvenanceHighRiskItem,
  ProvenanceKeeperChange,
  ProvenancePlateTransfer,
  ProvenanceStolenItem,
  ProvenanceWriteOffItem,
  SupplierCheckStatus,
  VehicleProvenanceData,
  VehicleProvenanceRequest,
  VehicleProvenanceResponse,
  VehicleValuationData,
} from '../_shared/types.ts';

const DEFAULT_ONE_AUTO_API_BASE_URL = 'https://api.oneautoapi.com';
const SANDBOX_TEST_VRMS = new Set(['AB21ABC']);
// Short 15-minute same-session dedup ONLY — NEVER serve multi-day stale Finance/Stolen markers!
const LIVE_DEDUP_TTL_MS = 15 * 60 * 1000;
const ONE_AUTO_TIMEOUT_MS = 15_000;
const DEFAULT_VALUATION_MILEAGE = 45_000;
const RATE_LIMIT_PER_HOUR = 60;
const PROVENANCE_EST_COST_PENCE = 195;

interface ProvenanceCacheRow {
  vrm: string;
  vin?: string | null;
  make?: string | null;
  year_of_manufacture?: number | null;
  provenance: VehicleProvenanceData | null;
  valuation: VehicleValuationData | null;
  valuation_mileage: number | null;
  checked_at: string;
}

function normalizeVrm(raw: string): string {
  return raw.trim().toUpperCase().replace(/\s+/g, '');
}

function asCleanString(val: unknown): string | null {
  if (typeof val !== 'string') return null;
  const trimmed = val.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function asCleanNumber(val: unknown): number | null {
  if (typeof val === 'number' && Number.isFinite(val)) return Math.round(val);
  if (typeof val === 'string') {
    const cleaned = val.replace(/[^0-9.-]/g, '');
    if (cleaned) {
      const parsed = Number.parseFloat(cleaned);
      return Number.isFinite(parsed) ? Math.round(parsed) : null;
    }
  }
  return null;
}

function asArray(val: unknown): Array<Record<string, unknown>> {
  if (!Array.isArray(val)) return [];
  return val.filter((item): item is Record<string, unknown> =>
    Boolean(item && typeof item === 'object'),
  );
}

async function readCache(vrm: string): Promise<ProvenanceCacheRow | null> {
  const cfg = getSupabaseServerConfig();
  if (!cfg?.serviceKey) return null;

  const url = `${cfg.supabaseUrl}/rest/v1/vehicle_provenance_cache?vrm=eq.${encodeURIComponent(vrm)}&select=vrm,vin,make,year_of_manufacture,provenance,valuation,valuation_mileage,checked_at&limit=1`;
  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: {
        apikey: cfg.serviceKey,
        Authorization: `Bearer ${cfg.serviceKey}`,
        Accept: 'application/json',
      },
    });
    if (!res.ok) return null;
    const rows = (await res.json().catch(() => [])) as ProvenanceCacheRow[];
    return rows[0] ?? null;
  } catch {
    return null;
  }
}

async function upsertCache(payload: {
  vrm: string;
  vin: string | null;
  make: string | null;
  year_of_manufacture: number | null;
  provenance: VehicleProvenanceData | null;
  valuation: VehicleValuationData | null;
  valuation_mileage: number;
  has_critical_marker: boolean;
  raw_provenance: unknown;
  raw_valuation: unknown;
  checked_at: string;
}): Promise<void> {
  const cfg = getSupabaseServerConfig();
  if (!cfg?.serviceKey) return;

  const url = `${cfg.supabaseUrl}/rest/v1/vehicle_provenance_cache?on_conflict=vrm`;
  try {
    await fetch(url, {
      method: 'POST',
      headers: {
        apikey: cfg.serviceKey,
        Authorization: `Bearer ${cfg.serviceKey}`,
        'Content-Type': 'application/json',
        Prefer: 'resolution=merge-duplicates,return=minimal',
      },
      body: JSON.stringify(payload),
    });
  } catch {
    // Non-blocking cache write
  }
}

function mapExperianAutoCheck(result: Record<string, unknown>): VehicleProvenanceData {
  const financeItems: ProvenanceFinanceItem[] = asArray(result.finance_data_items).map((f) => ({
    agreementNumber: asCleanString(f.finance_agreement_number),
    financeType: asCleanString(f.finance_type),
    financeCompany: asCleanString(f.finance_company),
    contactNumber: asCleanString(f.finance_company_contact_number),
    startDate: asCleanString(f.finance_start_date),
    termMonths: asCleanNumber(f.finance_term_months),
    vehicleDesc: asCleanString(f.financed_vehicle_desc),
  }));

  const stolenItems: ProvenanceStolenItem[] = asArray(result.stolen_vehicle_data_items)
    .filter((s) => s.is_stolen !== false)
    .map((s) => ({
      isStolen: Boolean(s.is_stolen ?? true),
      dateReported: asCleanString(s.date_reported),
      policeForce: asCleanString(s.police_force),
      contactNumber: asCleanString(s.police_force_contact_number),
    }));

  const writeOffItems: ProvenanceWriteOffItem[] = asArray(result.condition_data_items).map((c) => {
    const locations = asArray(c.damage_location_items)
      .map((d) => asCleanString(d.damage_location_desc))
      .filter((d): d is string => Boolean(d));
    return {
      category: asCleanString(c.recovered_category),
      categoryDesc: asCleanString(c.recovered_category_desc),
      vehicleStatus: asCleanString(c.vehicle_status),
      dateOfLoss: asCleanString(c.date_of_loss),
      dateOfMiaftrEntry: asCleanString(c.date_of_miaftr_entry),
      causeOfDamage: asCleanString(c.cause_of_damage),
      damageLocations: locations,
      insurerName: asCleanString(c.insurer_name),
      theftIndicator: asCleanString(c.theft_indicator_literal),
    };
  });

  const highRiskItems: ProvenanceHighRiskItem[] = asArray(result.high_risk_data_items).map((h) => ({
    highRiskType: asCleanString(h.high_risk_type),
    dateOfInterest: asCleanString(h.date_of_interest),
    companyName: asCleanString(h.company_name),
    contactNumber: asCleanString(h.company_contact_number),
    extraInfo: asCleanString(h.extra_information),
  }));

  const plateTransfers: ProvenancePlateTransfer[] = asArray(result.cherished_data_items).map(
    (p) => ({
      transferDate: asCleanString(p.cherished_plate_transfer_date),
      previousVrm: asCleanString(p.previous_vehicle_registration_mark),
      currentVrm: asCleanString(p.current_vehicle_registration_mark),
      transferType: asCleanString(p.transfer_type),
    }),
  );

  const keeperChanges: ProvenanceKeeperChange[] = asArray(result.keeper_data_items).map((k) => ({
    previousKeepersCount: asCleanNumber(k.number_previous_keepers),
    lastKeeperChangeDate: asCleanString(k.date_of_last_keeper_change),
  }));

  const colourChanges: ProvenanceColourChange[] = asArray(result.colour_data_items).map((col) => ({
    dateChanged: asCleanString(col.date_of_last_colour_change),
    previousColour: asCleanString(col.last_colour),
  }));

  const v5cIssueDates = asArray(result.v5c_data_items)
    .map((v) => asCleanString(v.date_v5c_issued))
    .filter((d): d is string => Boolean(d));

  return {
    dateLastUpdated: asCleanString(result.date_last_updated),
    vin: asCleanString(result.vehicle_identification_number),
    manufacturer: asCleanString(result.dvla_manufacturer_desc),
    model: asCleanString(result.dvla_model_desc),
    transmission: asCleanString(result.dvla_transmission_desc),
    gears: asCleanNumber(result.number_gears),
    seats: asCleanNumber(result.number_seats),
    registrationDate:
      asCleanString(result.first_registration_date) ?? asCleanString(result.registration_date),
    manufacturedYear: asCleanNumber(result.manufactured_year),
    isScrapped: Boolean(result.is_scrapped),
    scrappedDate: asCleanString(result.scrapped_date),
    certificateOfDestructionIssued: Boolean(result.certificate_of_destruction_issued),
    isExported: Boolean(result.is_exported),
    wasExported: Boolean(result.was_exported),
    exportedDate: asCleanString(result.exported_date),
    isImported: Boolean(result.is_imported),
    importedDate: asCleanString(result.imported_date),
    isNonEuImport: Boolean(result.is_non_eu_import),
    currentColour: asCleanString(result.colour),
    originalColour: asCleanString(result.original_colour),
    colourChangesCount: asCleanNumber(result.colour_changes_qty) ?? colourChanges.length,
    colourChanges,
    keeperChangesCount: asCleanNumber(result.keeper_changes_qty) ?? keeperChanges.length,
    keeperChanges,
    v5cIssueDates,
    plateTransfersCount: asCleanNumber(result.cherished_data_qty) ?? plateTransfers.length,
    plateTransfers,
    financeCount: asCleanNumber(result.finance_data_qty) ?? financeItems.length,
    financeItems,
    stolenCount: asCleanNumber(result.stolen_vehicle_data_qty) ?? stolenItems.length,
    stolenItems,
    writeOffCount: asCleanNumber(result.condition_data_qty) ?? writeOffItems.length,
    writeOffItems,
    highRiskCount: asCleanNumber(result.high_risk_data_qty) ?? highRiskItems.length,
    highRiskItems,
    previousSearchCount: asCleanNumber(result.previous_search_qty) ?? 0,
  };
}

async function fetchOneAutoJson(
  url: string,
  apiKey: string,
): Promise<{
  ok: boolean;
  status: number;
  timedOut: boolean;
  payload: Record<string, unknown> | null;
}> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ONE_AUTO_TIMEOUT_MS);

  try {
    const res = await fetch(url, {
      method: 'GET',
      signal: controller.signal,
      headers: {
        'x-api-key': apiKey,
        Accept: 'application/json',
      },
    });
    const payload = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    return { ok: res.ok, status: res.status, timedOut: false, payload };
  } catch (err) {
    const timedOut = err instanceof DOMException && err.name === 'AbortError';
    return { ok: false, status: timedOut ? 504 : 502, timedOut, payload: null };
  } finally {
    clearTimeout(timer);
  }
}

function extractOneAutoError(payload: Record<string, unknown> | null, status: number): string {
  const resultObj =
    payload?.result && typeof payload.result === 'object'
      ? (payload.result as Record<string, unknown>)
      : null;
  const nestedErr = asCleanString(resultObj?.error);
  const msg = asCleanString(payload?.message);
  const topErr = asCleanString(payload?.error);
  return sanitizeClientError(
    nestedErr ?? msg ?? topErr,
    `One Auto API returned HTTP ${status}`,
  );
}

Deno.serve(async (req: Request): Promise<Response> => {
  const preflight = handleCorsPreflight(req);
  if (preflight) return preflight;

  if (req.method !== 'POST') {
    return errorResponse('Method not allowed. Use POST.', 405, undefined, req);
  }

  const startedAt = Date.now();
  const rawBaseUrl = (
    Deno.env.get('ONE_AUTO_API_BASE_URL')?.trim().replace(/^["']|["']$/g, '') ||
    DEFAULT_ONE_AUTO_API_BASE_URL
  ).replace(/\/+$/, '');
  const baseUrl = rawBaseUrl.replace(/\/(carguide|experian|autotrader|brego)\/.*$/i, '');
  const isSandboxMode = baseUrl.toLowerCase().includes('sandbox.oneautoapi.com');

  let body: VehicleProvenanceRequest & { requestId?: string };
  try {
    body = (await req.json()) as VehicleProvenanceRequest & { requestId?: string };
  } catch {
    return errorResponse('Invalid JSON request body.', 400, undefined, req);
  }

  const vrm = normalizeVrm(body.vrm ?? '');
  if (!/^[A-Z0-9]{2,8}$/.test(vrm)) {
    return errorResponse('Provide a valid UK vehicle registration mark (vrm).', 400, undefined, req);
  }

  const hasExplicitMileage =
    typeof body.currentMileage === 'number' &&
    Number.isFinite(body.currentMileage) &&
    body.currentMileage > 0;
  const mileageUsed = hasExplicitMileage
    ? Math.round(body.currentMileage!)
    : DEFAULT_VALUATION_MILEAGE;
  const mileageAssumed = !hasExplicitMileage;

  const cleanMake =
    typeof body.make === 'string' && body.make.trim() ? body.make.trim().toUpperCase() : undefined;
  const cleanYear =
    typeof body.yearOfManufacture === 'number' && Number.isFinite(body.yearOfManufacture)
      ? Math.round(body.yearOfManufacture)
      : undefined;

  // Authentication is ALWAYS enforced (even in sandbox mode)
  let authedUserId: string | null = null;
  let reservationId: number | null = null;
  let sharedReservation = false;

  const internalTrade = await verifyInternalTradeReportCall(req, vrm);
  if (internalTrade.ok) {
    authedUserId = internalTrade.userId;
  } else {
    const auth = await requireAuthenticatedUser(req);
    if (!auth.ok) {
      return jsonResponse({ success: false, error: auth.message }, auth.status, req);
    }
    authedUserId = auth.user.id;

    // Fail-closed rate limit
    const withinLimit = await checkUserRateLimit(
      authedUserId,
      'vehicle-provenance',
      RATE_LIMIT_PER_HOUR,
      { failClosed: true },
    );
    if (!withinLimit) {
      return errorResponse(
        'Hourly provenance lookup rate limit exceeded or rate limiter unavailable. Please retry later.',
        429,
        undefined,
        req,
      );
    }

    // Sandbox safeguard: block fictional Experian/AutoTrader data on real plates & mark not_performed
    if (isSandboxMode && !SANDBOX_TEST_VRMS.has(vrm)) {
      return jsonResponse(
        {
          success: true,
          vrm,
          cached: false,
          sandboxMode: true,
          sandboxBlockedRealPlate: true,
          provenance: null,
          valuation: null,
          checkStatuses: {
            finance: 'not_performed',
            stolen: 'not_performed',
            writeOff: 'not_performed',
            scrapped: 'not_performed',
            highRisk: 'not_performed',
            valuation: 'not_performed',
          },
          errors: [],
          checkedAt: new Date().toISOString(),
        } satisfies VehicleProvenanceResponse,
        200,
        req,
      );
    }

    // Atomic fail-closed credit reservation BEFORE firing chargeable supplier calls
    if (!isSandboxMode) {
      const idempotencyKey =
        req.headers.get('x-idempotency-key')?.trim() ||
        body.requestId?.trim() ||
        null;
      const reservation = await reserveVehiclePaidCredit(auth.user, vrm, {
        requestId: idempotencyKey,
        operation: 'vehicle-provenance',
      });
      if (!reservation.allowed) {
        return jsonResponse(
          {
            success: false,
            error: reservation.reason,
            checkStatuses: {
              finance: 'not_performed',
              stolen: 'not_performed',
              writeOff: 'not_performed',
              scrapped: 'not_performed',
              highRisk: 'not_performed',
              valuation: 'not_performed',
            },
          },
          reservation.statusCode,
          req,
        );
      }
      reservationId = reservation.reservationId;
      sharedReservation = reservation.sharedReservation;
    }
  }

  const safeReleaseReservation = async (reason: string): Promise<boolean> => {
    if (reservationId !== null && !sharedReservation) {
      return await releaseVehiclePaidCredit(reservationId, reason);
    }
    return false;
  };

  if (isSandboxMode && !SANDBOX_TEST_VRMS.has(vrm)) {
    return jsonResponse(
      {
        success: true,
        vrm,
        cached: false,
        sandboxMode: true,
        sandboxBlockedRealPlate: true,
        provenance: null,
        valuation: null,
        checkStatuses: {
          finance: 'not_performed',
          stolen: 'not_performed',
          writeOff: 'not_performed',
          scrapped: 'not_performed',
          highRisk: 'not_performed',
          valuation: 'not_performed',
        },
        errors: [],
        checkedAt: new Date().toISOString(),
      } satisfies VehicleProvenanceResponse,
      200,
      req,
    );
  }

  // Short 15-min dedup cache only (prevents accidental double-clicks; never serves multi-day stale Finance/Stolen!)
  if (!isSandboxMode && !body.forceLive) {
    const cachedRow = await readCache(vrm);
    if (cachedRow) {
      const checkedAtMs = Date.parse(cachedRow.checked_at);
      const mileageDiff =
        typeof cachedRow.valuation_mileage === 'number'
          ? Math.abs(cachedRow.valuation_mileage - mileageUsed)
          : 0;
      const identityMatch =
        (!cleanMake || !cachedRow.make || cleanMake === cachedRow.make.toUpperCase()) &&
        (!cleanYear || !cachedRow.year_of_manufacture || cleanYear === cachedRow.year_of_manufacture);

      const isFreshDedup =
        identityMatch &&
        Number.isFinite(checkedAtMs) &&
        Date.now() - checkedAtMs < LIVE_DEDUP_TTL_MS &&
        mileageDiff <= 500;

      if (isFreshDedup && cachedRow.provenance) {
        if (reservationId !== null) {
          const commitRes = await commitVehiclePaidCredit(reservationId, {
            vin: cachedRow.vin,
            make: cleanMake ?? cachedRow.make,
            year: cleanYear ?? cachedRow.year_of_manufacture,
          });
          if (!commitRes.ok) {
            await safeReleaseReservation('commit_failed_cache');
            return errorResponse('Unable to finalise report unlock. Please retry.', 503, undefined, req);
          }
        }
        const p = cachedRow.provenance;
        return jsonResponse(
          {
            success: true,
            vrm,
            cached: true,
            provenance: p,
            valuation: cachedRow.valuation
              ? { ...cachedRow.valuation, mileageAssumed }
              : null,
            checkStatuses: {
              finance: p.financeCount > 0 ? 'verified_adverse' : 'verified_clear',
              stolen: p.stolenCount > 0 ? 'verified_adverse' : 'verified_clear',
              writeOff: p.writeOffCount > 0 ? 'verified_adverse' : 'verified_clear',
              scrapped: p.isScrapped || p.certificateOfDestructionIssued ? 'verified_adverse' : 'verified_clear',
              highRisk: p.highRiskCount > 0 ? 'verified_adverse' : 'verified_clear',
              valuation: cachedRow.valuation ? 'verified_clear' : 'unavailable',
            },
            provenanceMeta: {
              provenance: {
                provider: 'One Auto API — Experian AutoCheck',
                endpoint: 'experian/autocheck/v3',
                retrievedAt: cachedRow.checked_at,
                sourceRef: p.vin ? `vin:${p.vin}` : `vrm:${vrm}`,
                cached: true,
                schemaValid: true,
              },
              ...(cachedRow.valuation
                ? {
                    valuation: {
                      provider: `One Auto API — ${cachedRow.valuation.provider}`,
                      endpoint:
                        cachedRow.valuation.provider === 'Brego'
                          ? 'brego/valuationfromvrm/v2'
                          : 'autotrader/valuationfromvrm/v2',
                      retrievedAt: cachedRow.checked_at,
                      sourceRef: `vrm:${vrm}`,
                      cached: true,
                      schemaValid: true,
                    },
                  }
                : {}),
            },
            errors: [],
            checkedAt: cachedRow.checked_at,
          } satisfies VehicleProvenanceResponse,
          200,
          req,
        );
      }
    }

    // Operational spend circuit-breaker BEFORE firing paid One Auto API calls
    const spendGuard = await checkOperationalSpendCap(PROVENANCE_EST_COST_PENCE);
    if (!spendGuard.allowed) {
      const refunded = await safeReleaseReservation('operational_spend_cap');
      return jsonResponse(
        {
          success: false,
          vrm,
          cached: false,
          provenance: null,
          valuation: null,
          checkStatuses: {
            finance: 'unavailable',
            stolen: 'unavailable',
            writeOff: 'unavailable',
            scrapped: 'unavailable',
            highRisk: 'unavailable',
            valuation: 'unavailable',
          },
          creditRefunded: refunded,
          errors: [spendGuard.reason || 'Daily operational supplier spend cap reached.'],
          error: spendGuard.reason || 'Paid provenance lookups are temporarily paused. No credit was deducted.',
        } satisfies VehicleProvenanceResponse,
        503,
        req,
      );
    }
  }

  const oneAutoApiKey = Deno.env.get('ONE_AUTO_API_KEY')?.trim().replace(/^["']|["']$/g, '');
  if (!oneAutoApiKey) {
    await safeReleaseReservation('missing_one_auto_api_key');
    return errorResponse(
      'Server misconfiguration: live provenance supplier credentials are not configured.',
      503,
      undefined,
      req,
    );
  }

  // B2C retail policy: use Brego combined valuations by default and NEVER call Auto Trader
  // unless AUTO_TRADER_LICENSED=true is explicitly confirmed. If skipValuation is true
  // (because vehicle-retail-enhanced fetches Brego combined current & future valuations once),
  // skip calling valuation here to prevent duplicate charges.
  const autoTraderLicensed =
    Deno.env.get('AUTO_TRADER_LICENSED')?.trim().toLowerCase() === 'true';
  const useAutoTrader =
    body.valuationProvider === 'autotrader' && autoTraderLicensed;
  const skipValuation = Boolean(body.skipValuation) && !internalTrade.ok;

  const autoCheckUrl = `${baseUrl}/experian/autocheck/v3?vehicle_registration_mark=${encodeURIComponent(vrm)}`;
  const forecastDate = (() => {
    const d = new Date();
    d.setUTCMonth(d.getUTCMonth() + 36);
    return d.toISOString().slice(0, 10);
  })();
  const bregoCombinedUrl = `${baseUrl}/brego/currentandfuturevaluationsfromvrm/v2?vehicle_registration_mark=${encodeURIComponent(vrm)}&current_mileage=${mileageUsed}&miles_per_annum=10000&forecast_date=${forecastDate}`;
  const bregoCurrentUrl = `${baseUrl}/brego/valuationfromvrm/v2?vehicle_registration_mark=${encodeURIComponent(vrm)}&current_mileage=${mileageUsed}`;
  const autoTraderUrl = `${baseUrl}/autotrader/valuationfromvrm/v2?vehicle_registration_mark=${encodeURIComponent(vrm)}&current_mileage=${mileageUsed}`;
  // Preserve B2B trade brego endpoint untouched; B2C retail uses Brego combined current & future endpoint
  const primaryValuationUrl = useAutoTrader
    ? autoTraderUrl
    : internalTrade.ok
      ? bregoCurrentUrl
      : bregoCombinedUrl;

  const [autoCheckRes, valuationRes] = await Promise.all([
    fetchOneAutoJson(autoCheckUrl, oneAutoApiKey),
    skipValuation
      ? Promise.resolve({ ok: false, status: 0, timedOut: false, payload: null })
      : fetchOneAutoJson(primaryValuationUrl, oneAutoApiKey),
  ]);

  const errors: string[] = [];
  let provenance: VehicleProvenanceData | null = null;
  let rawProvenanceResultObj: Record<string, unknown> | null = null;
  let provenanceFailureStatus: SupplierCheckStatus = 'unavailable';
  const rawProvenance: unknown = autoCheckRes.payload;

  if (autoCheckRes.timedOut) {
    provenanceFailureStatus = 'supplier_timeout';
    errors.push('Experian AutoCheck: Supplier request timed out.');
  } else if (!autoCheckRes.ok) {
    provenanceFailureStatus = 'unavailable';
    errors.push(`Experian AutoCheck: ${extractOneAutoError(autoCheckRes.payload, autoCheckRes.status)}`);
  } else {
    const validation = validateExperianAutoCheckPayload(autoCheckRes.payload);
    if (validation.valid && autoCheckRes.payload?.result && typeof autoCheckRes.payload.result === 'object') {
      rawProvenanceResultObj = autoCheckRes.payload.result as Record<string, unknown>;
      provenance = mapExperianAutoCheck(rawProvenanceResultObj);
    } else {
      provenanceFailureStatus = validation.status;
      errors.push(`Experian AutoCheck: ${validation.reason || 'Invalid supplier payload.'}`);
    }
  }

  let valuation: VehicleValuationData | null = null;
  let rawValuation: unknown = valuationRes.payload;
  let valuationStatus: SupplierCheckStatus = skipValuation ? 'not_performed' : 'unavailable';

  if (skipValuation) {
    valuationStatus = 'not_performed';
  } else if (valuationRes.timedOut) {
    valuationStatus = 'supplier_timeout';
    errors.push('Valuation: Supplier request timed out.');
  } else if (valuationRes.ok) {
    const payload = valuationRes.payload;
    const resultObj =
      payload?.result && typeof payload.result === 'object'
        ? (payload.result as Record<string, unknown>)
        : null;
    if (!useAutoTrader) {
      // Handle both Brego combined (`result.valuations[]`) and Brego current (`result.retail_average_valuation`)
      const valuationsArr = Array.isArray(resultObj?.valuations)
        ? (resultObj.valuations as Array<Record<string, unknown>>)
        : [];
      const currentBlock =
        valuationsArr.find((v) => /current|now|today/i.test(String(v.version ?? ''))) ??
        valuationsArr[0] ??
        resultObj;

      if (payload?.success === true && currentBlock) {
        const retailAvg = asCleanNumber(currentBlock.retail_average_valuation);
        const tradeAvg = asCleanNumber(currentBlock.trade_average_valuation);
        if (retailAvg !== null || tradeAvg !== null) {
          valuation = {
            provider: 'Brego',
            vehicleDesc: asCleanString(resultObj?.vehicle_desc),
            mileageUsed,
            mileageAssumed,
            retailValuation: retailAvg,
            privateValuation:
              retailAvg && tradeAvg ? Math.round((retailAvg + tradeAvg) / 2) : null,
            partExchangeValuation: asCleanNumber(currentBlock.trade_low_valuation) ?? tradeAvg,
            tradeValuation: tradeAvg,
          };
          valuationStatus = 'verified_clear';
        } else {
          valuationStatus = 'invalid_response';
          errors.push('Brego Valuation: Supplier returned no valuation figures.');
        }
      } else {
        valuationStatus = 'invalid_response';
        errors.push(`Brego Valuation: ${extractOneAutoError(payload, valuationRes.status)}`);
      }
    } else if (payload?.success === true && resultObj) {
      const retailVal = asCleanNumber(resultObj.retail_valuation);
      const privateVal = asCleanNumber(resultObj.private_valuation);
      const tradeVal = asCleanNumber(resultObj.trade_valuation);
      if (retailVal !== null || privateVal !== null || tradeVal !== null) {
        valuation = {
          provider: 'Auto Trader',
          vehicleDesc: asCleanString(resultObj.vehicle_desc),
          mileageUsed,
          mileageAssumed,
          retailValuation: retailVal,
          privateValuation: privateVal,
          partExchangeValuation: asCleanNumber(resultObj.part_exchange_valuation),
          tradeValuation: tradeVal,
        };
        valuationStatus = 'verified_clear';
      } else {
        valuationStatus = 'invalid_response';
        errors.push('Auto Trader Valuation: Supplier returned no valuation figures.');
      }
    } else {
      valuationStatus = 'invalid_response';
      errors.push(`Auto Trader Valuation: ${extractOneAutoError(payload, valuationRes.status)}`);
    }
  } else {
    valuationStatus = 'unavailable';
    errors.push(`Valuation: ${extractOneAutoError(valuationRes.payload, valuationRes.status)}`);
  }

  const experianStatuses = buildExperianCheckStatuses(
    rawProvenanceResultObj,
    provenanceFailureStatus,
  );
  const checkStatuses = {
    ...experianStatuses,
    valuation: valuationStatus,
  };

  if (!provenance && !valuation) {
    await logApiUsage({
      userId: authedUserId,
      functionName: 'vehicle-provenance',
      provider: 'oneauto_experian_valuation',
      vrm,
      statusCode: 502,
      latencyMs: Date.now() - startedAt,
    });

    const refunded = await safeReleaseReservation('provenance_and_valuation_failed');

    return jsonResponse(
      {
        success: false,
        vrm,
        cached: false,
        provenance: null,
        valuation: null,
        checkStatuses,
        creditRefunded: refunded,
        errors,
        error:
          errors.join(' | ') ||
          'Provenance and valuation lookup failed. No report credit was deducted.',
      } satisfies VehicleProvenanceResponse,
      502,
      req,
    );
  }

  const checkedAt = new Date().toISOString();
  let creditRefunded = false;

  if (!isSandboxMode) {
    // Commit credit ONLY when validated Experian provenance actually succeeded;
    // if Experian failed (even if valuation succeeded), release credit so customer isn't charged for a missing HPI check!
    if (provenance && reservationId !== null) {
      const commitRes = await commitVehiclePaidCredit(reservationId, {
        vin: provenance.vin,
        make: provenance.manufacturer ?? cleanMake,
        year: provenance.manufacturedYear ?? cleanYear,
      });
      if (!commitRes.ok) {
        await safeReleaseReservation('commit_failed_post_provenance');
        return errorResponse(
          'Unable to finalise report unlock after supplier check. Please retry.',
          503,
          undefined,
          req,
        );
      }
    } else if (!provenance && reservationId !== null) {
      creditRefunded = await safeReleaseReservation(`experian_${provenanceFailureStatus}`);
    }

    const hasCritical = Boolean(
      provenance &&
        (provenance.financeCount > 0 ||
          provenance.stolenCount > 0 ||
          provenance.writeOffCount > 0 ||
          provenance.isScrapped ||
          provenance.highRiskCount > 0),
    );
    await upsertCache({
      vrm,
      vin: provenance?.vin ?? null,
      make: provenance?.manufacturer ?? cleanMake ?? null,
      year_of_manufacture: provenance?.manufacturedYear ?? cleanYear ?? null,
      provenance,
      valuation,
      valuation_mileage: mileageUsed,
      has_critical_marker: hasCritical,
      raw_provenance: rawProvenance,
      raw_valuation: rawValuation,
      checked_at: checkedAt,
    });

    await logApiUsage({
      userId: authedUserId,
      functionName: 'vehicle-provenance',
      provider: 'oneauto_experian_valuation',
      vrm,
      statusCode: 200,
      latencyMs: Date.now() - startedAt,
      estCostPence: provenance && valuation ? PROVENANCE_EST_COST_PENCE : provenance ? 150 : 45,
    });
  }

  return jsonResponse(
    {
      success: true,
      vrm,
      cached: false,
      ...(isSandboxMode ? { sandboxMode: true } : {}),
      provenance,
      valuation,
      checkStatuses,
      provenanceMeta: {
        ...(provenance
          ? {
              provenance: {
                provider: 'One Auto API — Experian AutoCheck',
                endpoint: 'experian/autocheck/v3',
                retrievedAt: checkedAt,
                sourceRef: provenance.vin ? `vin:${provenance.vin}` : `vrm:${vrm}`,
                cached: false,
                schemaValid: true,
              },
            }
          : {}),
        ...(valuation
          ? {
              valuation: {
                provider: `One Auto API — ${valuation.provider}`,
                endpoint:
                  valuation.provider === 'Brego'
                    ? 'brego/valuationfromvrm/v2'
                    : 'autotrader/valuationfromvrm/v2',
                retrievedAt: checkedAt,
                sourceRef: `vrm:${vrm}`,
                cached: false,
                schemaValid: true,
              },
            }
          : {}),
      },
      ...(creditRefunded ? { creditRefunded: true } : {}),
      errors,
      checkedAt,
    } satisfies VehicleProvenanceResponse,
    200,
    req,
  );
});
