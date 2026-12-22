import {
  getSupabaseServerConfig,
  type AuthenticatedSupabaseUser,
} from './auth.ts';

export type ServerPlanTier = 'free' | 'buyer_pass' | 'trade_pro';

export const TRADE_PRO_MONTHLY_PAID_CAP = 40;
const ENTITLEMENT_TIMEOUT_MS = 6_000;

export interface ResolvedUserEntitlement {
  userId: string;
  planTier: ServerPlanTier;
  effectivePaid: boolean;
  isAdminOrAllowlisted: boolean;
  buyerPassCredits: number;
  tradeProUsed: number;
  tradeProLimit: number;
  planExpiresAt: string | null;
  isExpired: boolean;
  unlockedVrms: string[];
  /** False when the authoritative profile/unlock read failed; paid actions must fail closed. */
  authoritative: boolean;
}

export interface VehicleAccessCheck {
  allowed: boolean;
  alreadyUnlocked: boolean;
  requiresCreditCommit: boolean;
  entitlement: ResolvedUserEntitlement;
  statusCode?: number;
  reason?: string;
}

export interface CreditReservationResult {
  allowed: boolean;
  alreadyUnlocked: boolean;
  sharedReservation: boolean;
  duplicate?: boolean;
  reservationId: number | null;
  remainingCredits?: number;
  statusCode: number;
  reason?: string;
}

interface ProfileRow {
  plan_tier?: string;
  buyer_pass_credits?: number;
  trade_pro_monthly_used?: number;
  trade_pro_period_start?: string;
  plan_expires_at?: string | null;
}

function readDenoEnv(name: string): string | undefined {
  const denoGlobal = (globalThis as unknown as {
    Deno?: { env?: { get: (k: string) => string | undefined } };
  }).Deno;
  return denoGlobal?.env?.get(name);
}

function isEmailAllowlisted(email?: string): boolean {
  const allowlistRaw = readDenoEnv('PREMIUM_ALLOWLIST_EMAILS')?.trim();
  if (!allowlistRaw || !email) return false;
  const allowed = new Set(
    allowlistRaw
      .split(',')
      .map((e: string) => e.trim().toLowerCase())
      .filter(Boolean),
  );
  return allowed.has(email.toLowerCase());
}

function isUserAdminOrAllowlisted(user: AuthenticatedSupabaseUser): boolean {
  const appMeta = user.app_metadata ?? {};
  const role = typeof appMeta.role === 'string' ? appMeta.role.toLowerCase() : '';
  return role === 'admin' || isEmailAllowlisted(user.email);
}

/**
 * Single authoritative server-side entitlement resolver used across ALL Edge Functions
 * and exposed to the frontend via `account-entitlement`.
 * Fails closed (`authoritative: false`, `effectivePaid: false`) whenever database verification
 * cannot be completed, preventing unverified access during outages.
 */
export async function resolveUserEntitlement(
  user: AuthenticatedSupabaseUser,
): Promise<ResolvedUserEntitlement> {
  const isAdminOrAllowlisted = isUserAdminOrAllowlisted(user);
  const cfg = getSupabaseServerConfig();

  let profile: ProfileRow | null = null;
  let unlockedVrms: string[] = [];
  let authoritative = false;

  if (cfg?.serviceKey) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), ENTITLEMENT_TIMEOUT_MS);

    try {
      const headers = {
        apikey: cfg.serviceKey,
        Authorization: `Bearer ${cfg.serviceKey}`,
        Accept: 'application/json',
      };

      const [profileRes, unlockedRes] = await Promise.all([
        fetch(
          `${cfg.supabaseUrl}/rest/v1/profiles?id=eq.${encodeURIComponent(user.id)}&select=plan_tier,buyer_pass_credits,trade_pro_monthly_used,trade_pro_period_start,plan_expires_at&limit=1`,
          { method: 'GET', headers, signal: controller.signal },
        ),
        fetch(
          `${cfg.supabaseUrl}/rest/v1/user_unlocked_vehicles?user_id=eq.${encodeURIComponent(user.id)}&select=vrm&order=unlocked_at.desc&limit=200`,
          { method: 'GET', headers, signal: controller.signal },
        ),
      ]);

      if (profileRes.ok && unlockedRes.ok) {
        const profileRows = (await profileRes.json().catch(() => null)) as ProfileRow[] | null;
        const unlockRows = (await unlockedRes.json().catch(() => null)) as Array<{ vrm?: string }> | null;
        if (Array.isArray(profileRows) && Array.isArray(unlockRows)) {
          profile = profileRows[0] ?? null;
          unlockedVrms = unlockRows
            .map((r) => (typeof r.vrm === 'string' ? r.vrm.toUpperCase() : ''))
            .filter(Boolean);
          authoritative = true;
        }
      }
    } catch {
      authoritative = false;
    } finally {
      clearTimeout(timer);
    }
  }

  // Fail closed when database verification failed (never grant paid access on DB failure)
  if (!authoritative && !isAdminOrAllowlisted) {
    return {
      userId: user.id,
      planTier: 'free',
      effectivePaid: false,
      isAdminOrAllowlisted: false,
      buyerPassCredits: 0,
      tradeProUsed: 0,
      tradeProLimit: TRADE_PRO_MONTHLY_PAID_CAP,
      planExpiresAt: null,
      isExpired: false,
      unlockedVrms: [],
      authoritative: false,
    };
  }

  const planExpiresAt = profile?.plan_expires_at ?? null;
  const expiresMs = planExpiresAt ? Date.parse(planExpiresAt) : NaN;
  const isExpired = Number.isFinite(expiresMs) && expiresMs < Date.now();

  let planTier: ServerPlanTier = 'free';
  if (isAdminOrAllowlisted) {
    planTier = 'trade_pro';
  } else if (!isExpired) {
    const rawTier = (profile?.plan_tier ?? '').toLowerCase();
    if (rawTier === 'trade_pro') {
      planTier = 'trade_pro';
    } else if (rawTier === 'buyer_pass') {
      planTier = 'buyer_pass';
    }
  }

  const buyerPassCredits =
    typeof profile?.buyer_pass_credits === 'number' ? Math.max(0, profile.buyer_pass_credits) : 0;

  if (!isAdminOrAllowlisted && planTier === 'free' && buyerPassCredits > 0) {
    planTier = 'buyer_pass';
  }

  const monthStartIso = new Date(
    Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), 1),
  ).toISOString();
  const periodStart = profile?.trade_pro_period_start ?? monthStartIso;
  const tradeProUsed =
    periodStart < monthStartIso
      ? 0
      : typeof profile?.trade_pro_monthly_used === 'number'
        ? Math.max(0, profile.trade_pro_monthly_used)
        : 0;

  const effectivePaid =
    isAdminOrAllowlisted ||
    planTier === 'trade_pro' ||
    (planTier === 'buyer_pass' && (buyerPassCredits > 0 || unlockedVrms.length > 0));

  return {
    userId: user.id,
    planTier,
    effectivePaid,
    isAdminOrAllowlisted,
    buyerPassCredits,
    tradeProUsed,
    tradeProLimit: TRADE_PRO_MONTHLY_PAID_CAP,
    planExpiresAt,
    isExpired,
    unlockedVrms,
    authoritative: authoritative || isAdminOrAllowlisted,
  };
}

/**
 * Checks whether the user is permitted to access paid intelligence for a specific `vrm`.
 * Fails closed (503) if authoritative entitlement verification could not complete.
 * NOTE: For chargeable supplier operations, ALWAYS use `reserveVehiclePaidCredit` BEFORE
 * calling the supplier so concurrent requests cannot race a single credit!
 */
export async function checkVehiclePaidAccess(
  user: AuthenticatedSupabaseUser,
  normalisedVrm: string,
): Promise<VehicleAccessCheck> {
  const entitlement = await resolveUserEntitlement(user);
  const vrm = normalisedVrm.trim().toUpperCase();

  if (!entitlement.authoritative) {
    return {
      allowed: false,
      alreadyUnlocked: false,
      requiresCreditCommit: false,
      entitlement,
      statusCode: 503,
      reason:
        'Entitlement verification service is temporarily unavailable. Please retry in a moment.',
    };
  }

  const alreadyUnlocked = entitlement.unlockedVrms.includes(vrm);

  if (entitlement.isAdminOrAllowlisted) {
    return {
      allowed: true,
      alreadyUnlocked: true,
      requiresCreditCommit: false,
      entitlement,
    };
  }

  if (alreadyUnlocked) {
    return {
      allowed: true,
      alreadyUnlocked: true,
      requiresCreditCommit: false,
      entitlement,
    };
  }

  if (entitlement.isExpired) {
    return {
      allowed: false,
      alreadyUnlocked: false,
      requiresCreditCommit: false,
      entitlement,
      statusCode: 403,
      reason: 'Your Car AI plan has expired. Please renew or purchase report credits to continue.',
    };
  }

  if (entitlement.planTier === 'trade_pro') {
    if (entitlement.tradeProUsed >= entitlement.tradeProLimit) {
      return {
        allowed: false,
        alreadyUnlocked: false,
        requiresCreditCommit: false,
        entitlement,
        statusCode: 403,
        reason: `Trade Pro monthly fair-use cap (${entitlement.tradeProLimit} full official checks) reached. Top up or contact support.`,
      };
    }
    return {
      allowed: true,
      alreadyUnlocked: false,
      requiresCreditCommit: true,
      entitlement,
    };
  }

  if (entitlement.planTier === 'buyer_pass' || entitlement.buyerPassCredits > 0) {
    if (entitlement.buyerPassCredits <= 0) {
      return {
        allowed: false,
        alreadyUnlocked: false,
        requiresCreditCommit: false,
        entitlement,
        statusCode: 403,
        reason:
          'No report credits remaining. Purchase a vehicle check bundle to unlock full reports.',
      };
    }
    return {
      allowed: true,
      alreadyUnlocked: false,
      requiresCreditCommit: true,
      entitlement,
    };
  }

  return {
    allowed: false,
    alreadyUnlocked: false,
    requiresCreditCommit: false,
    entitlement,
    statusCode: 403,
    reason:
      'Purchase a Car AI report (from £14.99/car in a 3-car bundle, or £19.99 single check) to unlock official UK provenance, salvage history, valuation & full inspection guide.',
  };
}

/**
 * Phase 1 (Atomic, Fail-Closed): Reserves 1 report credit (or shares an active reservation
 * for the same VRM, or passes free if already unlocked) BEFORE invoking any paid supplier API.
 * Prevents concurrent race conditions from consuming 1 credit across multiple vehicles.
 */
export async function reserveVehiclePaidCredit(
  user: AuthenticatedSupabaseUser,
  normalisedVrm: string,
  options: { requestId?: string | null; operation: string },
): Promise<CreditReservationResult> {
  const vrm = normalisedVrm.trim().toUpperCase().replace(/\s+/g, '');
  if (!/^[A-Z0-9]{2,8}$/.test(vrm)) {
    return {
      allowed: false,
      alreadyUnlocked: false,
      sharedReservation: false,
      reservationId: null,
      statusCode: 400,
      reason: 'Provide a valid UK vehicle registration mark.',
    };
  }

  if (isUserAdminOrAllowlisted(user)) {
    return {
      allowed: true,
      alreadyUnlocked: true,
      sharedReservation: false,
      reservationId: null,
      statusCode: 200,
    };
  }

  const cfg = getSupabaseServerConfig();
  if (!cfg?.serviceKey) {
    return {
      allowed: false,
      alreadyUnlocked: false,
      sharedReservation: false,
      reservationId: null,
      statusCode: 503,
      reason: 'Entitlement verification service is unavailable. No credit was deducted.',
    };
  }

  const requestId =
    options.requestId?.trim() ||
    `${options.operation}:${user.id}:${vrm}:${crypto.randomUUID()}`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ENTITLEMENT_TIMEOUT_MS);

  try {
    const res = await fetch(`${cfg.supabaseUrl}/rest/v1/rpc/reserve_consumer_vehicle_credit`, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        apikey: cfg.serviceKey,
        Authorization: `Bearer ${cfg.serviceKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        p_user_id: user.id,
        p_vrm: vrm,
        p_request_id: requestId,
        p_operation: options.operation,
        p_trade_pro_monthly_cap: TRADE_PRO_MONTHLY_PAID_CAP,
      }),
    });

    if (!res.ok) {
      return {
        allowed: false,
        alreadyUnlocked: false,
        sharedReservation: false,
        reservationId: null,
        statusCode: 503,
        reason: 'Unable to reserve report credit right now. Please retry shortly.',
      };
    }

    const data = (await res.json().catch(() => null)) as {
      allowed?: boolean;
      alreadyUnlocked?: boolean;
      sharedReservation?: boolean;
      duplicate?: boolean;
      reservationId?: number | null;
      remainingCredits?: number;
      reason?: string;
    } | null;

    if (!data || typeof data.allowed !== 'boolean') {
      return {
        allowed: false,
        alreadyUnlocked: false,
        sharedReservation: false,
        reservationId: null,
        statusCode: 503,
        reason: 'Invalid entitlement reservation response. Request blocked for your protection.',
      };
    }

    if (!data.allowed) {
      return {
        allowed: false,
        alreadyUnlocked: false,
        sharedReservation: false,
        reservationId: null,
        statusCode: 403,
        reason:
          data.reason ||
          'Purchase a Car AI report bundle to unlock official UK provenance, salvage & valuation checks.',
      };
    }

    return {
      allowed: true,
      alreadyUnlocked: Boolean(data.alreadyUnlocked),
      sharedReservation: Boolean(data.sharedReservation),
      duplicate: Boolean(data.duplicate),
      reservationId: typeof data.reservationId === 'number' ? data.reservationId : null,
      remainingCredits: data.remainingCredits,
      statusCode: 200,
    };
  } catch {
    return {
      allowed: false,
      alreadyUnlocked: false,
      sharedReservation: false,
      reservationId: null,
      statusCode: 503,
      reason: 'Entitlement reservation timed out. No credit was deducted — please retry.',
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Phase 2A (Fail-Closed): Finalises a reserved credit and permanently records the
 * `(user_id, vrm)` unlock after the paid supplier request succeeds.
 */
export async function commitVehiclePaidCredit(
  reservationId: number | null,
  meta?: { vin?: string | null; make?: string | null; year?: number | null },
): Promise<{ ok: boolean; reason?: string }> {
  if (reservationId === null) {
    return { ok: true };
  }

  const cfg = getSupabaseServerConfig();
  if (!cfg?.serviceKey) {
    return { ok: false, reason: 'Entitlement service unavailable while committing credit.' };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ENTITLEMENT_TIMEOUT_MS);

  try {
    const res = await fetch(`${cfg.supabaseUrl}/rest/v1/rpc/commit_consumer_credit_reservation`, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        apikey: cfg.serviceKey,
        Authorization: `Bearer ${cfg.serviceKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        p_reservation_id: reservationId,
        p_vin: meta?.vin ?? null,
        p_make: meta?.make ?? null,
        p_year: meta?.year ?? null,
      }),
    });

    if (!res.ok) {
      return { ok: false, reason: `Failed to commit credit reservation (HTTP ${res.status}).` };
    }

    const data = (await res.json().catch(() => null)) as { ok?: boolean; reason?: string } | null;
    if (!data || data.ok !== true) {
      return { ok: false, reason: data?.reason || 'Credit reservation commit rejected.' };
    }
    return { ok: true };
  } catch {
    return { ok: false, reason: 'Credit reservation commit timed out.' };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Phase 2B: Atomically releases and refunds a reserved credit when an upstream supplier fails
 * so customers are never charged for failed report generation.
 */
export async function releaseVehiclePaidCredit(
  reservationId: number | null,
  reason: string,
): Promise<boolean> {
  if (reservationId === null) return true;
  const cfg = getSupabaseServerConfig();
  if (!cfg?.serviceKey) return false;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ENTITLEMENT_TIMEOUT_MS);

  try {
    const res = await fetch(`${cfg.supabaseUrl}/rest/v1/rpc/release_consumer_credit_reservation`, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        apikey: cfg.serviceKey,
        Authorization: `Bearer ${cfg.serviceKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        p_reservation_id: reservationId,
        p_reason: reason.slice(0, 200),
      }),
    });
    return res.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Legacy single-step credit unlock helper — now strictly FAIL-CLOSED on any config,
 * HTTP, parsing, or network error (Audit P0 fix).
 */
export async function commitVehicleCreditUnlock(
  userId: string,
  normalisedVrm: string,
  meta?: { vin?: string | null; make?: string | null; year?: number | null },
): Promise<{ allowed: boolean; remainingCredits?: number; reason?: string }> {
  const cfg = getSupabaseServerConfig();
  if (!cfg?.serviceKey) {
    return {
      allowed: false,
      reason: 'Entitlement verification service is not configured. Request denied.',
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ENTITLEMENT_TIMEOUT_MS);

  try {
    const res = await fetch(`${cfg.supabaseUrl}/rest/v1/rpc/consume_paid_vehicle_unlock`, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        apikey: cfg.serviceKey,
        Authorization: `Bearer ${cfg.serviceKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        p_user_id: userId,
        p_vrm: normalisedVrm.trim().toUpperCase(),
        p_vin: meta?.vin ?? null,
        p_make: meta?.make ?? null,
        p_year: meta?.year ?? null,
        p_trade_pro_monthly_cap: TRADE_PRO_MONTHLY_PAID_CAP,
      }),
    });

    if (!res.ok) {
      return {
        allowed: false,
        reason: `Entitlement verification failed (HTTP ${res.status}). No access granted.`,
      };
    }

    const data = (await res.json().catch(() => null)) as {
      allowed?: boolean;
      remainingCredits?: number;
      reason?: string;
    } | null;

    if (!data || typeof data.allowed !== 'boolean') {
      return {
        allowed: false,
        reason: 'Entitlement service returned an invalid response. Request denied.',
      };
    }

    return {
      allowed: data.allowed === true,
      remainingCredits: data.remainingCredits,
      reason: data.reason,
    };
  } catch {
    return {
      allowed: false,
      reason: 'Entitlement verification service timed out or failed. Request denied.',
    };
  } finally {
    clearTimeout(timer);
  }
}
