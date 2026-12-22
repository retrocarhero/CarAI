const AUTH_TIMEOUT_MS = 5_000;
const DB_GUARD_TIMEOUT_MS = 5_000;

export interface AuthenticatedSupabaseUser {
  id: string;
  email?: string;
  app_metadata?: Record<string, unknown>;
}

export type AuthCheckResult =
  | { ok: true; user: AuthenticatedSupabaseUser }
  | { ok: false; status: 401; message: string };

export interface SpendCapCheckResult {
  allowed: boolean;
  paused?: boolean;
  capExceeded?: boolean;
  alertTriggered?: boolean;
  todaySpendPence?: number;
  dailyCapPence?: number;
  reason?: string;
}

function readDenoEnv(name: string): string | undefined {
  const denoGlobal = (globalThis as unknown as {
    Deno?: { env?: { get: (k: string) => string | undefined } };
  }).Deno;
  return denoGlobal?.env?.get(name);
}

export function getSupabaseServerConfig(): {
  supabaseUrl: string;
  serviceKey: string;
  anonKey: string;
} | null {
  const supabaseUrl = readDenoEnv('SUPABASE_URL')?.trim().replace(/\/+$/, '') ?? '';
  const serviceKey = readDenoEnv('SUPABASE_SERVICE_ROLE_KEY')?.trim() ?? '';
  const anonKey = readDenoEnv('SUPABASE_ANON_KEY')?.trim() ?? '';
  if (!supabaseUrl || (!serviceKey && !anonKey)) return null;
  return { supabaseUrl, serviceKey, anonKey };
}

/**
 * Strips potential credentials, tokens, or internal URLs from error strings
 * before returning messages to external callers.
 */
export function sanitizeClientError(raw: unknown, fallback: string): string {
  if (typeof raw !== 'string' || !raw.trim()) return fallback;
  const cleaned = raw
    .replace(/(sk_(?:live|test)_[A-Za-z0-9]+|rk_(?:live|test)_[A-Za-z0-9]+|whsec_[A-Za-z0-9]+|cai_pk_[A-Za-z0-9_]+|sbp_[A-Za-z0-9]+|sb_secret_[A-Za-z0-9_]+|eyJ[A-Za-z0-9._-]+)/g, '[REDACTED]')
    .replace(/key=[^&\s]+/gi, 'key=[REDACTED]')
    .trim();
  return cleaned.slice(0, 240) || fallback;
}

/**
 * Verifies the caller's Supabase JWT server-side via `/auth/v1/user`.
 * Rejects unauthenticated requests and requests passing only the public anon key.
 */
export async function requireAuthenticatedUser(req: Request): Promise<AuthCheckResult> {
  const authHeader = req.headers.get('Authorization')?.trim();
  if (!authHeader || !authHeader.toLowerCase().startsWith('bearer ')) {
    return {
      ok: false,
      status: 401,
      message: 'Authentication required. Sign in to Car AI to run vehicle checks.',
    };
  }

  const cfg = getSupabaseServerConfig();
  if (!cfg) {
    return {
      ok: false,
      status: 401,
      message: 'Server authentication configuration is unavailable.',
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), AUTH_TIMEOUT_MS);

  try {
    const res = await fetch(`${cfg.supabaseUrl}/auth/v1/user`, {
      method: 'GET',
      signal: controller.signal,
      headers: {
        Authorization: authHeader,
        apikey: cfg.serviceKey || cfg.anonKey,
      },
    });

    if (!res.ok) {
      return {
        ok: false,
        status: 401,
        message: 'Invalid or expired session token. Please sign in again.',
      };
    }

    const raw = (await res.json().catch(() => null)) as Partial<AuthenticatedSupabaseUser> | null;
    if (!raw?.id) {
      return {
        ok: false,
        status: 401,
        message: 'Unable to verify authenticated user.',
      };
    }

    return {
      ok: true,
      user: {
        id: raw.id,
        email: raw.email,
        app_metadata: raw.app_metadata ?? {},
      },
    };
  } catch {
    return {
      ok: false,
      status: 401,
      message: 'Authentication verification timed out. Please retry.',
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Enforces a per-user hourly sliding-window rate limit via Postgres RPC `check_user_rate_limit`.
 * Fails CLOSED by default (`failClosed = true`) so database/RPC outages never allow
 * unbounded supplier API spend or abuse.
 */
export async function checkUserRateLimit(
  userId: string,
  functionName: string,
  limitPerHour: number,
  options?: { failClosed?: boolean },
): Promise<boolean> {
  const failClosed = options?.failClosed !== false;
  const cfg = getSupabaseServerConfig();
  if (!cfg?.serviceKey) return !failClosed;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), DB_GUARD_TIMEOUT_MS);

  try {
    const res = await fetch(`${cfg.supabaseUrl}/rest/v1/rpc/check_user_rate_limit`, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        apikey: cfg.serviceKey,
        Authorization: `Bearer ${cfg.serviceKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        p_user_id: userId,
        p_function_name: functionName,
        p_limit_per_hour: limitPerHour,
      }),
    });
    if (!res.ok) return !failClosed;
    const allowed = (await res.json().catch(() => null)) as boolean | null;
    if (typeof allowed !== 'boolean') return !failClosed;
    return allowed;
  } catch {
    return !failClosed;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Privacy-preserving SHA-256 hash of the caller's IP address for public free-lookup
 * rate limiting without storing raw IP addresses.
 */
export async function hashClientIp(req: Request): Promise<string> {
  const raw =
    req.headers.get('cf-connecting-ip')?.trim() ||
    req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    req.headers.get('x-real-ip')?.trim() ||
    'unknown';
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(`carai-ip-v1:${raw}`),
  );
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
    .slice(0, 32);
}

/**
 * Enforces an hourly sliding-window rate limit for unauthenticated public lookups
 * via Postgres RPC `check_public_rate_limit`. Fails CLOSED by default to block bot floods.
 */
export async function checkPublicRateLimit(
  ipHash: string,
  functionName: string,
  limitPerHour: number,
  options?: { failClosed?: boolean },
): Promise<boolean> {
  const failClosed = options?.failClosed !== false;
  const cfg = getSupabaseServerConfig();
  if (!cfg?.serviceKey) return !failClosed;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), DB_GUARD_TIMEOUT_MS);

  try {
    const res = await fetch(`${cfg.supabaseUrl}/rest/v1/rpc/check_public_rate_limit`, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        apikey: cfg.serviceKey,
        Authorization: `Bearer ${cfg.serviceKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        p_ip_hash: ipHash,
        p_function_name: functionName,
        p_limit_per_hour: limitPerHour,
      }),
    });
    if (!res.ok) return !failClosed;
    const allowed = (await res.json().catch(() => null)) as boolean | null;
    if (typeof allowed !== 'boolean') return !failClosed;
    return allowed;
  } catch {
    return !failClosed;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Checks the global daily operational supplier spend ceiling (`operational_spend_controls`)
 * before firing chargeable supplier API calls. Fails CLOSED if the DB guard is unreachable.
 */
export async function checkOperationalSpendCap(
  additionalPence: number,
): Promise<SpendCapCheckResult> {
  const cfg = getSupabaseServerConfig();
  if (!cfg?.serviceKey) {
    return {
      allowed: false,
      reason: 'Operational spend protection is unavailable; paid supplier request blocked.',
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), DB_GUARD_TIMEOUT_MS);

  try {
    const res = await fetch(`${cfg.supabaseUrl}/rest/v1/rpc/check_operational_spend_cap`, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        apikey: cfg.serviceKey,
        Authorization: `Bearer ${cfg.serviceKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        p_additional_pence: Math.max(0, additionalPence),
      }),
    });

    if (!res.ok) {
      return {
        allowed: false,
        reason: 'Unable to verify operational supplier spend limit right now. Please retry shortly.',
      };
    }

    const parsed = (await res.json().catch(() => null)) as SpendCapCheckResult | null;
    if (!parsed || typeof parsed.allowed !== 'boolean') {
      return {
        allowed: false,
        reason: 'Invalid spend protection response; paid supplier request blocked.',
      };
    }

    if (parsed.alertTriggered) {
      console.warn(
        `[spend-guard] Daily supplier spend alert: ${parsed.todaySpendPence ?? 0}p / ${parsed.dailyCapPence ?? 0}p`,
      );
    }

    return parsed;
  } catch {
    return {
      allowed: false,
      reason: 'Operational spend protection timed out; paid supplier request blocked.',
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Non-blocking operational telemetry & provider spend log into `public.api_usage_logs`.
 */
export async function logApiUsage(entry: {
  userId?: string | null;
  clientIpHash?: string | null;
  functionName: string;
  provider: string;
  vrm?: string | null;
  statusCode: number;
  latencyMs: number;
  estCostPence?: number;
}): Promise<void> {
  const cfg = getSupabaseServerConfig();
  if (!cfg?.serviceKey) return;

  try {
    const payload: Record<string, unknown> = {
      user_id: entry.userId ?? null,
      function_name: entry.functionName,
      provider: entry.provider,
      vrm: entry.vrm ?? null,
      status_code: entry.statusCode,
      latency_ms: Math.max(0, Math.round(entry.latencyMs)),
      est_cost_pence: entry.estCostPence ?? 0,
    };
    if (entry.clientIpHash) {
      payload.client_ip_hash = entry.clientIpHash;
    }

    await fetch(`${cfg.supabaseUrl}/rest/v1/api_usage_logs`, {
      method: 'POST',
      headers: {
        apikey: cfg.serviceKey,
        Authorization: `Bearer ${cfg.serviceKey}`,
        'Content-Type': 'application/json',
        Prefer: 'return=minimal',
      },
      body: JSON.stringify(payload),
    });
  } catch {
    // Non-blocking telemetry
  }
}
