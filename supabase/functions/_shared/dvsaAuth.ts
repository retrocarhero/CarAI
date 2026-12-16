/**
 * DVSA MOT History API OAuth 2.0 Client Credentials token provider.
 * Caches the bearer token in memory (and Deno KV when enabled) for 55 minutes
 * to avoid redundant token requests across parallel batch scans.
 */

interface CachedToken {
  accessToken: string;
  expiresAtMs: number;
}

interface OAuthTokenResponse {
  access_token?: string;
  expires_in?: number;
  token_type?: string;
  error?: string;
  error_description?: string;
}

const MAX_CACHE_TTL_MS = 55 * 60 * 1000; // 55 minutes per SPEC.md
const SAFETY_BUFFER_MS = 60 * 1000;
const KV_CACHE_KEY = ['plateintel', 'dvsa', 'oauth_token'] as const;

let memoryCache: CachedToken | null = null;
let inflightRequest: Promise<string> | null = null;

async function readKvToken(): Promise<CachedToken | null> {
  if (typeof Deno.openKv !== 'function') return null;
  let kv: Deno.Kv | null = null;
  try {
    kv = await Deno.openKv();
    const entry = await kv.get<CachedToken>(KV_CACHE_KEY);
    if (entry.value && entry.value.expiresAtMs > Date.now() + SAFETY_BUFFER_MS) {
      return entry.value;
    }
    return null;
  } catch {
    return null;
  } finally {
    kv?.close();
  }
}

async function writeKvToken(token: CachedToken): Promise<void> {
  if (typeof Deno.openKv !== 'function') return;
  let kv: Deno.Kv | null = null;
  try {
    kv = await Deno.openKv();
    const expireIn = Math.max(60_000, token.expiresAtMs - Date.now());
    await kv.set(KV_CACHE_KEY, token, { expireIn });
  } catch {
    // Optional KV persistence — ignore cleanly if unavailable in the current isolate
  } finally {
    kv?.close();
  }
}

async function fetchFreshDvsaToken(): Promise<string> {
  const clientId = Deno.env.get('DVSA_CLIENT_ID');
  const clientSecret = Deno.env.get('DVSA_CLIENT_SECRET');
  const tokenUrl = Deno.env.get('DVSA_TOKEN_URL');
  const scope = Deno.env.get('DVSA_SCOPE');

  if (!clientId || !clientSecret || !tokenUrl || !scope) {
    throw new Error(
      'Missing DVSA OAuth environment variables (DVSA_CLIENT_ID, DVSA_CLIENT_SECRET, DVSA_TOKEN_URL, DVSA_SCOPE)',
    );
  }

  const body = new URLSearchParams({
    grant_type: 'client_credentials',
    client_id: clientId,
    client_secret: clientSecret,
    scope,
  });

  const response = await fetch(tokenUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: body.toString(),
  });

  const payload = (await response.json().catch(() => ({}))) as OAuthTokenResponse;

  if (!response.ok || !payload.access_token) {
    const detail = payload.error_description ?? payload.error ?? `HTTP ${response.status}`;
    throw new Error(`DVSA OAuth token request failed: ${detail}`);
  }

  // Respect the shorter of (server expires_in - 5min) and the 55-minute spec cap
  const serverTtlMs =
    typeof payload.expires_in === 'number' && payload.expires_in > 120
      ? (payload.expires_in - 120) * 1000
      : MAX_CACHE_TTL_MS;
  const effectiveTtlMs = Math.min(MAX_CACHE_TTL_MS, serverTtlMs);

  const cached: CachedToken = {
    accessToken: payload.access_token,
    expiresAtMs: Date.now() + effectiveTtlMs,
  };

  memoryCache = cached;
  await writeKvToken(cached);

  return cached.accessToken;
}

export async function getDvsaAccessToken(forceRefresh = false): Promise<string> {
  if (!forceRefresh && memoryCache && memoryCache.expiresAtMs > Date.now() + SAFETY_BUFFER_MS) {
    return memoryCache.accessToken;
  }

  if (!forceRefresh) {
    const kvCached = await readKvToken();
    if (kvCached) {
      memoryCache = kvCached;
      return kvCached.accessToken;
    }
  }

  if (inflightRequest) {
    return inflightRequest;
  }

  inflightRequest = fetchFreshDvsaToken().finally(() => {
    inflightRequest = null;
  });

  return inflightRequest;
}
