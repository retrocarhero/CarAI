import { errorResponse, handleCorsPreflight, jsonResponse } from '../_shared/cors.ts';
import type {
  SalvageCheckRequest,
  SalvageCheckResponse,
  SalvageRecord,
} from '../_shared/types.ts';

const DEFAULT_ONE_AUTO_API_BASE_URL = 'https://api.oneautoapi.com';
const SANDBOX_TEST_VRMS = new Set(['AB21ABC']);
const CLEAN_CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days for clean (no salvage) records
const ONE_AUTO_TIMEOUT_MS = 15_000;
const AUTH_TIMEOUT_MS = 5_000;

interface SupabaseAuthUser {
  id?: string;
  email?: string;
  app_metadata?: Record<string, unknown>;
}

interface SalvageCacheRow {
  vrm: string;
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
  // Secondary fallbacks in case of alternate response casing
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

/**
 * Verifies the caller's Supabase JWT server-side via `/auth/v1/user` and checks
 * server-controlled `app_metadata` for `buyer_pass` or `trade_pro` entitlement
 * (NEVER trusts user-editable `user_metadata` or client-supplied plan flags).
 */
async function verifySalvageEntitlement(req: Request): Promise<EntitlementResult> {
  const authHeader = req.headers.get('Authorization')?.trim();
  if (!authHeader || !authHeader.toLowerCase().startsWith('bearer ')) {
    return {
      ok: false,
      status: 401,
      message: 'Authentication required. Sign in to access salvage auction checks.',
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
      return {
        ok: false,
        status: 401,
        message: 'Unable to verify authenticated user.',
      };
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

    const hasPaidClaim =
      PAID_PLAN_VALUES.has(plan) ||
      PAID_PLAN_VALUES.has(tier) ||
      entitlements.includes('buyer_pass') ||
      entitlements.includes('trade_pro') ||
      appMeta.buyer_pass === true ||
      appMeta.trade_pro === true ||
      subStatus === 'active' ||
      subStatus === 'trialing' ||
      role === 'admin';

    if (hasPaidClaim) {
      return { ok: true, userId: user.id };
    }

    // Check `profiles.plan_tier` (buyer_pass / trade_pro) via service_role if profiles table exists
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

    // Optional server-side allowlist for owner/QA testing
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
        'Paid entitlement (buyer_pass or trade_pro) is required for UK salvage auction checks.',
    };
  } catch {
    return {
      ok: false,
      status: 401,
      message: 'Failed to verify authentication token.',
    };
  } finally {
    clearTimeout(timer);
  }
}

async function readSalvageCache(vrm: string): Promise<SalvageCacheRow | null> {
  const supabaseUrl = Deno.env.get('SUPABASE_URL')?.trim().replace(/\/+$/, '');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')?.trim();
  if (!supabaseUrl || !serviceKey) return null;

  const url = `${supabaseUrl}/rest/v1/vehicle_salvage_cache?vrm=eq.${encodeURIComponent(vrm)}&select=vrm,salvage_found,records,checked_at&limit=1`;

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
    const rows = (await res.json().catch(() => [])) as SalvageCacheRow[];
    return rows[0] ?? null;
  } catch {
    return null;
  }
}

async function upsertSalvageCache(payload: {
  vrm: string;
  salvage_found: boolean;
  records: SalvageRecord[];
  raw_response: unknown;
  checked_at: string;
}): Promise<void> {
  const supabaseUrl = Deno.env.get('SUPABASE_URL')?.trim().replace(/\/+$/, '');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')?.trim();
  if (!supabaseUrl || !serviceKey) return;

  const url = `${supabaseUrl}/rest/v1/vehicle_salvage_cache?on_conflict=vrm`;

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
    // Cache write error should not fail an already-fetched salvage lookup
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
  const baseUrl = rawBaseUrl.replace(/\/carguide\/salvagecheck(\/v\d+)?$/i, '');
  const isSandboxMode = baseUrl.toLowerCase().includes('sandbox.oneautoapi.com');

  // 1. Verify Supabase JWT + paid entitlement (buyer_pass / trade_pro) on Production.
  // Bypassed ONLY when ONE_AUTO_API_BASE_URL targets sandbox.oneautoapi.com for dev testing (e.g. AB21 ABC).
  if (!isSandboxMode) {
    const entitlement = await verifySalvageEntitlement(req);
    if (!entitlement.ok) {
      return jsonResponse(
        {
          success: false,
          error: entitlement.message,
        },
        entitlement.status,
      );
    }
  }

  // 2. Parse & normalize VRM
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

  // One Auto API Sandbox returns the exact same hardcoded CAT S dummy lot (York, 12,345 mi)
  // for EVERY registration. Never attach that fictional CAT S record to real vehicles.
  if (isSandboxMode && !SANDBOX_TEST_VRMS.has(vrm)) {
    const response: SalvageCheckResponse = {
      success: true,
      vrm,
      cached: false,
      salvageFound: false,
      records: [],
      checkedAt: new Date().toISOString(),
      sandboxMode: true,
    };
    return jsonResponse(response);
  }

  // 3. Check vehicle_salvage_cache first (skipped in sandbox mode so mock data never pollutes production cache)
  const cachedRow = isSandboxMode ? null : await readSalvageCache(vrm);
  if (cachedRow) {
    // Historical salvage auction lots never disappear -> return permanently cached records
    if (cachedRow.salvage_found) {
      const records = Array.isArray(cachedRow.records) ? cachedRow.records : [];
      const response: SalvageCheckResponse = {
        success: true,
        vrm,
        cached: true,
        salvageFound: true,
        records,
        checkedAt: cachedRow.checked_at,
      };
      return jsonResponse(response);
    }

    // Clean check (< 30 days old) -> return cached clean result immediately
    const checkedAtMs = Date.parse(cachedRow.checked_at);
    if (Number.isFinite(checkedAtMs) && Date.now() - checkedAtMs < CLEAN_CACHE_TTL_MS) {
      const response: SalvageCheckResponse = {
        success: true,
        vrm,
        cached: true,
        salvageFound: false,
        records: [],
        checkedAt: cachedRow.checked_at,
      };
      return jsonResponse(response);
    }
  }

  // 4. Cache miss -> call One Auto API SalvageGuide (/carguide/salvagecheck/v2)
  const oneAutoApiKey = Deno.env.get('ONE_AUTO_API_KEY')?.trim().replace(/^["']|["']$/g, '');
  if (!oneAutoApiKey) {
    return errorResponse('Server misconfiguration: ONE_AUTO_API_KEY is not set.', 500);
  }

  const endpoint = `${baseUrl}/carguide/salvagecheck/v2?vehicle_registration_mark=${encodeURIComponent(vrm)}`;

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

    const rawPayload = (await apiRes.json().catch(() => null)) as
      | RawOneAutoSalvageResponse
      | null;

    if (!apiRes.ok) {
      const detail =
        rawPayload?.result?.error ??
        rawPayload?.message ??
        rawPayload?.error ??
        `One Auto API SalvageGuide returned HTTP ${apiRes.status}`;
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

    // 5. Upsert result into vehicle_salvage_cache (production only)
    if (!isSandboxMode) {
      await upsertSalvageCache({
        vrm,
        salvage_found: salvageFound,
        records,
        raw_response: rawPayload,
        checked_at: checkedAt,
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
