/**
 * Pure partner-integration security & contract helpers shared for client typing and Vitest coverage.
 * Mirrors the server-side validation rules enforced in `supabase/functions/_shared/integration.ts`
 * and `supabase/functions/partner-api/index.ts`.
 */

export type PartnerScope =
  | 'dealers:connect'
  | 'catalog:read'
  | 'vehicles:identify'
  | 'reports:read'
  | 'reports:generate'
  | 'billing:checkout';

export type PartnerStaffRole = 'owner' | 'manager' | 'buyer' | 'viewer';

export type PartnerPolicyAction =
  | 'catalog'
  | 'identify_vehicle'
  | 'list_reports'
  | 'get_report'
  | 'associate_report'
  | 'generate_report'
  | 'create_checkout'
  | 'create_billing_portal';

export const PARTNER_ACTION_ROLE_POLICY: Record<PartnerPolicyAction, readonly PartnerStaffRole[]> = {
  catalog: ['owner', 'manager', 'buyer', 'viewer'],
  identify_vehicle: ['owner', 'manager', 'buyer', 'viewer'],
  list_reports: ['owner', 'manager', 'buyer', 'viewer'],
  get_report: ['owner', 'manager', 'buyer', 'viewer'],
  associate_report: ['owner', 'manager', 'buyer'],
  generate_report: ['owner', 'manager', 'buyer'],
  create_checkout: ['owner', 'manager'],
  create_billing_portal: ['owner', 'manager'],
};

export function validatePartnerRedirectUrl(
  rawUrl: string | undefined,
  allowedOrigins: string[],
  fallbackUrl: string,
): { ok: true; url: string } | { ok: false; error: string } {
  const trimmed = (rawUrl ?? '').trim();
  if (!trimmed) return { ok: true, url: fallbackUrl };

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: 'Redirect URL is not a valid URL.' };
  }

  const isLocal = parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1';
  if (parsed.protocol !== 'https:' && !(isLocal && parsed.protocol === 'http:')) {
    return { ok: false, error: 'Redirect URL must use HTTPS.' };
  }

  const normalisedAllowed = allowedOrigins
    .map((o) => {
      try {
        return new URL(o).origin.toLowerCase();
      } catch {
        return '';
      }
    })
    .filter(Boolean);

  if (normalisedAllowed.length === 0) {
    return {
      ok: false,
      error: 'Custom redirect URLs are not enabled for this partner client.',
    };
  }

  if (!normalisedAllowed.includes(parsed.origin.toLowerCase())) {
    return {
      ok: false,
      error: `Redirect origin "${parsed.origin}" is not in allowed_redirect_origins.`,
    };
  }

  return { ok: true, url: parsed.toString() };
}

export function isValidPartnerIdempotencyKey(raw: string | undefined): boolean {
  const trimmed = (raw ?? '').trim();
  return trimmed.length >= 8 && trimmed.length <= 120 && /^[A-Za-z0-9:._-]+$/.test(trimmed);
}

export function checkPartnerScopePolicy(
  partnerScopes: string[],
  dealerGrantedScopes: string[] | null,
  requiredScope: PartnerScope,
): boolean {
  if (!partnerScopes.includes(requiredScope)) return false;
  if (dealerGrantedScopes && requiredScope !== 'dealers:connect') {
    return dealerGrantedScopes.includes(requiredScope);
  }
  return true;
}

export function resolveEffectivePartnerRole(params: {
  carAiMembership?: { role: PartnerStaffRole; status: 'active' | 'invited' | 'revoked' } | null;
  requestedRole?: PartnerStaffRole;
  allowedRoles: readonly PartnerStaffRole[];
}): { ok: true; role: PartnerStaffRole; source: 'car_ai_membership' | 'partner_delegated' } | { ok: false; code: string } {
  if (params.carAiMembership) {
    if (params.carAiMembership.status === 'revoked') {
      return { ok: false, code: 'STAFF_REVOKED' };
    }
    if (params.carAiMembership.status === 'active') {
      if (!params.allowedRoles.includes(params.carAiMembership.role)) {
        return { ok: false, code: 'INSUFFICIENT_ROLE' };
      }
      return { ok: true, role: params.carAiMembership.role, source: 'car_ai_membership' };
    }
  }

  const fallbackRole = params.requestedRole ?? 'viewer';
  if (!params.allowedRoles.includes(fallbackRole)) {
    return { ok: false, code: 'INSUFFICIENT_ROLE' };
  }
  return { ok: true, role: fallbackRole, source: 'partner_delegated' };
}
