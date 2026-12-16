import { errorResponse, handleCorsPreflight, jsonResponse } from '../_shared/cors.ts';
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
const PROVENANCE_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days (keeps valuations fresh)
const ONE_AUTO_TIMEOUT_MS = 15_000;
const AUTH_TIMEOUT_MS = 5_000;
const DEFAULT_VALUATION_MILEAGE = 45_000;

interface SupabaseAuthUser {
  id?: string;
  email?: string;
  app_metadata?: Record<string, unknown>;
}

interface ProvenanceCacheRow {
  vrm: string;
  provenance: VehicleProvenanceData | null;
  valuation: VehicleValuationData | null;
  valuation_mileage: number | null;
  checked_at: string;
}

type EntitlementResult =
  | { ok: true; userId: string }
  | { ok: false; status: 401 | 403; message: string };

const PAID_PLAN_VALUES = new Set([
  'buyer_pass',
  'trade_pro',
  'pro',
  'paid',
  'trader',
]);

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

/**
 * Verifies the caller's Supabase JWT server-side via `/auth/v1/user` and checks
 * server-controlled `app_metadata`, `profiles.plan_tier`, or `PREMIUM_ALLOWLIST_EMAILS`.
 */
async function verifyPaidEntitlement(req: Request): Promise<EntitlementResult> {
  const authHeader = req.headers.get('Authorization')?.trim();
  if (!authHeader || !authHeader.toLowerCase().startsWith('bearer ')) {
    return {
      ok: false,
      status: 401,
      message: 'Authentication required. Sign in to run official UK provenance & valuation checks.',
    };
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL')?.trim().replace(/\/+$/, '');
  const apiKey =
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')?.trim() ||
    Deno.env.get('SUPABASE_ANON_KEY')?.trim();

  if (!supabaseUrl || !apiKey) {
    return {
      ok: false,
      status: 401,
      message: 'Server authentication configuration is unavailable.',
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), AUTH_TIMEOUT_MS);

  try {
    const res = await fetch(`${supabaseUrl}/auth/v1/user`, {
      method: 'GET',
      signal: controller.signal,
      headers: {
        Authorization: authHeader,
        apikey: apiKey,
      },
    });

    if (!res.ok) {
      return {
        ok: false,
        status: 401,
        message: 'Invalid or expired session token. Please sign in again.',
      };
    }

    const user = (await res.json().catch(() => null)) as SupabaseAuthUser | null;
    if (!user?.id) {
      return { ok: false, status: 401, message: 'Unable to verify authenticated user.' };
    }

    const appMeta = user.app_metadata ?? {};
    const plan = typeof appMeta.plan === 'string' ? appMeta.plan.toLowerCase() : '';
    const tier = typeof appMeta.tier === 'string' ? appMeta.tier.toLowerCase() : '';
    const subStatus =
      typeof appMeta.subscription_status === 'string'
        ? appMeta.subscription_status.toLowerCase()
        : '';
    const role = typeof appMeta.role === 'string' ? appMeta.role.toLowerCase() : '';
    const entitlements = Array.isArray(appMeta.entitlements)
      ? appMeta.entitlements
          .filter((e): e is string => typeof e === 'string')
          .map((e) => e.toLowerCase())
      : [];

    if (
      PAID_PLAN_VALUES.has(plan) ||
      PAID_PLAN_VALUES.has(tier) ||
      entitlements.includes('buyer_pass') ||
      entitlements.includes('trade_pro') ||
      appMeta.buyer_pass === true ||
      appMeta.trade_pro === true ||
      subStatus === 'active' ||
      subStatus === 'trialing' ||
      role === 'admin'
    ) {
      return { ok: true, userId: user.id };
    }

    const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')?.trim();
    if (serviceKey) {
      try {
        const profileRes = await fetch(
          `${supabaseUrl}/rest/v1/profiles?id=eq.${encodeURIComponent(user.id)}&select=plan_tier&limit=1`,
          {
            method: 'GET',
            headers: {
              apikey: serviceKey,
              Authorization: `Bearer ${serviceKey}`,
              Accept: 'application/json',
            },
          },
        );
        if (profileRes.ok) {
          const rows = (await profileRes.json().catch(() => [])) as Array<{ plan_tier?: string }>;
          const profileTier = rows[0]?.plan_tier?.toLowerCase() ?? '';
          if (PAID_PLAN_VALUES.has(profileTier)) {
            return { ok: true, userId: user.id };
          }
        }
      } catch {
        // Ignore if profiles table does not exist yet
      }
    }

    const allowlistRaw = Deno.env.get('PREMIUM_ALLOWLIST_EMAILS')?.trim();
    if (allowlistRaw && user.email) {
      const allowed = new Set(
        allowlistRaw
          .split(',')
          .map((e) => e.trim().toLowerCase())
          .filter(Boolean),
      );
      if (allowed.has(user.email.toLowerCase())) {
        return { ok: true, userId: user.id };
      }
    }

    return {
      ok: false,
      status: 403,
      message:
        'Upgrade to Buyer Pass or Trade Pro to unlock official UK provenance (Finance, Stolen, Write-Off) & Auto Trader Valuation.',
    };
  } catch {
    return { ok: false, status: 401, message: 'Failed to verify authentication token.' };
  } finally {
    clearTimeout(timer);
  }
}

async function readCache(vrm: string): Promise<ProvenanceCacheRow | null> {
  const supabaseUrl = Deno.env.get('SUPABASE_URL')?.trim().replace(/\/+$/, '');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')?.trim();
  if (!supabaseUrl || !serviceKey) return null;

  const url = `${supabaseUrl}/rest/v1/vehicle_provenance_cache?vrm=eq.${encodeURIComponent(vrm)}&select=vrm,provenance,valuation,valuation_mileage,checked_at&limit=1`;
  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: {
        apikey: serviceKey,
        Authorization: `Bearer ${serviceKey}`,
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
  provenance: VehicleProvenanceData | null;
  valuation: VehicleValuationData | null;
  valuation_mileage: number;
  has_critical_marker: boolean;
  raw_provenance: unknown;
  raw_valuation: unknown;
  checked_at: string;
}): Promise<void> {
  const supabaseUrl = Deno.env.get('SUPABASE_URL')?.trim().replace(/\/+$/, '');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')?.trim();
  if (!supabaseUrl || !serviceKey) return;

  const url = `${supabaseUrl}/rest/v1/vehicle_provenance_cache?on_conflict=vrm`;
  try {
    await fetch(url, {
      method: 'POST',
      headers: {
        apikey: serviceKey,
        Authorization: `Bearer ${serviceKey}`,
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

  const rawBaseUrl = (
    Deno.env.get('ONE_AUTO_API_BASE_URL')?.trim().replace(/^["']|["']$/g, '') ||
    DEFAULT_ONE_AUTO_API_BASE_URL
  ).replace(/\/+$/, '');
  const baseUrl = rawBaseUrl.replace(/\/(carguide|experian|autotrader|brego)\/.*$/i, '');
  const isSandboxMode = baseUrl.toLowerCase().includes('sandbox.oneautoapi.com');

  // 1. Enforce paid entitlement on Production (bypassed ONLY on sandbox.oneautoapi.com for AB21 ABC testing)
  if (!isSandboxMode) {
    const entitlement = await verifyPaidEntitlement(req);
    if (!entitlement.ok) {
      return jsonResponse({ success: false, error: entitlement.message }, entitlement.status);
    }
  }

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

  const mileageUsed =
    typeof body.currentMileage === 'number' &&
    Number.isFinite(body.currentMileage) &&
    body.currentMileage > 0
      ? Math.round(body.currentMileage)
      : DEFAULT_VALUATION_MILEAGE;

  // 2. Sandbox safeguard: Experian AutoCheck & Auto Trader Sandbox return hardcoded
  // fictional Stolen/Finance/Scrapped/Write-Off + MINI valuation data for EVERY plate.
  // Never attach fictional provenance alerts or wrong-car valuations to real UK plates.
  if (isSandboxMode && !SANDBOX_TEST_VRMS.has(vrm)) {
    const response: VehicleProvenanceResponse = {
      success: true,
      vrm,
      cached: false,
      sandboxMode: true,
      sandboxBlockedRealPlate: true,
      provenance: null,
      valuation: null,
      errors: [],
      checkedAt: new Date().toISOString(),
    };
    return jsonResponse(response);
  }

  // 3. Check Supabase cache (Production only)
  if (!isSandboxMode) {
    const cachedRow = await readCache(vrm);
    if (cachedRow) {
      const checkedAtMs = Date.parse(cachedRow.checked_at);
      const mileageDiff =
        typeof cachedRow.valuation_mileage === 'number'
          ? Math.abs(cachedRow.valuation_mileage - mileageUsed)
          : 0;
      const isFresh =
        Number.isFinite(checkedAtMs) &&
        Date.now() - checkedAtMs < PROVENANCE_CACHE_TTL_MS &&
        mileageDiff <= 2_500;

      if (isFresh && (cachedRow.provenance || cachedRow.valuation)) {
        const response: VehicleProvenanceResponse = {
          success: true,
          vrm,
          cached: true,
          provenance: cachedRow.provenance,
          valuation: cachedRow.valuation,
          errors: [],
          checkedAt: cachedRow.checked_at,
        };
        return jsonResponse(response);
      }
    }
  }

  const oneAutoApiKey = Deno.env.get('ONE_AUTO_API_KEY')?.trim().replace(/^["']|["']$/g, '');
  if (!oneAutoApiKey) {
    return errorResponse('Server misconfiguration: ONE_AUTO_API_KEY is not set.', 500);
  }

  const autoCheckUrl = `${baseUrl}/experian/autocheck/v3?vehicle_registration_mark=${encodeURIComponent(vrm)}`;
  const autoTraderUrl = `${baseUrl}/autotrader/valuationfromvrm/v2?vehicle_registration_mark=${encodeURIComponent(vrm)}&current_mileage=${mileageUsed}`;

  const [autoCheckSettled, valuationSettled] = await Promise.allSettled([
    fetchOneAutoJson(autoCheckUrl, oneAutoApiKey),
    fetchOneAutoJson(autoTraderUrl, oneAutoApiKey),
  ]);

  const errors: string[] = [];
  let provenance: VehicleProvenanceData | null = null;
  let rawProvenance: unknown = null;
  let valuation: VehicleValuationData | null = null;
  let rawValuation: unknown = null;

  // Parse Experian AutoCheck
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

  // Parse Auto Trader Valuation (with Brego fallback if Auto Trader fails)
  if (valuationSettled.status === 'fulfilled') {
    const { ok, status, payload } = valuationSettled.value;
    rawValuation = payload;
    const resultObj =
      payload?.result && typeof payload.result === 'object'
        ? (payload.result as Record<string, unknown>)
        : null;
    if (ok && payload?.success && resultObj) {
      valuation = {
        provider: 'Auto Trader',
        vehicleDesc: asCleanString(resultObj.vehicle_desc),
        mileageUsed,
        retailValuation: asCleanNumber(resultObj.retail_valuation),
        privateValuation: asCleanNumber(resultObj.private_valuation),
        partExchangeValuation: asCleanNumber(resultObj.part_exchange_valuation),
        tradeValuation: asCleanNumber(resultObj.trade_valuation),
      };
    } else {
      // Secondary fallback: Brego valuation
      try {
        const bregoUrl = `${baseUrl}/brego/valuationfromvrm/v2?vehicle_registration_mark=${encodeURIComponent(vrm)}&current_mileage=${mileageUsed}`;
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

  // Persist to cache (Production only)
  if (!isSandboxMode) {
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
      provenance,
      valuation,
      valuation_mileage: mileageUsed,
      has_critical_marker: hasCritical,
      raw_provenance: rawProvenance,
      raw_valuation: rawValuation,
      checked_at: checkedAt,
    });
  }

  const response: VehicleProvenanceResponse = {
    success: true,
    vrm,
    cached: false,
    ...(isSandboxMode ? { sandboxMode: true } : {}),
    provenance,
    valuation,
    errors,
    checkedAt,
  };

  return jsonResponse(response);
});
