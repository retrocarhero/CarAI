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
  SalvageCheckRequest,
  SalvageCheckResponse,
  SalvageRecord,
} from '../_shared/types.ts';

const DEFAULT_ONE_AUTO_API_BASE_URL = 'https://api.oneautoapi.com';
const SANDBOX_TEST_VRMS = new Set(['AB21ABC']);
const CLEAN_CACHE_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours max for negative salvage checks (#10)
const ONE_AUTO_TIMEOUT_MS = 15_000;
const RATE_LIMIT_PER_HOUR = 60;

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

interface RawOneAutoSalvageResponse {
  success?: boolean;
  message?: string;
  error?: string;
  result?: {
    error?: string;
    salvage_auction_record_found?: boolean;
    salvage_auction_records?: RawOneAutoSalvageRecord[] | null;
    salvageAuctionRecords?: RawOneAutoSalvageRecord[] | null;
  } | null;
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
    return errorResponse('Method not allowed. Use POST.', 405);
  }

  const startedAt = Date.now();
  const rawBaseUrl = (
    Deno.env.get('ONE_AUTO_API_BASE_URL')?.trim().replace(/^["']|["']$/g, '') ||
    DEFAULT_ONE_AUTO_API_BASE_URL
  ).replace(/\/+$/, '');
  const baseUrl = rawBaseUrl.replace(/\/carguide\/salvagecheck(\/v\d+)?$/i, '');
  const isSandboxMode = baseUrl.toLowerCase().includes('sandbox.oneautoapi.com');

  let body: SalvageCheckRequest;
  try {
    body = (await req.json()) as SalvageCheckRequest;
  } catch {
    return errorResponse('Invalid JSON request body.', 400);
  }

  const vrm = normalizeVrm(body.vrm ?? '');
  if (!/^[A-Z0-9]{2,8}$/.test(vrm)) {
    return errorResponse('Provide a valid UK vehicle registration mark (vrm).', 400);
  }

  const cleanVin =
    typeof body.vin === 'string' && /^[A-HJ-NPR-Z0-9]{17}$/i.test(body.vin.trim())
      ? body.vin.trim().toUpperCase()
      : undefined;
  const cleanMake = typeof body.make === 'string' && body.make.trim() ? body.make.trim().toUpperCase() : undefined;
  const cleanYear =
    typeof body.yearOfManufacture === 'number' && Number.isFinite(body.yearOfManufacture)
      ? Math.round(body.yearOfManufacture)
      : undefined;

  // Sandbox safeguard: never attach fictional CAT S dummy lots to real UK plates
  if (isSandboxMode && !SANDBOX_TEST_VRMS.has(vrm)) {
    return jsonResponse({
      success: true,
      vrm,
      cached: false,
      salvageFound: false,
      records: [],
      checkedAt: new Date().toISOString(),
      sandboxMode: true,
    } satisfies SalvageCheckResponse);
  }

  // Unified authentication, rate limiting & paid credit verification (Production)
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

      const withinLimit = await checkUserRateLimit(authedUserId, 'vehicle-salvage', RATE_LIMIT_PER_HOUR);
      if (!withinLimit) {
        return errorResponse('Hourly salvage lookup rate limit exceeded. Please try again later.', 429);
      }

      const access = await checkVehiclePaidAccess(auth.user, vrm);
      if (!access.allowed) {
        return jsonResponse({ success: false, error: access.reason }, 403);
      }
      requiresCreditCommit = access.requiresCreditCommit;
    }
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
        if (requiresCreditCommit && authedUserId) {
          await commitVehicleCreditUnlock(authedUserId, vrm, {
            vin: cleanVin,
            make: cleanMake,
            year: cleanYear,
          });
        }
        return jsonResponse({
          success: true,
          vrm,
          cached: true,
          salvageFound: cachedRow.salvage_found,
          records: Array.isArray(cachedRow.records) ? cachedRow.records : [],
          checkedAt: cachedRow.checked_at,
        } satisfies SalvageCheckResponse);
      }
    }
  }

  const oneAutoApiKey = Deno.env.get('ONE_AUTO_API_KEY')?.trim().replace(/^["']|["']$/g, '');
  if (!oneAutoApiKey) {
    return errorResponse('Server misconfiguration: ONE_AUTO_API_KEY is not set.', 500);
  }

  // Prefer VIN endpoint when a 17-char VIN is known on production (eliminates plate transfer errors!)
  const endpoint =
    !isSandboxMode && cleanVin
      ? `${baseUrl}/carguide/salvagecheckfromvin/v2?vehicle_identification_number=${encodeURIComponent(cleanVin)}`
      : `${baseUrl}/carguide/salvagecheck/v2?vehicle_registration_mark=${encodeURIComponent(vrm)}`;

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

    const rawPayload = (await apiRes.json().catch(() => null)) as RawOneAutoSalvageResponse | null;

    if (!apiRes.ok) {
      const detail =
        rawPayload?.result?.error ??
        rawPayload?.message ??
        rawPayload?.error ??
        `One Auto API SalvageGuide returned HTTP ${apiRes.status}`;

      await logApiUsage({
        userId: authedUserId,
        functionName: 'vehicle-salvage',
        provider: 'oneauto_salvageguide',
        vrm,
        statusCode: apiRes.status,
        latencyMs: Date.now() - startedAt,
      });

      // Failed provider call: DO NOT deduct Buyer Pass credit!
      return jsonResponse(
        {
          success: false,
          vrm,
          cached: false,
          salvageFound: false,
          records: [],
          error: detail,
        },
        apiRes.status === 429 ? 429 : 502,
      );
    }

    const rawRecords =
      rawPayload?.result?.salvage_auction_records ??
      rawPayload?.result?.salvageAuctionRecords ??
      [];
    const records = Array.isArray(rawRecords) ? mapSalvageRecords(rawRecords) : [];
    const salvageFound =
      records.length > 0 || Boolean(rawPayload?.result?.salvage_auction_record_found);
    const checkedAt = new Date().toISOString();

    if (!isSandboxMode) {
      // Commit Buyer Pass credit / Trade Pro usage ONLY after live One Auto API succeeds
      if (requiresCreditCommit && authedUserId) {
        await commitVehicleCreditUnlock(authedUserId, vrm, {
          vin: cleanVin,
          make: cleanMake,
          year: cleanYear,
        });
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
        estCostPence: 50,
      });
    }

    const response: SalvageCheckResponse = {
      success: true,
      vrm,
      cached: false,
      salvageFound,
      records,
      checkedAt,
      ...(isSandboxMode ? { sandboxMode: true } : {}),
    };

    return jsonResponse(response);
  } catch (err) {
    const isAbort = err instanceof DOMException && err.name === 'AbortError';
    return jsonResponse(
      {
        success: false,
        vrm,
        cached: false,
        salvageFound: false,
        records: [],
        error: isAbort
          ? 'One Auto API SalvageGuide request timed out.'
          : err instanceof Error
            ? err.message
            : 'Unexpected error contacting One Auto API.',
      },
      502,
    );
  } finally {
    clearTimeout(timer);
  }
});
