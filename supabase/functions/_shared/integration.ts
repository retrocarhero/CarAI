import { getSupabaseServerConfig } from './auth.ts';
import type { DealerOrgRow } from './trade.ts';

export type PartnerScope =
  | 'dealers:connect'
  | 'catalog:read'
  | 'vehicles:identify'
  | 'reports:read'
  | 'reports:generate'
  | 'billing:checkout';

export type PartnerStaffRole = 'owner' | 'manager' | 'buyer' | 'viewer';

export type ExternalActorRoleInput =
  | PartnerStaffRole
  | 'admin'
  | 'sales'
  | 'inspector';

export interface PartnerClientRow {
  id: string;
  slug: string;
  name: string;
  status: 'active' | 'suspended' | 'revoked';
  api_key_prefix: string;
  allowed_scopes: string[];
  allowed_redirect_origins: string[];
  sandbox_redirect_origins: string[];
  webhook_url: string | null;
  rate_limit_per_hour: number;
  contact_email: string | null;
  last_used_at: string | null;
}

export interface DealerLinkRow {
  id: string;
  partner_client_id: string;
  organisation_id: string;
  external_dealer_id: string;
  external_dealer_name: string | null;
  status: 'active' | 'suspended' | 'revoked';
  granted_scopes: string[];
  connected_by_user_id: string | null;
  connected_via: 'connect_token' | 'admin_link';
  created_at: string;
  updated_at: string;
}

export interface ExternalActorInput {
  externalUserId?: string;
  email?: string;
  name?: string;
  role?: ExternalActorRoleInput;
  externalRole?: ExternalActorRoleInput;
}

/**
 * Least-privilege mapping from external partner staff roles to Car AI trade roles.
 *
 * DealShield roles (`owner`, `admin`, `manager`, `sales`, `inspector`):
 * - `owner`     -> `owner`   (billing checkout/portal, disconnect, reports, read)
 * - `admin`     -> `manager` (billing checkout/portal, disconnect, reports, read)
 * - `manager`   -> `buyer`   (generate/associate/read reports — NO credit purchases or disconnect)
 * - `sales`     -> `viewer`  (read-only — NO credit spend or purchases unless granted in Car AI)
 * - `inspector` -> `viewer`  (read-only — NO credit spend or purchases unless granted in Car AI)
 */
export function mapExternalRoleToCarAiRole(
  rawRole: string | undefined,
  partnerSlug?: string,
): PartnerStaffRole {
  const r = (rawRole ?? '').trim().toLowerCase();
  const isDealShield = (partnerSlug ?? '').trim().toLowerCase() === 'dealshield';

  if (r === 'owner') return 'owner';
  if (r === 'admin') return 'manager';
  if (r === 'manager') return isDealShield ? 'buyer' : 'manager';
  if (r === 'buyer') return 'buyer';
  if (r === 'sales' || r === 'inspector' || r === 'viewer') return 'viewer';
  return 'viewer';
}

export function isLoopbackHostname(hostname: string): boolean {
  const h = hostname.toLowerCase();
  return h === 'localhost' || h === '127.0.0.1' || h === '[::1]';
}

export interface ResolvedPartnerActor {
  ok: true;
  role: PartnerStaffRole;
  carAiUserId: string | null;
  externalUserId: string | null;
  email: string | null;
  name: string | null;
  source: 'car_ai_membership' | 'partner_delegated';
}

export async function sha256Hex(raw: string): Promise<string> {
  const bytes = new TextEncoder().encode(raw);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function generatePrefixedSecret(prefix: 'cai_pk_' | 'cai_link_'): {
  raw: string;
  displayPrefix: string;
} {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  const hex = Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  const raw = `${prefix}${hex}`;
  return { raw, displayPrefix: raw.slice(0, prefix.length + 8) };
}

export function extractPartnerApiKey(req: Request): string | null {
  const explicit = req.headers.get('x-carai-partner-key')?.trim();
  if (explicit) return explicit;
  const auth = req.headers.get('authorization')?.trim() ?? '';
  if (auth.toLowerCase().startsWith('bearer ')) {
    const token = auth.slice(7).trim();
    if (token.startsWith('cai_pk_')) return token;
  }
  return null;
}

export function hasPartnerScope(
  partner: PartnerClientRow,
  link: DealerLinkRow | null,
  requiredScope: PartnerScope,
): boolean {
  if (!partner.allowed_scopes.includes(requiredScope)) return false;
  if (link && requiredScope !== 'dealers:connect') {
    return link.granted_scopes.includes(requiredScope);
  }
  return true;
}

export function validatePartnerRedirectUrl(
  rawUrl: string | undefined,
  allowedOrigins: string[],
  fallbackUrl: string,
  options?: {
    sandboxRedirectOrigins?: string[];
    isLiveBilling?: boolean;
  },
): { ok: true; url: string } | { ok: false; error: string } {
  const trimmed = (rawUrl ?? '').trim();
  if (!trimmed) return { ok: true, url: fallbackUrl };

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: 'Redirect URL is not a valid URL.' };
  }

  const isLoopback = isLoopbackHostname(parsed.hostname);
  const isLiveBilling = Boolean(options?.isLiveBilling);

  // Controlled loopback development redirects are ONLY permitted in sandbox mode
  // and ONLY when explicitly listed in sandbox_redirect_origins.
  if (isLoopback) {
    if (isLiveBilling) {
      return {
        ok: false,
        error: 'Loopback redirect URLs are prohibited when live billing is enabled.',
      };
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { ok: false, error: 'Loopback redirect URL must use HTTP or HTTPS.' };
    }
    const allowedSandbox = (options?.sandboxRedirectOrigins ?? [])
      .map((o) => {
        try {
          const u = new URL(o);
          return isLoopbackHostname(u.hostname) ? u.origin.toLowerCase() : '';
        } catch {
          return '';
        }
      })
      .filter(Boolean);

    if (!allowedSandbox.includes(parsed.origin.toLowerCase())) {
      return {
        ok: false,
        error: `Loopback origin "${parsed.origin}" is not in this partner's sandbox_redirect_origins.`,
      };
    }
    return { ok: true, url: parsed.toString() };
  }

  // Non-loopback production origins MUST be strictly HTTPS and explicitly allowlisted.
  if (parsed.protocol !== 'https:') {
    return { ok: false, error: 'Production redirect URL must use HTTPS.' };
  }

  const normalisedAllowed = allowedOrigins
    .map((o) => {
      try {
        const u = new URL(o);
        return u.protocol === 'https:' && !isLoopbackHostname(u.hostname)
          ? u.origin.toLowerCase()
          : '';
      } catch {
        return '';
      }
    })
    .filter(Boolean);

  if (normalisedAllowed.length === 0) {
    return {
      ok: false,
      error:
        'Production redirect URLs are not configured for this partner client yet. Register verified HTTPS allowed_redirect_origins with Car AI first.',
    };
  }

  if (!normalisedAllowed.includes(parsed.origin.toLowerCase())) {
    return {
      ok: false,
      error: `Redirect origin "${parsed.origin}" is not in this partner's allowed_redirect_origins.`,
    };
  }

  return { ok: true, url: parsed.toString() };
}

export async function authenticatePartnerClient(
  req: Request,
): Promise<
  | { ok: true; partner: PartnerClientRow }
  | { ok: false; status: number; message: string; code: string }
> {
  const rawKey = extractPartnerApiKey(req);
  if (!rawKey || !rawKey.startsWith('cai_pk_') || rawKey.length < 32) {
    return {
      ok: false,
      status: 401,
      code: 'PARTNER_AUTH_REQUIRED',
      message: 'Valid server-side X-CarAI-Partner-Key header is required.',
    };
  }

  const cfg = getSupabaseServerConfig();
  if (!cfg?.serviceKey) {
    return {
      ok: false,
      status: 500,
      code: 'CONFIG_ERROR',
      message: 'Server database configuration unavailable.',
    };
  }

  const hash = await sha256Hex(rawKey);
  const headers = {
    apikey: cfg.serviceKey,
    Authorization: `Bearer ${cfg.serviceKey}`,
    Accept: 'application/json',
  };

  const res = await fetch(
    `${cfg.supabaseUrl}/rest/v1/integration_partner_clients?api_key_hash=eq.${encodeURIComponent(hash)}&select=id,slug,name,status,api_key_prefix,allowed_scopes,allowed_redirect_origins,sandbox_redirect_origins,webhook_url,rate_limit_per_hour,contact_email,last_used_at&limit=1`,
    { headers },
  );

  if (!res.ok) {
    return {
      ok: false,
      status: 500,
      code: 'DB_ERROR',
      message: 'Unable to verify partner credentials.',
    };
  }

  const rows = (await res.json().catch(() => [])) as PartnerClientRow[];
  const partner = rows[0];
  if (!partner) {
    return {
      ok: false,
      status: 401,
      code: 'INVALID_PARTNER_KEY',
      message: 'Invalid partner API key.',
    };
  }

  if (partner.status !== 'active') {
    return {
      ok: false,
      status: 403,
      code: 'PARTNER_INACTIVE',
      message: `Partner client "${partner.slug}" is currently ${partner.status}.`,
    };
  }

  // Sliding-window hourly rate limit check
  const rlRes = await fetch(`${cfg.supabaseUrl}/rest/v1/rpc/check_partner_rate_limit`, {
    method: 'POST',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      p_partner_client_id: partner.id,
      p_limit_per_hour: partner.rate_limit_per_hour,
    }),
  });
  if (rlRes.ok) {
    const allowed = (await rlRes.json().catch(() => true)) as boolean;
    if (allowed === false) {
      return {
        ok: false,
        status: 429,
        code: 'PARTNER_RATE_LIMITED',
        message: 'Partner hourly API rate limit exceeded. Please retry later.',
      };
    }
  }

  // Non-blocking last_used_at update
  void fetch(
    `${cfg.supabaseUrl}/rest/v1/integration_partner_clients?id=eq.${encodeURIComponent(partner.id)}`,
    {
      method: 'PATCH',
      headers: {
        ...headers,
        'Content-Type': 'application/json',
        Prefer: 'return=minimal',
      },
      body: JSON.stringify({ last_used_at: new Date().toISOString() }),
    },
  ).catch(() => {});

  return { ok: true, partner };
}

export async function resolveLinkedApprovedDealer(
  partner: PartnerClientRow,
  externalDealerId: string,
): Promise<
  | { ok: true; link: DealerLinkRow; organisation: DealerOrgRow }
  | { ok: false; status: number; code: string; message: string }
> {
  const cleanExtId = externalDealerId.trim();
  if (!cleanExtId || cleanExtId.length > 120) {
    return {
      ok: false,
      status: 400,
      code: 'EXTERNAL_DEALER_ID_REQUIRED',
      message: 'A valid externalDealerId is required.',
    };
  }

  const cfg = getSupabaseServerConfig();
  if (!cfg?.serviceKey) {
    return {
      ok: false,
      status: 500,
      code: 'CONFIG_ERROR',
      message: 'Database configuration unavailable.',
    };
  }

  const headers = {
    apikey: cfg.serviceKey,
    Authorization: `Bearer ${cfg.serviceKey}`,
    Accept: 'application/json',
  };

  const linkRes = await fetch(
    `${cfg.supabaseUrl}/rest/v1/integration_dealer_links?partner_client_id=eq.${encodeURIComponent(partner.id)}&external_dealer_id=eq.${encodeURIComponent(cleanExtId)}&status=eq.active&limit=1`,
    { headers },
  );
  if (!linkRes.ok) {
    return {
      ok: false,
      status: 500,
      code: 'DB_ERROR',
      message: 'Unable to look up dealership connection.',
    };
  }

  const links = (await linkRes.json().catch(() => [])) as DealerLinkRow[];
  const link = links[0];
  if (!link) {
    return {
      ok: false,
      status: 404,
      code: 'DEALER_NOT_CONNECTED',
      message:
        'This dealership is not connected to Car AI yet. Generate a one-time Connect Token in Car AI Trade Dashboard and call connect_dealer first.',
    };
  }

  const orgRes = await fetch(
    `${cfg.supabaseUrl}/rest/v1/dealer_organisations?id=eq.${encodeURIComponent(link.organisation_id)}&limit=1`,
    { headers },
  );
  const orgs = orgRes.ok ? ((await orgRes.json().catch(() => [])) as DealerOrgRow[]) : [];
  const organisation = orgs[0];
  if (!organisation) {
    return {
      ok: false,
      status: 404,
      code: 'ORGANISATION_NOT_FOUND',
      message: 'Linked Car AI dealership organisation no longer exists.',
    };
  }

  if (organisation.verification_status !== 'approved') {
    return {
      ok: false,
      status: 403,
      code: 'DEALER_NOT_APPROVED',
      message: `Dealership verification status in Car AI is "${organisation.verification_status}". Only approved trade accounts can use partner features.`,
    };
  }

  return { ok: true, link, organisation };
}

/**
 * Authorises a dealership staff member acting through a partner platform.
 * - If the staff email matches a Car AI `dealer_memberships` record for this org:
 *   - Revoked members are HARD-BLOCKED (403).
 *   - Active members inherit their authoritative Car AI role (cannot self-escalate).
 * - Otherwise, partner-delegated staff must supply `externalUserId` and a valid role,
 *   which is checked against `allowedRoles` and fully recorded in `integration_audit_logs`.
 */
export async function authorizePartnerActor(params: {
  organisation: DealerOrgRow;
  partnerSlug?: string;
  actor?: ExternalActorInput | null;
  allowedRoles: PartnerStaffRole[];
}): Promise<ResolvedPartnerActor | { ok: false; status: number; code: string; message: string }> {
  const actor = params.actor ?? {};
  const externalUserId = actor.externalUserId?.trim().slice(0, 120) || null;
  const email = actor.email?.trim().toLowerCase().slice(0, 200) || null;
  const name = actor.name?.trim().slice(0, 120) || null;
  const requestedRole: PartnerStaffRole = mapExternalRoleToCarAiRole(
    actor.externalRole ?? actor.role,
    params.partnerSlug,
  );

  const cfg = getSupabaseServerConfig();
  if (cfg?.serviceKey && email) {
    const headers = {
      apikey: cfg.serviceKey,
      Authorization: `Bearer ${cfg.serviceKey}`,
      Accept: 'application/json',
    };
    const memRes = await fetch(
      `${cfg.supabaseUrl}/rest/v1/dealer_memberships?organisation_id=eq.${encodeURIComponent(params.organisation.id)}&invited_email=ilike.${encodeURIComponent(email)}&select=user_id,role,status&limit=1`,
      { headers },
    );
    if (memRes.ok) {
      const rows = (await memRes.json().catch(() => [])) as Array<{
        user_id: string | null;
        role: PartnerStaffRole;
        status: 'active' | 'invited' | 'revoked';
      }>;
      const mem = rows[0];
      if (mem) {
        if (mem.status === 'revoked') {
          return {
            ok: false,
            status: 403,
            code: 'STAFF_REVOKED',
            message: 'This dealership staff member has been revoked in Car AI.',
          };
        }
        if (mem.status === 'active') {
          if (!params.allowedRoles.includes(mem.role)) {
            return {
              ok: false,
              status: 403,
              code: 'INSUFFICIENT_ROLE',
              message: `Staff role "${mem.role}" in Car AI is not permitted for this action (requires ${params.allowedRoles.join(' or ')}).`,
            };
          }
          return {
            ok: true,
            role: mem.role,
            carAiUserId: mem.user_id,
            externalUserId,
            email,
            name,
            source: 'car_ai_membership',
          };
        }
      }
    }
  }

  // Partner-delegated staff member (not yet separately registered in Car AI)
  if (!externalUserId && !email) {
    return {
      ok: false,
      status: 400,
      code: 'ACTOR_REQUIRED',
      message: 'Provide actor.externalUserId or actor.email for dealership staff audit attribution.',
    };
  }

  if (!params.allowedRoles.includes(requestedRole)) {
    return {
      ok: false,
      status: 403,
      code: 'INSUFFICIENT_ROLE',
      message: `Actor role "${requestedRole}" is not permitted for this action (requires ${params.allowedRoles.join(' or ')}).`,
    };
  }

  return {
    ok: true,
    role: requestedRole,
    carAiUserId: null,
    externalUserId,
    email,
    name,
    source: 'partner_delegated',
  };
}

export function projectReportForPartner(
  reportRow: Record<string, unknown>,
  licensingFlags: Record<string, boolean> | null | undefined,
  associations: Array<Record<string, unknown>>,
): Record<string, unknown> {
  const flags = licensingFlags ?? {};
  const snap =
    reportRow.report_snapshot && typeof reportRow.report_snapshot === 'object'
      ? (reportRow.report_snapshot as Record<string, unknown>)
      : null;

  const vehicleData =
    snap?.vehicleData && typeof snap.vehicleData === 'object'
      ? (snap.vehicleData as Record<string, unknown>)
      : null;

  return {
    reportId: reportRow.id,
    vrm: reportRow.vrm,
    normalisedVrm: reportRow.normalised_vrm,
    make: reportRow.make ?? null,
    model: reportRow.model ?? null,
    yearOfManufacture: reportRow.year_of_manufacture ?? null,
    status: reportRow.status,
    createdAt: reportRow.created_at,
    completedAt: reportRow.completed_at ?? null,
    providerErrors: Array.isArray(reportRow.provider_errors) ? reportRow.provider_errors : [],
    associations: associations.map((a) => ({
      externalVehicleId: a.external_vehicle_id,
      externalRecordType: a.external_record_type,
      externalReference: a.external_reference ?? null,
      idempotencyKey: a.idempotency_key ?? null,
      associatedAt: a.created_at,
    })),
    verifiedSupplierData: snap
      ? {
          dvla: vehicleData?.dvla ?? null,
          dvsa: vehicleData?.dvsa ?? null,
          provenance: snap.provenance ?? null,
          provenanceMeta: snap.provenanceMeta ?? null,
          valuation: snap.valuation ?? null,
          salvage: snap.salvage ?? null,
          mileageUsed: snap.mileageUsed ?? null,
          mileageAssumed: Boolean(snap.mileageAssumed),
          sandboxNotices: Array.isArray(snap.sandboxNotices) ? snap.sandboxNotices : [],
        }
      : null,
    aiAdvisoryData: snap
      ? {
          advisoryOnly: true,
          quickTop3Checks: Array.isArray(snap.quickTop3Checks) ? snap.quickTop3Checks : [],
          aiBuyingGuide: snap.aiBuyingGuide ?? null,
          osint: snap.osint ?? null,
        }
      : null,
    licensing: {
      downloadEnabled: Boolean(flags.download_enabled),
      shareEnabled: Boolean(flags.share_enabled),
      aiFollowupEnabled: Boolean(flags.ai_followup_enabled),
      reuseEnabled: Boolean(flags.reuse_enabled),
      permittedUse:
        'Internal dealership appraisal only. Do not redistribute, resell, or permanently mirror supplier data outside confirmed Car AI supplier licensing terms.',
    },
  };
}

export async function writeIntegrationAuditLog(entry: {
  partnerClientId?: string | null;
  organisationId?: string | null;
  externalDealerId?: string | null;
  externalActorId?: string | null;
  externalActorEmail?: string | null;
  action: string;
  vrm?: string | null;
  reportId?: string | null;
  idempotencyKey?: string | null;
  statusCode: number;
  latencyMs: number;
  metadata?: Record<string, unknown>;
}): Promise<void> {
  const cfg = getSupabaseServerConfig();
  if (!cfg?.serviceKey) return;

  try {
    await fetch(`${cfg.supabaseUrl}/rest/v1/integration_audit_logs`, {
      method: 'POST',
      headers: {
        apikey: cfg.serviceKey,
        Authorization: `Bearer ${cfg.serviceKey}`,
        'Content-Type': 'application/json',
        Prefer: 'return=minimal',
      },
      body: JSON.stringify({
        partner_client_id: entry.partnerClientId ?? null,
        organisation_id: entry.organisationId ?? null,
        external_dealer_id: entry.externalDealerId ?? null,
        external_actor_id: entry.externalActorId ?? null,
        external_actor_email: entry.externalActorEmail ?? null,
        action: entry.action,
        vrm: entry.vrm ?? null,
        report_id: entry.reportId ?? null,
        idempotency_key: entry.idempotencyKey ?? null,
        status_code: entry.statusCode,
        latency_ms: Math.max(0, Math.round(entry.latencyMs)),
        metadata: entry.metadata ?? {},
      }),
    });
  } catch {
    // Non-blocking audit telemetry
  }
}
