import {
  getSupabaseServerConfig,
  type AuthenticatedSupabaseUser,
} from './auth.ts';

export type ServerPlanTier = 'free' | 'buyer_pass' | 'trade_pro';

export const TRADE_PRO_MONTHLY_PAID_CAP = 40;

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
}

export interface VehicleAccessCheck {
  allowed: boolean;
  alreadyUnlocked: boolean;
  requiresCreditCommit: boolean;
  entitlement: ResolvedUserEntitlement;
  reason?: string;
}

interface ProfileRow {
  plan_tier?: string;
  buyer_pass_credits?: number;
  trade_pro_monthly_used?: number;
  trade_pro_period_start?: string;
  plan_expires_at?: string | null;
}

function isEmailAllowlisted(email?: string): boolean {
  const allowlistRaw = Deno.env.get('PREMIUM_ALLOWLIST_EMAILS')?.trim();
  if (!allowlistRaw || !email) return false;
  const allowed = new Set(
    allowlistRaw
      .split(',')
      .map((e) => e.trim().toLowerCase())
      .filter(Boolean),
  );
  return allowed.has(email.toLowerCase());
}

/**
 * Single authoritative server-side entitlement resolver used across ALL Edge Functions
 * and exposed to the frontend via `account-entitlement` so UI and backend never disagree.
 * Always enforces `plan_expires_at`, Buyer Pass credit balance, and Trade Pro fair-use cap.
 */
export async function resolveUserEntitlement(
  user: AuthenticatedSupabaseUser,
): Promise<ResolvedUserEntitlement> {
  const appMeta = user.app_metadata ?? {};
  const role = typeof appMeta.role === 'string' ? appMeta.role.toLowerCase() : '';
  const isAdminOrAllowlisted = role === 'admin' || isEmailAllowlisted(user.email);

  const cfg = getSupabaseServerConfig();
  let profile: ProfileRow | null = null;
  let unlockedVrms: string[] = [];

  if (cfg?.serviceKey) {
    const headers = {
      apikey: cfg.serviceKey,
      Authorization: `Bearer ${cfg.serviceKey}`,
      Accept: 'application/json',
    };

    const [profileSettled, unlockedSettled] = await Promise.allSettled([
      fetch(
        `${cfg.supabaseUrl}/rest/v1/profiles?id=eq.${encodeURIComponent(user.id)}&select=plan_tier,buyer_pass_credits,trade_pro_monthly_used,trade_pro_period_start,plan_expires_at&limit=1`,
        { method: 'GET', headers },
      ),
      fetch(
        `${cfg.supabaseUrl}/rest/v1/user_unlocked_vehicles?user_id=eq.${encodeURIComponent(user.id)}&select=vrm&order=unlocked_at.desc&limit=200`,
        { method: 'GET', headers },
      ),
    ]);

    if (profileSettled.status === 'fulfilled' && profileSettled.value.ok) {
      const rows = (await profileSettled.value.json().catch(() => [])) as ProfileRow[];
      profile = rows[0] ?? null;
    }

    if (unlockedSettled.status === 'fulfilled' && unlockedSettled.value.ok) {
      const rows = (await unlockedSettled.value.json().catch(() => [])) as Array<{ vrm?: string }>;
      unlockedVrms = rows
        .map((r) => (typeof r.vrm === 'string' ? r.vrm.toUpperCase() : ''))
        .filter(Boolean);
    }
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
    } else {
      // Fallback to server-controlled app_metadata claims only when profile row isn't upgraded
      const metaPlan = String(appMeta.plan ?? appMeta.tier ?? '').toLowerCase();
      if (metaPlan === 'trade_pro') planTier = 'trade_pro';
      else if (metaPlan === 'buyer_pass') planTier = 'buyer_pass';
    }
  }

  const buyerPassCredits =
    typeof profile?.buyer_pass_credits === 'number' ? Math.max(0, profile.buyer_pass_credits) : 0;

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
  };
}

/**
 * Checks whether the user is permitted to access paid intelligence for a specific `vrm`
 * BEFORE incurring external API costs. Does NOT deduct credit yet — call `commitVehicleCreditUnlock`
 * after the upstream provider succeeds so failed lookups never burn a customer credit.
 */
export async function checkVehiclePaidAccess(
  user: AuthenticatedSupabaseUser,
  normalisedVrm: string,
): Promise<VehicleAccessCheck> {
  const entitlement = await resolveUserEntitlement(user);
  const vrm = normalisedVrm.trim().toUpperCase();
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
      reason: 'Your Car AI subscription has expired. Please renew to unlock full vehicle reports.',
    };
  }

  if (entitlement.planTier === 'trade_pro') {
    if (entitlement.tradeProUsed >= entitlement.tradeProLimit) {
      return {
        allowed: false,
        alreadyUnlocked: false,
        requiresCreditCommit: false,
        entitlement,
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

  if (entitlement.planTier === 'buyer_pass') {
    if (entitlement.buyerPassCredits <= 0) {
      return {
        allowed: false,
        alreadyUnlocked: false,
        requiresCreditCommit: false,
        entitlement,
        reason:
          'All Buyer Pass report credits have been used. Purchase another Buyer Pass or upgrade to Trade Pro.',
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
    reason:
      'Upgrade to Buyer Pass (£14.99 for 3 reports) or Trade Pro (£39/mo) to unlock official UK provenance, salvage history, valuation & full inspection guide.',
  };
}

/**
 * Atomically records `(user_id, vrm)` unlock and decrements Buyer Pass credit (or increments
 * Trade Pro monthly fair-use count) via Postgres RPC `consume_paid_vehicle_unlock`.
 * Idempotent: calling across both `vehicle-salvage` and `vehicle-provenance` for the same VRM
 * only deducts 1 credit total!
 */
export async function commitVehicleCreditUnlock(
  userId: string,
  normalisedVrm: string,
  meta?: { vin?: string | null; make?: string | null; year?: number | null },
): Promise<{ allowed: boolean; remainingCredits?: number; reason?: string }> {
  const cfg = getSupabaseServerConfig();
  if (!cfg?.serviceKey) return { allowed: true };

  try {
    const res = await fetch(`${cfg.supabaseUrl}/rest/v1/rpc/consume_paid_vehicle_unlock`, {
      method: 'POST',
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

    if (!res.ok) return { allowed: true };
    const data = (await res.json().catch(() => null)) as {
      allowed?: boolean;
      remainingCredits?: number;
      reason?: string;
    } | null;
    return {
      allowed: data?.allowed !== false,
      remainingCredits: data?.remainingCredits,
      reason: data?.reason,
    };
  } catch {
    return { allowed: true };
  }
}

