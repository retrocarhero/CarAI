import type {
  ApiMode,
  ExtractPlatesRequest,
  ExtractPlatesResponse,
  SourceError,
  VehicleLookupBatchResponse,
  VehicleLookupResponse,
  VehicleOsintRequest,
  VehicleOsintResponse,
} from '../types/plateIntel';
import {
  extractPlatesMock,
  lookupVehicleMock,
  searchVehicleOsintMock,
} from './mockApiClient';
import { normaliseSupabaseUrl, supabase } from './supabaseClient';

const CLIENT_BLOCKED_OSINT_DOMAINS =
  /(carcheck\.co\.uk|checkcardetails\.co\.uk|totalcarcheck\.co\.uk|carvertical\.com|vcheck\.uk|mycarcheck\.com|rapidcarcheck\.co\.uk|cazana\.com|regit\.cars|knowyourcar\.co\.uk|fuzzyreg\.co\.uk|motorscan\.co\.uk|plates4less|number1plates|demonplates|regtransfers|amazon\.|screwfix\.|toolstation\.|rs-online\.|dm-tools\.|ukplanettools\.|weverducre\.|archiproducts\.|shutterstock\.|alamy\.|gettyimages\.)/i;

function isValidHttpUrl(raw?: string): raw is string {
  if (!raw) return false;
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function sanitiseOsintResponse(res: VehicleOsintResponse): VehicleOsintResponse {
  const adverts = (res.adverts ?? []).filter(
    (a) =>
      isValidHttpUrl(a.url) &&
      !CLIENT_BLOCKED_OSINT_DOMAINS.test(a.url) &&
      !CLIENT_BLOCKED_OSINT_DOMAINS.test(a.platform),
  );

  const sightings = (res.sightings ?? []).filter(
    (s) =>
      isValidHttpUrl(s.url) &&
      !CLIENT_BLOCKED_OSINT_DOMAINS.test(s.sourceDomain) &&
      !CLIENT_BLOCKED_OSINT_DOMAINS.test(s.url),
  );

  const mentions = (res.mentions ?? []).filter(
    (m) =>
      isValidHttpUrl(m.url) &&
      !CLIENT_BLOCKED_OSINT_DOMAINS.test(m.domain) &&
      !CLIENT_BLOCKED_OSINT_DOMAINS.test(m.url),
  );

  const photos = (res.photos ?? [])
    .filter(
      (p) =>
        isValidHttpUrl(p.sourceUrl) &&
        (isValidHttpUrl(p.imageUrl) || isValidHttpUrl(p.thumbnailUrl)) &&
        !CLIENT_BLOCKED_OSINT_DOMAINS.test(p.sourceDomain || p.domain) &&
        !CLIENT_BLOCKED_OSINT_DOMAINS.test(p.sourceUrl),
    )
    .map((p) => ({
      ...p,
      sourceDomain: p.sourceDomain || p.domain,
      domain: p.domain || p.sourceDomain,
      ocrStatus: p.ocrStatus ?? 'unverified',
      detectedPlates: Array.isArray(p.detectedPlates) ? p.detectedPlates : [],
      confidence: typeof p.confidence === 'number' ? p.confidence : 0,
    }));

  return {
    ...res,
    top_3_checks: Array.isArray(res.top_3_checks) ? res.top_3_checks : [],
    premium_full_guide: res.premium_full_guide ?? null,
    adverts,
    sightings,
    mentions,
    photos,
    rawCounts: {
      organicConsidered: res.rawCounts?.organicConsidered ?? mentions.length,
      organicRetained: adverts.length + sightings.length || mentions.length,
      advertsFound: adverts.length,
      sightingsFound: sightings.length,
      imagesFound: photos.length,
    },
  };
}

const MODE_STORAGE_KEY = 'plateintel.api_mode.v1';

export interface ApiConnectionInfo {
  isLiveConfigured: boolean;
  functionsBaseUrl: string | null;
  defaultMode: ApiMode;
  mockModeAllowed: boolean;
}

export interface ApiEnvLike {
  PROD?: boolean;
  VITE_API_BASE_URL?: string;
  VITE_SUPABASE_URL?: string;
  VITE_ALLOW_DEMO_MODE?: string;
}

/**
 * Production builds NEVER allow silent mock/synthetic vehicle data fallback.
 * Mock mode is strictly limited to non-production builds or builds where
 * `VITE_ALLOW_DEMO_MODE=true` is explicitly configured.
 */
export function isMockModeAllowed(env: ApiEnvLike = import.meta.env): boolean {
  if (env.PROD) {
    return env.VITE_ALLOW_DEMO_MODE === 'true';
  }
  return true;
}

/**
 * Resolves the Edge Function base URL from public Vite env vars.
 * NEVER falls back to `'mock'` when live configuration is missing — missing
 * production config must fail cleanly with a controlled error rather than
 * returning fabricated vehicle records.
 */
export function resolveApiConnectionInfo(env: ApiEnvLike = import.meta.env): ApiConnectionInfo {
  const mockModeAllowed = isMockModeAllowed(env);
  const customBase = env.VITE_API_BASE_URL?.trim().replace(/\/+$/, '');
  if (customBase) {
    return {
      isLiveConfigured: true,
      functionsBaseUrl: customBase,
      defaultMode: 'live',
      mockModeAllowed,
    };
  }

  const supabaseUrl = normaliseSupabaseUrl(env.VITE_SUPABASE_URL);
  if (supabaseUrl) {
    return {
      isLiveConfigured: true,
      functionsBaseUrl: `${supabaseUrl}/functions/v1`,
      defaultMode: 'live',
      mockModeAllowed,
    };
  }

  return {
    isLiveConfigured: false,
    functionsBaseUrl: null,
    defaultMode: 'live',
    mockModeAllowed,
  };
}

export function getApiConnectionInfo(): ApiConnectionInfo {
  return resolveApiConnectionInfo(import.meta.env);
}

export function loadSavedApiMode(env: ApiEnvLike = import.meta.env): ApiMode {
  const info = resolveApiConnectionInfo(env);
  if (!info.mockModeAllowed) return 'live';
  if (!info.isLiveConfigured) return 'live';

  if (typeof window === 'undefined') return 'live';
  const saved = window.localStorage.getItem(MODE_STORAGE_KEY);
  if (saved === 'live' || saved === 'mock') return saved;
  return 'live';
}

export function saveApiMode(mode: ApiMode, env: ApiEnvLike = import.meta.env): void {
  if (typeof window === 'undefined') return;
  if (mode === 'mock' && !isMockModeAllowed(env)) {
    window.localStorage.setItem(MODE_STORAGE_KEY, 'live');
    return;
  }
  window.localStorage.setItem(MODE_STORAGE_KEY, mode);
}

function assertEffectiveMode(requested?: ApiMode): ApiMode {
  const mode = requested ?? loadSavedApiMode();
  if (mode === 'mock' && !isMockModeAllowed()) {
    throw new PlateIntelApiError({
      source: 'dvla',
      message:
        'Demo/mock vehicle data is disabled in production. Use a live vehicle check or view /sample-report.',
      retryable: false,
    });
  }
  return mode;
}

export class PlateIntelApiError extends Error {
  readonly source: SourceError['source'];
  readonly statusCode?: number;
  readonly isRateLimited: boolean;
  readonly isTimeout: boolean;
  readonly retryable: boolean;

  constructor(params: {
    source: SourceError['source'];
    message: string;
    statusCode?: number;
    isTimeout?: boolean;
    retryable?: boolean;
  }) {
    super(params.message);
    this.name = 'PlateIntelApiError';
    this.source = params.source;
    this.statusCode = params.statusCode;
    this.isRateLimited = params.statusCode === 429;
    this.isTimeout = Boolean(params.isTimeout);
    this.retryable =
      params.retryable ??
      (params.isTimeout ||
        params.statusCode === 429 ||
        (typeof params.statusCode === 'number' && params.statusCode >= 500));
  }

  toSourceError(): SourceError {
    return {
      source: this.source,
      message: this.message,
      statusCode: this.statusCode,
      retryable: this.retryable,
    };
  }
}

interface InvokeOptions {
  timeoutMs: number;
  maxTransientRetries: number;
  source: SourceError['source'];
}

async function buildAuthHeaders(): Promise<Record<string, string>> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY?.trim();
  if (anonKey) {
    headers.apikey = anonKey;
  }

  // Prefer the signed-in user's live Supabase JWT when calling Edge Functions
  if (supabase) {
    const {
      data: { session },
    } = await supabase.auth.getSession();
    if (session?.access_token) {
      headers.Authorization = `Bearer ${session.access_token}`;
      return headers;
    }
  }

  // Fallback for legacy JWT anon keys only (sb_publishable_ keys use apikey only)
  if (anonKey?.startsWith('eyJ')) {
    headers.Authorization = `Bearer ${anonKey}`;
  }
  return headers;
}

function formatFriendlyHttpMessage(
  source: SourceError['source'],
  status: number,
  serverMessage?: string,
): string {
  const label: Record<SourceError['source'], string> = {
    ocr: 'Multi-plate OCR',
    dvla: 'DVLA/DVSA lookup',
    dvsa: 'DVSA MOT lookup',
    osint: 'Deep Web OSINT',
    salvage: 'SalvageGuide check',
    provenance: 'Provenance & Valuation check',
  };

  if (status === 429) {
    return `${label[source]} rate-limited (HTTP 429). Retry shortly — other vehicle data remains available.`;
  }
  if (status === 401 || status === 403) {
    return `${label[source]} unauthorised (HTTP ${status}). Verify VITE_SUPABASE_ANON_KEY and Edge Function secrets.`;
  }
  if (serverMessage) {
    return serverMessage;
  }
  return `${label[source]} failed with HTTP ${status}.`;
}

async function invokeEdgeFunction<TReq, TRes>(
  slug: 'extract-plates' | 'vehicle-lookup' | 'vehicle-osint' | 'vehicle-quick-checks',
  body: TReq,
  options: InvokeOptions,
): Promise<TRes> {
  const info = getApiConnectionInfo();
  if (!info.functionsBaseUrl) {
    throw new PlateIntelApiError({
      source: options.source,
      message:
        'Live Supabase Edge Functions are not configured. Set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY in .env.local.',
      retryable: false,
    });
  }

  const url = `${info.functionsBaseUrl}/${slug}`;
  let attempt = 0;

  while (true) {
    attempt += 1;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), options.timeoutMs);

    try {
      const headers = await buildAuthHeaders();
      const response = await fetch(url, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        signal: controller.signal,
      });

      const parsed = (await response.json().catch(() => null)) as
        | (TRes & { error?: string })
        | null;

      if (!response.ok) {
        const isTransient = response.status === 502 || response.status === 503 || response.status === 504;
        if (isTransient && attempt <= options.maxTransientRetries) {
          await new Promise((r) => setTimeout(r, 450 * attempt));
          continue;
        }

        throw new PlateIntelApiError({
          source: options.source,
          statusCode: response.status,
          message: formatFriendlyHttpMessage(
            options.source,
            response.status,
            parsed?.error,
          ),
          retryable: response.status === 429 || response.status >= 500,
        });
      }

      if (!parsed) {
        throw new PlateIntelApiError({
          source: options.source,
          statusCode: response.status,
          message: `Edge Function "${slug}" returned an empty or non-JSON response.`,
          retryable: true,
        });
      }

      return parsed;
    } catch (err) {
      if (err instanceof PlateIntelApiError) {
        throw err;
      }

      const isAbort = err instanceof DOMException && err.name === 'AbortError';
      if (!isAbort && attempt <= options.maxTransientRetries) {
        await new Promise((r) => setTimeout(r, 450 * attempt));
        continue;
      }

      throw new PlateIntelApiError({
        source: options.source,
        isTimeout: isAbort,
        message: isAbort
          ? `Edge Function "${slug}" timed out after ${Math.round(options.timeoutMs / 1000)}s.`
          : err instanceof Error
            ? `Network error contacting "${slug}": ${err.message}`
            : `Unable to reach Edge Function "${slug}".`,
        retryable: true,
      });
    } finally {
      clearTimeout(timer);
    }
  }
}

/**
 * Stage A: Multi-Plate AI Vision Extraction
 */
export async function extractPlates(
  payload: ExtractPlatesRequest,
  options?: { fileName?: string; mode?: ApiMode },
): Promise<ExtractPlatesResponse> {
  const mode = assertEffectiveMode(options?.mode);
  if (mode === 'mock') {
    return extractPlatesMock(payload, options?.fileName);
  }

  return invokeEdgeFunction<ExtractPlatesRequest, ExtractPlatesResponse>(
    'extract-plates',
    payload,
    {
      timeoutMs: 25_000,
      maxTransientRetries: 1,
      source: 'ocr',
    },
  );
}

/**
 * Stage B: Official DVLA VES + DVSA MOT Enrichment (single vehicle)
 */
export async function lookupVehicle(
  vrm: string,
  options?: { mode?: ApiMode },
): Promise<VehicleLookupResponse> {
  const mode = assertEffectiveMode(options?.mode);
  if (mode === 'mock') {
    return lookupVehicleMock(vrm);
  }

  return invokeEdgeFunction<{ vrm: string }, VehicleLookupResponse>(
    'vehicle-lookup',
    { vrm },
    {
      timeoutMs: 15_000,
      maxTransientRetries: 1,
      source: 'dvla',
    },
  );
}

/**
 * Stage B: Official DVLA VES + DVSA MOT Enrichment (batch parallel endpoint)
 */
export async function lookupVehicleBatch(
  vrms: string[],
  options?: { mode?: ApiMode },
): Promise<VehicleLookupBatchResponse> {
  const mode = assertEffectiveMode(options?.mode);
  if (mode === 'mock') {
    const results = await Promise.all(vrms.map((v) => lookupVehicleMock(v)));
    return {
      results,
      fetchedAt: new Date().toISOString(),
    };
  }

  return invokeEdgeFunction<{ vrms: string[] }, VehicleLookupBatchResponse>(
    'vehicle-lookup',
    { vrms },
    {
      timeoutMs: 25_000,
      maxTransientRetries: 1,
      source: 'dvla',
    },
  );
}

/**
 * Stage C: Deep Internet & Photo OSINT Search
 */
export async function searchVehicleOsint(
  request: VehicleOsintRequest,
  options?: { mode?: ApiMode },
): Promise<VehicleOsintResponse> {
  const mode = assertEffectiveMode(options?.mode);
  if (mode === 'mock') {
    return searchVehicleOsintMock(request);
  }

  const raw = await invokeEdgeFunction<VehicleOsintRequest, VehicleOsintResponse>(
    'vehicle-osint',
    request,
    {
      timeoutMs: 45_000,
      maxTransientRetries: 1,
      source: 'osint',
    },
  );
  return sanitiseOsintResponse(raw);
}

export interface QuickChecksResponse {
  vrm: string;
  normalisedVrm: string;
  top_3_checks: string[];
  processingMs: number;
  generatedAt: string;
}

/**
 * Fast (~2s) standalone call for "3 Main Things to Look For" immediately after DVLA/MOT.
 * Falls back cleanly to [] so it never blocks or errors the main report.
 */
export async function fetchQuickTop3Checks(
  request: Pick<VehicleOsintRequest, 'vrm' | 'vehicleContext'>,
  options?: { mode?: ApiMode },
): Promise<string[]> {
  const mode = assertEffectiveMode(options?.mode);
  if (mode === 'mock') {
    const mock = await searchVehicleOsintMock({ ...request, includeFullGuide: false });
    return mock.top_3_checks ?? [];
  }

  try {
    const res = await invokeEdgeFunction<
      Pick<VehicleOsintRequest, 'vrm' | 'vehicleContext'>,
      QuickChecksResponse
    >('vehicle-quick-checks', request, {
      timeoutMs: 14_000,
      maxTransientRetries: 0,
      source: 'osint',
    });
    return Array.isArray(res.top_3_checks) ? res.top_3_checks.slice(0, 3) : [];
  } catch {
    return [];
  }
}
