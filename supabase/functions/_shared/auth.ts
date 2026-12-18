const AUTH_TIMEOUT_MS = 5_000;

export interface AuthenticatedSupabaseUser {
  id: string;
  email?: string;
  app_metadata?: Record<string, unknown>;
}

export type AuthCheckResult =
  | { ok: true; user: AuthenticatedSupabaseUser }
  | { ok: false; status: 401; message: string };

export function getSupabaseServerConfig(): {
  supabaseUrl: string;
  serviceKey: string;
  anonKey: string;
} | null {
  const supabaseUrl = Deno.env.get('SUPABASE_URL')?.trim().replace(/\/+$/, '') ?? '';
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')?.trim() ?? '';
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY')?.trim() ?? '';
  if (!supabaseUrl || (!serviceKey && !anonKey)) return null;
  return { supabaseUrl, serviceKey, anonKey };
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
 * Fails open only if the `api_usage_logs` migration has not been applied yet.
 */
export async function checkUserRateLimit(
  userId: string,
  functionName: string,
  limitPerHour: number,
): Promise<boolean> {
  const cfg = getSupabaseServerConfig();
  if (!cfg?.serviceKey) return true;

  try {
    const res = await fetch(`${cfg.supabaseUrl}/rest/v1/rpc/check_user_rate_limit`, {
      method: 'POST',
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
    if (!res.ok) return true;
    const allowed = (await res.json().catch(() => true)) as boolean;
    return allowed !== false;
  } catch {
    return true;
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
 * Enforces an hourly sliding-window rate limit for unauthenticated public single-plate
 * free DVLA/DVSA lookups via Postgres RPC `check_public_rate_limit`.
 */
export async function checkPublicRateLimit(
  ipHash: string,
  functionName: string,
  limitPerHour: number,
): Promise<boolean> {
  const cfg = getSupabaseServerConfig();
  if (!cfg?.serviceKey) return true;

  try {
    const res = await fetch(`${cfg.supabaseUrl}/rest/v1/rpc/check_public_rate_limit`, {
      method: 'POST',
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
    if (!res.ok) return true;
    const allowed = (await res.json().catch(() => true)) as boolean;
    return allowed !== false;
  } catch {
    return true;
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

