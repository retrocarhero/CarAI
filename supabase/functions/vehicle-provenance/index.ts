import { errorResponse, handleCorsPreflight, jsonResponse } from '../_shared/cors.ts';
import {
  checkUserRateLimit,
  getSupabaseServerConfig,
  logApiUsage,
  requireAuthenticatedUser,
} from '../_shared/auth.ts';
import {
  checkVehiclePaidAccess,
  commitVehicleCreditUnlock,
} from '../_shared/entitlements.ts';
import { verifyInternalTradeReportCall } from '../_shared/trade.ts';
import type {
  ProvenanceColourChange,
  ProvenanceFinanceItem,
  ProvenanceHighRiskItem,
  ProvenanceKeeperChange,
  ProvenancePlateTransfer,
  ProvenanceStolenItem,
  ProvenanceWriteOffItem,
  VehicleProvenanceData,
  VehicleProvenanceRequest,
  VehicleProvenanceResponse,
  VehicleValuationData,
} from '../_shared/types.ts';

const DEFAULT_ONE_AUTO_API_BASE_URL = 'https://api.oneautoapi.com';
const SANDBOX_TEST_VRMS = new Set(['AB21ABC']);
// Short 15-minute same-session dedup ONLY — NEVER serve 7-day stale Finance/Stolen markers (#10)!
const LIVE_DEDUP_TTL_MS = 15 * 60 * 1000;
const ONE_AUTO_TIMEOUT_MS = 15_000;
const DEFAULT_VALUATION_MILEAGE = 45_000;
const RATE_LIMIT_PER_HOUR = 60;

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
  return val.filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'));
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
): Promise<{ ok: boolean; status: number; payload: Record<string, unknown> | null }> {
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
    return { ok: res.ok, status: res.status, payload };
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
  return nestedErr ?? msg ?? topErr ?? `One Auto API returned HTTP ${status}`;
}

Deno.serve(async (req: Request): Promise<Response> => {
  const preflight = handleCorsPreflight(req);
  if (preflight) return preflight;

  if (req.method !== 'POST') {
    return errorResponse('Method not allowed. Use POST.', 405);
  }

  const startedAt = Date.now();
  const rawBaseUrl = (
    Deno.env.get('ONE_AUTO_API_BASE_URL')?.trim().replace(/^["']|["']$/g, '') ||
    DEFAULT_ONE_AUTO_API_BASE_URL
  ).replace(/\/+$/, '');
  const baseUrl = rawBaseUrl.replace(/\/(carguide|experian|autotrader|brego)\/.*$/i, '');
  const isSandboxMode = baseUrl.toLowerCase().includes('sandbox.oneautoapi.com');

  let body: VehicleProvenanceRequest;
  try {
    body = (await req.json()) as VehicleProvenanceRequest;
  } catch {
    return errorResponse('Invalid JSON request body.', 400);
  }

  const vrm = normalizeVrm(body.vrm ?? '');
  if (!/^[A-Z0-9]{2,8}$/.test(vrm)) {
    return errorResponse('Provide a valid UK vehicle registration mark (vrm).', 400);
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

  // Sandbox safeguard: block fictional Experian/AutoTrader data on real plates
  if (isSandboxMode && !SANDBOX_TEST_VRMS.has(vrm)) {
    return jsonResponse({
      success: true,
      vrm,
      cached: false,
      sandboxMode: true,
      sandboxBlockedRealPlate: true,
      provenance: null,
      valuation: null,
      errors: [],
      checkedAt: new Date().toISOString(),
    } satisfies VehicleProvenanceResponse);
  }

  // Unified authentication, rate limit & paid credit verification (Production)
  let authedUserId: string | null = null;
  let requiresCreditCommit = false;

  if (!isSandboxMode) {
    const internalTrade = await verifyInternalTradeReportCall(req, vrm);
    if (internalTrade.ok) {
      authedUserId = internalTrade.userId;
      requiresCreditCommit = false;
    } else {
      const auth = await requireAuthenticatedUser(req);
      if (!auth.ok) {
        return jsonResponse({ success: false, error: auth.message }, auth.status);
      }
      authedUserId = auth.user.id;

      const withinLimit = await checkUserRateLimit(
        authedUserId,
        'vehicle-provenance',
        RATE_LIMIT_PER_HOUR,
      );
      if (!withinLimit) {
        return errorResponse('Hourly provenance lookup rate limit exceeded. Please retry later.', 429);
      }

      const access = await checkVehiclePaidAccess(auth.user, vrm);
      if (!access.allowed) {
        return jsonResponse({ success: false, error: access.reason }, 403);
      }
      requiresCreditCommit = access.requiresCreditCommit;
    }
  }

  // Short 15-min dedup cache only (prevents accidental double-clicks; never serves 7-day stale Finance/Stolen!)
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
        if (requiresCreditCommit && authedUserId) {
          await commitVehicleCreditUnlock(authedUserId, vrm, {
            vin: cachedRow.vin,
            make: cleanMake ?? cachedRow.make,
            year: cleanYear ?? cachedRow.year_of_manufacture,
          });
        }
        return jsonResponse({
          success: true,
          vrm,
          cached: true,
          provenance: cachedRow.provenance,
          valuation: cachedRow.valuation
            ? { ...cachedRow.valuation, mileageAssumed }
            : null,
          errors: [],
          checkedAt: cachedRow.checked_at,
        } satisfies VehicleProvenanceResponse);
      }
    }
  }

  const oneAutoApiKey = Deno.env.get('ONE_AUTO_API_KEY')?.trim().replace(/^["']|["']$/g, '');
  if (!oneAutoApiKey) {
    return errorResponse('Server misconfiguration: ONE_AUTO_API_KEY is not set.', 500);
  }

  const preferBrego = body.valuationProvider === 'brego';
  const autoCheckUrl = `${baseUrl}/experian/autocheck/v3?vehicle_registration_mark=${encodeURIComponent(vrm)}`;
  const bregoUrl = `${baseUrl}/brego/valuationfromvrm/v2?vehicle_registration_mark=${encodeURIComponent(vrm)}&current_mileage=${mileageUsed}`;
  const autoTraderUrl = `${baseUrl}/autotrader/valuationfromvrm/v2?vehicle_registration_mark=${encodeURIComponent(vrm)}&current_mileage=${mileageUsed}`;
  const primaryValuationUrl = preferBrego ? bregoUrl : autoTraderUrl;

  const [autoCheckSettled, valuationSettled] = await Promise.allSettled([
    fetchOneAutoJson(autoCheckUrl, oneAutoApiKey),
    fetchOneAutoJson(primaryValuationUrl, oneAutoApiKey),
  ]);

  const errors: string[] = [];
  let provenance: VehicleProvenanceData | null = null;
  let rawProvenance: unknown = null;
  let valuation: VehicleValuationData | null = null;
  let rawValuation: unknown = null;

  if (autoCheckSettled.status === 'fulfilled') {
    const { ok, status, payload } = autoCheckSettled.value;
    rawProvenance = payload;
    const resultObj =
      payload?.result && typeof payload.result === 'object'
        ? (payload.result as Record<string, unknown>)
        : null;
    if (ok && payload?.success && resultObj) {
      provenance = mapExperianAutoCheck(resultObj);
    } else {
      errors.push(`Experian AutoCheck: ${extractOneAutoError(payload, status)}`);
    }
  } else {
    errors.push(
      `Experian AutoCheck: ${
        autoCheckSettled.reason instanceof Error
          ? autoCheckSettled.reason.message
          : 'Request failed'
      }`,
    );
  }

  if (valuationSettled.status === 'fulfilled') {
    const { ok, status, payload } = valuationSettled.value;
    rawValuation = payload;
    const resultObj =
      payload?.result && typeof payload.result === 'object'
        ? (payload.result as Record<string, unknown>)
        : null;
    if (preferBrego) {
      if (ok && payload?.success && resultObj) {
        const retailAvg = asCleanNumber(resultObj.retail_average_valuation);
        const tradeAvg = asCleanNumber(resultObj.trade_average_valuation);
        valuation = {
          provider: 'Brego',
          vehicleDesc: null,
          mileageUsed,
          mileageAssumed,
          retailValuation: retailAvg,
          privateValuation:
            retailAvg && tradeAvg ? Math.round((retailAvg + tradeAvg) / 2) : null,
          partExchangeValuation: asCleanNumber(resultObj.trade_low_valuation) ?? tradeAvg,
          tradeValuation: tradeAvg,
        };
      } else {
        errors.push(`Brego Valuation: ${extractOneAutoError(payload, status)}`);
      }
    } else if (ok && payload?.success && resultObj) {
      valuation = {
        provider: 'Auto Trader',
        vehicleDesc: asCleanString(resultObj.vehicle_desc),
        mileageUsed,
        mileageAssumed,
        retailValuation: asCleanNumber(resultObj.retail_valuation),
        privateValuation: asCleanNumber(resultObj.private_valuation),
        partExchangeValuation: asCleanNumber(resultObj.part_exchange_valuation),
        tradeValuation: asCleanNumber(resultObj.trade_valuation),
      };
    } else {
      try {
        const bregoRes = await fetchOneAutoJson(bregoUrl, oneAutoApiKey);
        const bResult =
          bregoRes.payload?.result && typeof bregoRes.payload.result === 'object'
            ? (bregoRes.payload.result as Record<string, unknown>)
            : null;
        if (bregoRes.ok && bregoRes.payload?.success && bResult) {
          rawValuation = bregoRes.payload;
          const retailAvg = asCleanNumber(bResult.retail_average_valuation);
          const tradeAvg = asCleanNumber(bResult.trade_average_valuation);
          valuation = {
            provider: 'Brego',
            vehicleDesc: null,
            mileageUsed,
            mileageAssumed,
            retailValuation: retailAvg,
            privateValuation:
              retailAvg && tradeAvg ? Math.round((retailAvg + tradeAvg) / 2) : null,
            partExchangeValuation: asCleanNumber(bResult.trade_low_valuation) ?? tradeAvg,
            tradeValuation: tradeAvg,
          };
        } else {
          errors.push(`Valuation: ${extractOneAutoError(payload, status)}`);
        }
      } catch {
        errors.push(`Valuation: ${extractOneAutoError(payload, status)}`);
      }
    }
  } else {
    errors.push(
      `Valuation: ${
        valuationSettled.reason instanceof Error
          ? valuationSettled.reason.message
          : 'Request failed'
      }`,
    );
  }

  if (!provenance && !valuation) {
    await logApiUsage({
      userId: authedUserId,
      functionName: 'vehicle-provenance',
      provider: 'oneauto_experian_valuation',
      vrm,
      statusCode: 502,
      latencyMs: Date.now() - startedAt,
    });

    // Failed lookup: DO NOT deduct Buyer Pass credit!
    return jsonResponse(
      {
        success: false,
        vrm,
        cached: false,
        provenance: null,
        valuation: null,
        errors,
        error: errors.join(' | ') || 'Provenance and valuation lookup failed.',
      },
      502,
    );
  }

  const checkedAt = new Date().toISOString();

  if (!isSandboxMode) {
    // Deduct credit ONLY when Experian provenance actually succeeded (so failed finance/theft check never burns a credit!)
    if (provenance && requiresCreditCommit && authedUserId) {
      await commitVehicleCreditUnlock(authedUserId, vrm, {
        vin: provenance.vin,
        make: provenance.manufacturer ?? cleanMake,
        year: provenance.manufacturedYear ?? cleanYear,
      });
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
      estCostPence: provenance && valuation ? 220 : 120,
    });
  }

  return jsonResponse({
    success: true,
    vrm,
    cached: false,
    ...(isSandboxMode ? { sandboxMode: true } : {}),
    provenance,
    valuation,
    errors,
    checkedAt,
  } satisfies VehicleProvenanceResponse);
});
