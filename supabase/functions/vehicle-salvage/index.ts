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
import { validateSalvageGuidePayload } from '../_shared/supplierStatus.ts';
import { verifyInternalTradeReportCall } from '../_shared/trade.ts';
import type {
  SalvageCheckRequest,
  SalvageCheckResponse,
  SalvageRecord,
} from '../_shared/types.ts';

const DEFAULT_ONE_AUTO_API_BASE_URL = 'https://api.oneautoapi.com';
const SANDBOX_TEST_VRMS = new Set(['AB21ABC']);
const CLEAN_CACHE_TTL_MS = 24 * 60 * 60 * 1000; // 24h max for negative salvage checks (subject to supplier licence confirmation)
const ONE_AUTO_TIMEOUT_MS = 15_000;
const RATE_LIMIT_PER_HOUR = 60;
const SALVAGE_EST_COST_PENCE = 20;

interface SalvageCacheRow {
  vrm: string;
  vin?: string | null;
  make?: string | null;
  year_of_manufacture?: number | null;
  salvage_found: boolean;
  records: SalvageRecord[] | null;
  checked_at: string;
}

interface RawOneAutoSalvageRecord {
  salvage_auction_record_id?: number | string;
  salvage_auction_lot_desc?: string | null;
  salvage_auction_lot_date?: string | null;
  mileage?: number | string | null;
  primary_damage_desc?: string | null;
  secondary_damage_desc?: string | null;
  salvage_auction_location?: string | null;
  external_image_urls?: unknown;
  record_id?: string | number;
  recordId?: string | number;
  lot_desc?: string | null;
  lotDesc?: string | null;
  lot_date?: string | null;
  lotDate?: string | null;
  location?: string | null;
  primary_damage?: string | null;
  primaryDamage?: string | null;
  secondary_damage?: string | null;
  secondaryDamage?: string | null;
  externalImageUrls?: unknown;
}

function normalizeVrm(raw: string): string {
  return raw.trim().toUpperCase().replace(/\s+/g, '');
}

async function readSalvageCache(vrm: string): Promise<SalvageCacheRow | null> {
  const cfg = getSupabaseServerConfig();
  if (!cfg?.serviceKey) return null;

  const url = `${cfg.supabaseUrl}/rest/v1/vehicle_salvage_cache?vrm=eq.${encodeURIComponent(vrm)}&select=vrm,vin,make,year_of_manufacture,salvage_found,records,checked_at&limit=1`;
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
    const rows = (await res.json().catch(() => [])) as SalvageCacheRow[];
    return rows[0] ?? null;
  } catch {
    return null;
  }
}

async function upsertSalvageCache(payload: {
  vrm: string;
  vin: string | null;
  make: string | null;
  year_of_manufacture: number | null;
  salvage_found: boolean;
  records: SalvageRecord[];
  raw_response: unknown;
  checked_at: string;
}): Promise<void> {
  const cfg = getSupabaseServerConfig();
  if (!cfg?.serviceKey) return;

  const url = `${cfg.supabaseUrl}/rest/v1/vehicle_salvage_cache?on_conflict=vrm`;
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

function parseOptionalMileage(raw: number | string | null | undefined): number | null {
  if (typeof raw === 'number' && Number.isFinite(raw)) return Math.round(raw);
  if (typeof raw === 'string') {
    const cleaned = raw.replace(/[^0-9]/g, '');
    if (cleaned) {
      const parsed = Number.parseInt(cleaned, 10);
      return Number.isFinite(parsed) ? parsed : null;
    }
  }
  return null;
}

function extractImageUrls(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const urls: string[] = [];
  for (const item of raw) {
    if (typeof item === 'string' && /^https?:\/\//i.test(item.trim())) {
      urls.push(item.trim());
    } else if (item && typeof item === 'object') {
      const obj = item as Record<string, unknown>;
      const candidate = obj.url ?? obj.image_url ?? obj.imageUrl;
      if (typeof candidate === 'string' && /^https?:\/\//i.test(candidate.trim())) {
        urls.push(candidate.trim());
      }
    }
  }
  return Array.from(new Set(urls));
}

function mapSalvageRecords(rawRecords: RawOneAutoSalvageRecord[]): SalvageRecord[] {
  return rawRecords.map((rec, index) => {
    const rawId =
      rec.salvage_auction_record_id ?? rec.record_id ?? rec.recordId ?? index + 1;
    const lotDescRaw =
      rec.salvage_auction_lot_desc ?? rec.lot_desc ?? rec.lotDesc ?? null;
    const lotDateRaw =
      rec.salvage_auction_lot_date ?? rec.lot_date ?? rec.lotDate ?? null;
    const locationRaw = rec.salvage_auction_location ?? rec.location ?? null;
    const primaryDamageRaw =
      rec.primary_damage_desc ?? rec.primary_damage ?? rec.primaryDamage ?? null;
    const secondaryDamageRaw =
      rec.secondary_damage_desc ?? rec.secondary_damage ?? rec.secondaryDamage ?? null;

    return {
      recordId: rawId,
      lotDesc: typeof lotDescRaw === 'string' && lotDescRaw.trim() ? lotDescRaw.trim() : null,
      lotDate: typeof lotDateRaw === 'string' && lotDateRaw.trim() ? lotDateRaw.trim() : null,
      mileage: parseOptionalMileage(rec.mileage),
      location: typeof locationRaw === 'string' && locationRaw.trim() ? locationRaw.trim() : null,
      primaryDamage:
        typeof primaryDamageRaw === 'string' && primaryDamageRaw.trim()
          ? primaryDamageRaw.trim()
          : null,
      secondaryDamage:
        typeof secondaryDamageRaw === 'string' && secondaryDamageRaw.trim()
          ? secondaryDamageRaw.trim()
          : null,
      externalImageUrls: extractImageUrls(
        rec.external_image_urls ?? rec.externalImageUrls,
      ),
    };
  });
}

function cacheIdentityMatches(
  row: SalvageCacheRow,
  reqMeta: { vin?: string; make?: string; year?: number },
): boolean {
  if (reqMeta.vin && row.vin && reqMeta.vin.toUpperCase() !== row.vin.toUpperCase()) {
    return false;
  }
  if (reqMeta.make && row.make && reqMeta.make.toUpperCase() !== row.make.toUpperCase()) {
    return false;
  }
  if (
    typeof reqMeta.year === 'number' &&
    typeof row.year_of_manufacture === 'number' &&
    reqMeta.year !== row.year_of_manufacture
  ) {
    return false;
  }
  return true;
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
  const baseUrl = rawBaseUrl.replace(/\/carguide\/salvagecheck(\/v\d+)?$/i, '');
  const isSandboxMode = baseUrl.toLowerCase().includes('sandbox.oneautoapi.com');

  let body: SalvageCheckRequest & { requestId?: string };
  try {
    body = (await req.json()) as SalvageCheckRequest & { requestId?: string };
  } catch {
    return errorResponse('Invalid JSON request body.', 400, undefined, req);
  }

  const vrm = normalizeVrm(body.vrm ?? '');
  if (!/^[A-Z0-9]{2,8}$/.test(vrm)) {
    return errorResponse('Provide a valid UK vehicle registration mark (vrm).', 400, undefined, req);
  }

  const cleanVin =
    typeof body.vin === 'string' && /^[A-HJ-NPR-Z0-9]{17}$/i.test(body.vin.trim())
      ? body.vin.trim().toUpperCase()
      : undefined;
  const cleanMake =
    typeof body.make === 'string' && body.make.trim() ? body.make.trim().toUpperCase() : undefined;
  const cleanYear =
    typeof body.yearOfManufacture === 'number' && Number.isFinite(body.yearOfManufacture)
      ? Math.round(body.yearOfManufacture)
      : undefined;

  // Authentication is ALWAYS required (even in sandbox mode)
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
    const withinLimit = await checkUserRateLimit(authedUserId, 'vehicle-salvage', RATE_LIMIT_PER_HOUR, {
      failClosed: true,
    });
    if (!withinLimit) {
      return errorResponse(
        'Hourly salvage lookup rate limit exceeded or rate limiter unavailable. Please retry later.',
        429,
        undefined,
        req,
      );
    }

    // Sandbox safeguard: never attach fictional sandbox lots to real UK plates,
    // and explicitly mark as `not_performed` (NEVER verified_clear!)
    if (isSandboxMode && !SANDBOX_TEST_VRMS.has(vrm)) {
      return jsonResponse(
        {
          success: true,
          vrm,
          cached: false,
          salvageFound: false,
          records: [],
          checkStatus: 'not_performed',
          checkedAt: new Date().toISOString(),
          sandboxMode: true,
        } satisfies SalvageCheckResponse,
        200,
        req,
      );
    }

    // Atomic fail-closed credit reservation BEFORE any paid supplier call
    if (!isSandboxMode) {
      const idempotencyKey =
        req.headers.get('x-idempotency-key')?.trim() ||
        body.requestId?.trim() ||
        null;
      const reservation = await reserveVehiclePaidCredit(auth.user, vrm, {
        requestId: idempotencyKey,
        operation: 'vehicle-salvage',
      });
      if (!reservation.allowed) {
        return jsonResponse(
          { success: false, error: reservation.reason, checkStatus: 'not_performed' },
          reservation.statusCode,
          req,
        );
      }
      reservationId = reservation.reservationId;
      sharedReservation = reservation.sharedReservation;
    }
  }

  // Helper to safely refund reserved credit on failure (only if this call owns the reservation)
  const safeReleaseReservation = async (reason: string): Promise<boolean> => {
    if (reservationId !== null && !sharedReservation) {
      return await releaseVehiclePaidCredit(reservationId, reason);
    }
    return false;
  };

  // Sandbox safeguard for internal trade calls too
  if (isSandboxMode && !SANDBOX_TEST_VRMS.has(vrm)) {
    return jsonResponse(
      {
        success: true,
        vrm,
        cached: false,
        salvageFound: false,
        records: [],
        checkStatus: 'not_performed',
        checkedAt: new Date().toISOString(),
        sandboxMode: true,
      } satisfies SalvageCheckResponse,
      200,
      req,
    );
  }

  // Check vehicle_salvage_cache with identity verification (prevents cherished plate transfer bleed)
  if (!isSandboxMode) {
    const cachedRow = await readSalvageCache(vrm);
    if (cachedRow && cacheIdentityMatches(cachedRow, { vin: cleanVin, make: cleanMake, year: cleanYear })) {
      const checkedAtMs = Date.parse(cachedRow.checked_at);
      const isFresh =
        cachedRow.salvage_found ||
        (Number.isFinite(checkedAtMs) && Date.now() - checkedAtMs < CLEAN_CACHE_TTL_MS);

      if (isFresh) {
        if (reservationId !== null) {
          const commitRes = await commitVehiclePaidCredit(reservationId, {
            vin: cleanVin ?? cachedRow.vin,
            make: cleanMake ?? cachedRow.make,
            year: cleanYear ?? cachedRow.year_of_manufacture,
          });
          if (!commitRes.ok) {
            await safeReleaseReservation('commit_failed');
            return errorResponse(
              'Unable to finalise report credit unlock. Please retry shortly.',
              503,
              undefined,
              req,
            );
          }
        }
        const records = Array.isArray(cachedRow.records) ? cachedRow.records : [];
        return jsonResponse(
          {
            success: true,
            vrm,
            cached: true,
            salvageFound: cachedRow.salvage_found,
            records,
            checkStatus: cachedRow.salvage_found ? 'verified_adverse' : 'verified_clear',
            provenanceMeta: {
              provider: 'One Auto API — SalvageGuide',
              endpoint: cleanVin ? 'salvagecheckfromvin/v2' : 'salvagecheck/v2',
              retrievedAt: cachedRow.checked_at,
              sourceRef: cleanVin ? `vin:${cleanVin}` : `vrm:${vrm}`,
              cached: true,
              schemaValid: true,
            },
            checkedAt: cachedRow.checked_at,
          } satisfies SalvageCheckResponse,
          200,
          req,
        );
      }
    }

    // Check daily operational spend circuit-breaker before firing live supplier call
    const spendGuard = await checkOperationalSpendCap(SALVAGE_EST_COST_PENCE);
    if (!spendGuard.allowed) {
      const refunded = await safeReleaseReservation('operational_spend_cap');
      return jsonResponse(
        {
          success: false,
          vrm,
          cached: false,
          salvageFound: false,
          records: [],
          checkStatus: 'unavailable',
          creditRefunded: refunded,
          error:
            spendGuard.reason ||
            'Paid salvage lookups are temporarily paused. No credit was deducted.',
        } satisfies SalvageCheckResponse,
        503,
        req,
      );
    }
  }

  const oneAutoApiKey = Deno.env.get('ONE_AUTO_API_KEY')?.trim().replace(/^["']|["']$/g, '');
  if (!oneAutoApiKey) {
    await safeReleaseReservation('missing_one_auto_api_key');
    return errorResponse(
      'Server misconfiguration: live salvage supplier credentials are not configured.',
      503,
      undefined,
      req,
    );
  }

  const endpointPath =
    !isSandboxMode && cleanVin
      ? `carguide/salvagecheckfromvin/v2?vehicle_identification_number=${encodeURIComponent(cleanVin)}`
      : `carguide/salvagecheck/v2?vehicle_registration_mark=${encodeURIComponent(vrm)}`;
  const endpoint = `${baseUrl}/${endpointPath}`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ONE_AUTO_TIMEOUT_MS);

  try {
    const apiRes = await fetch(endpoint, {
      method: 'GET',
      signal: controller.signal,
      headers: {
        'x-api-key': oneAutoApiKey,
        Accept: 'application/json',
      },
    });

    const rawPayload = await apiRes.json().catch(() => null);

    if (!apiRes.ok) {
      const payloadObj =
        rawPayload && typeof rawPayload === 'object' ? (rawPayload as Record<string, unknown>) : null;
      const detail = sanitizeClientError(
        (payloadObj?.result && typeof payloadObj.result === 'object'
          ? String((payloadObj.result as Record<string, unknown>).error ?? '')
          : '') ||
          String(payloadObj?.message ?? payloadObj?.error ?? ''),
        `One Auto API SalvageGuide returned HTTP ${apiRes.status}`,
      );

      await logApiUsage({
        userId: authedUserId,
        functionName: 'vehicle-salvage',
        provider: 'oneauto_salvageguide',
        vrm,
        statusCode: apiRes.status,
        latencyMs: Date.now() - startedAt,
      });

      const refunded = await safeReleaseReservation(`supplier_http_${apiRes.status}`);

      return jsonResponse(
        {
          success: false,
          vrm,
          cached: false,
          salvageFound: false,
          records: [],
          checkStatus: 'unavailable',
          creditRefunded: refunded,
          error: detail,
        } satisfies SalvageCheckResponse,
        apiRes.status === 429 ? 429 : 502,
        req,
      );
    }

    // Strict schema validation — malformed/incomplete HTTP 200 payload is NEVER marked clear!
    const validation = validateSalvageGuidePayload(rawPayload);
    if (!validation.valid) {
      await logApiUsage({
        userId: authedUserId,
        functionName: 'vehicle-salvage',
        provider: 'oneauto_salvageguide',
        vrm,
        statusCode: 502,
        latencyMs: Date.now() - startedAt,
      });

      const refunded = await safeReleaseReservation(`invalid_supplier_schema:${validation.status}`);

      return jsonResponse(
        {
          success: false,
          vrm,
          cached: false,
          salvageFound: false,
          records: [],
          checkStatus: validation.status,
          creditRefunded: refunded,
          error:
            validation.reason ||
            'SalvageGuide returned an incomplete or invalid response; check could not be verified.',
        } satisfies SalvageCheckResponse,
        502,
        req,
      );
    }

    const records = mapSalvageRecords(validation.rawRecords as RawOneAutoSalvageRecord[]);
    const salvageFound = validation.salvageFound;
    const checkedAt = new Date().toISOString();

    if (!isSandboxMode) {
      if (reservationId !== null) {
        const commitRes = await commitVehiclePaidCredit(reservationId, {
          vin: cleanVin,
          make: cleanMake,
          year: cleanYear,
        });
        if (!commitRes.ok) {
          await safeReleaseReservation('commit_failed_post_supplier');
          return errorResponse(
            'Unable to finalise report credit unlock. Please retry shortly.',
            503,
            undefined,
            req,
          );
        }
      }

      await upsertSalvageCache({
        vrm,
        vin: cleanVin ?? null,
        make: cleanMake ?? null,
        year_of_manufacture: cleanYear ?? null,
        salvage_found: salvageFound,
        records,
        raw_response: rawPayload,
        checked_at: checkedAt,
      });

      await logApiUsage({
        userId: authedUserId,
        functionName: 'vehicle-salvage',
        provider: 'oneauto_salvageguide',
        vrm,
        statusCode: 200,
        latencyMs: Date.now() - startedAt,
        estCostPence: SALVAGE_EST_COST_PENCE,
      });
    }

    const response: SalvageCheckResponse = {
      success: true,
      vrm,
      cached: false,
      salvageFound,
      records,
      checkStatus: validation.status,
      provenanceMeta: {
        provider: 'One Auto API — SalvageGuide',
        endpoint: !isSandboxMode && cleanVin ? 'salvagecheckfromvin/v2' : 'salvagecheck/v2',
        retrievedAt: checkedAt,
        sourceRef: cleanVin ? `vin:${cleanVin}` : `vrm:${vrm}`,
        cached: false,
        schemaValid: true,
      },
      checkedAt,
      ...(isSandboxMode ? { sandboxMode: true } : {}),
    };

    return jsonResponse(response, 200, req);
  } catch (err) {
    const isAbort = err instanceof DOMException && err.name === 'AbortError';
    const refunded = await safeReleaseReservation(isAbort ? 'supplier_timeout' : 'supplier_network_error');

    await logApiUsage({
      userId: authedUserId,
      functionName: 'vehicle-salvage',
      provider: 'oneauto_salvageguide',
      vrm,
      statusCode: isAbort ? 504 : 502,
      latencyMs: Date.now() - startedAt,
    });

    return jsonResponse(
      {
        success: false,
        vrm,
        cached: false,
        salvageFound: false,
        records: [],
        checkStatus: isAbort ? 'supplier_timeout' : 'unavailable',
        creditRefunded: refunded,
        error: isAbort
          ? 'One Auto API SalvageGuide request timed out. No report credit was deducted.'
          : 'Unexpected error contacting SalvageGuide supplier. No report credit was deducted.',
      } satisfies SalvageCheckResponse,
      isAbort ? 504 : 502,
      req,
    );
  } finally {
    clearTimeout(timer);
  }
});
