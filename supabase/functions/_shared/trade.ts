import {
  getSupabaseServerConfig,
  requireAuthenticatedUser,
  type AuthenticatedSupabaseUser,
} from './auth.ts';

export type DealerVerificationStatus =
  | 'unverified'
  | 'pending_review'
  | 'further_info_required'
  | 'approved'
  | 'rejected'
  | 'suspended';

export type DealerMemberRole = 'owner' | 'manager' | 'buyer' | 'viewer';

export interface DealerOrgRow {
  id: string;
  legal_name: string;
  trading_name: string | null;
  business_structure: string;
  company_number: string | null;
  normalised_company_number: string | null;
  vat_number: string | null;
  trading_address: string;
  website_url: string | null;
  website_domain: string | null;
  business_email: string;
  business_phone: string;
  stock_listing_url: string | null;
  supporting_evidence_notes: string | null;
  applicant_name: string;
  applicant_role: string;
  applicant_user_id: string;
  applicant_email_verified: boolean;
  applicant_authority_confirmed: boolean;
  verification_status: DealerVerificationStatus;
  status_reason: string | null;
  companies_house_data: Record<string, unknown> | null;
  companies_house_checked_at: string | null;
  directory_match_data: Record<string, unknown> | null;
  duplicate_flags: Array<{ field: string; matchedOrgId: string; matchedName: string }>;
  stripe_customer_id: string | null;
  stripe_subscription_id: string | null;
  stripe_subscription_status: string | null;
  active_package_id: string | null;
  current_period_end: string | null;
  licensing_flags: {
    download_enabled: boolean;
    share_enabled: boolean;
    ai_followup_enabled: boolean;
    reuse_enabled: boolean;
  };
  created_at: string;
  updated_at: string;
}

export interface EndpointCostRow {
  id: string;
  name: string;
  provider: string;
  category: string;
  estimated_cost_pence: number;
  actual_cost_pence: number | null;
  cost_basis: 'estimated' | 'actual';
  currency: string;
  fx_rate_to_gbp: number;
  vat_applicable: boolean;
  monthly_platform_fee_pence: number;
  included_in_current_report: boolean;
  included_in_enhanced_report: boolean;
  is_active: boolean;
  notes: string | null;
}

export interface TradePackageRow {
  id: string;
  name: string;
  description: string;
  package_type: 'payg_bundle' | 'subscription' | 'enterprise';
  report_tier: 'current_comprehensive' | 'enhanced_future';
  credits: number;
  price_ex_vat_pence: number;
  currency: string;
  billing_interval: 'one_off' | 'month' | 'custom';
  credit_expiry_days: number;
  stripe_price_id: string | null;
  status: 'provisional' | 'approved' | 'archived';
  is_visible_public: boolean;
  is_purchasable: boolean;
  founder_approved_at: string | null;
  sort_order: number;
}

export interface UnitEconomics {
  pricePerReportPence: number;
  variableCostPerReportPence: number;
  contributionPerReportPence: number;
  marginPct: number;
  meetsMarginFloor: boolean;
  minAllowedPricePerReportPence: number;
  totalContributionPence: number;
}

export function effectiveEndpointCostGbpPence(row: EndpointCostRow, vatRateBps = 2000): number {
  const base =
    row.cost_basis === 'actual' && typeof row.actual_cost_pence === 'number'
      ? row.actual_cost_pence
      : row.estimated_cost_pence;
  const fx = Number(row.fx_rate_to_gbp) > 0 ? Number(row.fx_rate_to_gbp) : 1;
  const gbp = base * fx;
  const withVat = row.vat_applicable ? gbp * (1 + vatRateBps / 10_000) : gbp;
  return Math.round(withVat);
}

export function sumReportVariableCostPence(
  endpoints: EndpointCostRow[],
  tier: 'current_comprehensive' | 'enhanced_future',
  vatRateBps = 2000,
): number {
  return endpoints
    .filter((e) =>
      tier === 'enhanced_future' ? e.included_in_enhanced_report : e.included_in_current_report,
    )
    .reduce((acc, e) => acc + effectiveEndpointCostGbpPence(e, vatRateBps), 0);
}

export function calculateUnitEconomics(params: {
  priceExVatPence: number;
  credits: number;
  variableCostPerReportPence: number;
  minMarginBps: number;
}): UnitEconomics {
  const credits = Math.max(1, params.credits);
  const pricePerReportPence = Math.round(params.priceExVatPence / credits);
  const contributionPerReportPence = pricePerReportPence - params.variableCostPerReportPence;
  const marginPct =
    pricePerReportPence > 0
      ? Math.round((contributionPerReportPence / pricePerReportPence) * 10_000) / 100
      : 0;
  const minMarginPct = params.minMarginBps / 100;
  const denom = Math.max(0.05, 1 - params.minMarginBps / 10_000);
  const minAllowedPricePerReportPence = Math.ceil(params.variableCostPerReportPence / denom);
  return {
    pricePerReportPence,
    variableCostPerReportPence: params.variableCostPerReportPence,
    contributionPerReportPence,
    marginPct,
    meetsMarginFloor: marginPct >= minMarginPct,
    minAllowedPricePerReportPence,
    totalContributionPence: contributionPerReportPence * credits,
  };
}

export function normaliseCompanyNumber(raw?: string | null): string | null {
  if (!raw) return null;
  const clean = raw.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (clean.length < 4 || clean.length > 10) return null;
  // Standard UK numeric company numbers are zero-padded to 8 digits
  if (/^\d{1,7}$/.test(clean)) return clean.padStart(8, '0');
  return clean;
}

export function extractHostname(raw?: string | null): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const withProto = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    return new URL(withProto).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return null;
  }
}

export function isAdminUser(user: AuthenticatedSupabaseUser): boolean {
  const role = typeof user.app_metadata?.role === 'string' ? user.app_metadata.role.toLowerCase() : '';
  if (role === 'admin') return true;
  const rawList =
    Deno.env.get('ADMIN_ALLOWLIST_EMAILS')?.trim() ||
    Deno.env.get('PREMIUM_ALLOWLIST_EMAILS')?.trim() ||
    '';
  if (!rawList || !user.email) return false;
  const allowed = new Set(
    rawList
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean),
  );
  return allowed.has(user.email.toLowerCase());
}

export async function requireAdminUser(
  req: Request,
): Promise<
  | { ok: true; user: AuthenticatedSupabaseUser }
  | { ok: false; status: 401 | 403; message: string }
> {
  const auth = await requireAuthenticatedUser(req);
  if (!auth.ok) return auth;
  if (!isAdminUser(auth.user)) {
    return {
      ok: false,
      status: 403,
      message: 'Administrator privileges are required to access this endpoint.',
    };
  }
  return { ok: true, user: auth.user };
}

export async function fetchAuthUserEmailConfirmed(req: Request): Promise<boolean> {
  const authHeader = req.headers.get('Authorization')?.trim();
  const cfg = getSupabaseServerConfig();
  if (!authHeader || !cfg) return false;
  try {
    const res = await fetch(`${cfg.supabaseUrl}/auth/v1/user`, {
      headers: { Authorization: authHeader, apikey: cfg.serviceKey || cfg.anonKey },
    });
    if (!res.ok) return false;
    const raw = (await res.json().catch(() => null)) as { email_confirmed_at?: string | null } | null;
    return Boolean(raw?.email_confirmed_at);
  } catch {
    return false;
  }
}

export async function getActiveDealerMembership(
  userId: string,
): Promise<{ role: DealerMemberRole; organisation: DealerOrgRow } | null> {
  const cfg = getSupabaseServerConfig();
  if (!cfg?.serviceKey) return null;
  const res = await fetch(
    `${cfg.supabaseUrl}/rest/v1/dealer_memberships?select=role,organisation_id&user_id=eq.${encodeURIComponent(userId)}&status=eq.active&limit=1`,
    {
      headers: { apikey: cfg.serviceKey, Authorization: `Bearer ${cfg.serviceKey}` },
    },
  );
  if (!res.ok) return null;
  const rows = (await res.json().catch(() => [])) as Array<{
    role: DealerMemberRole;
    organisation_id: string;
  }>;
  const mem = rows[0];
  if (!mem) return null;

  const orgRes = await fetch(
    `${cfg.supabaseUrl}/rest/v1/dealer_organisations?id=eq.${encodeURIComponent(mem.organisation_id)}&limit=1`,
    {
      headers: { apikey: cfg.serviceKey, Authorization: `Bearer ${cfg.serviceKey}` },
    },
  );
  if (!orgRes.ok) return null;
  const orgRows = (await orgRes.json().catch(() => [])) as DealerOrgRow[];
  const org = orgRows[0];
  if (!org) return null;
  return { role: mem.role, organisation: org };
}

export async function requireApprovedDealerMember(
  req: Request,
  allowedRoles: DealerMemberRole[] = ['owner', 'manager', 'buyer', 'viewer'],
): Promise<
  | { ok: true; user: AuthenticatedSupabaseUser; role: DealerMemberRole; organisation: DealerOrgRow }
  | { ok: false; status: 401 | 403; message: string }
> {
  const auth = await requireAuthenticatedUser(req);
  if (!auth.ok) return auth;

  const ctx = await getActiveDealerMembership(auth.user.id);
  if (!ctx) {
    return {
      ok: false,
      status: 403,
      message: 'No active dealer account found. Apply for trade access at /trade/register.',
    };
  }

  if (ctx.organisation.verification_status !== 'approved') {
    return {
      ok: false,
      status: 403,
      message: `Trade account status is "${ctx.organisation.verification_status.replace(/_/g, ' ')}". Approval is required before purchasing packages or running trade reports.`,
    };
  }

  if (!allowedRoles.includes(ctx.role)) {
    return {
      ok: false,
      status: 403,
      message: 'Your role within this dealership does not permit this action.',
    };
  }

  return { ok: true, user: auth.user, role: ctx.role, organisation: ctx.organisation };
}

export async function appendDealerAuditLog(entry: {
  organisationId?: string | null;
  actorUserId?: string | null;
  actorEmail?: string | null;
  action: string;
  previousStatus?: string | null;
  newStatus?: string | null;
  reason?: string | null;
  metadata?: Record<string, unknown>;
}): Promise<void> {
  const cfg = getSupabaseServerConfig();
  if (!cfg?.serviceKey) return;
  await fetch(`${cfg.supabaseUrl}/rest/v1/dealer_approval_audit_logs`, {
    method: 'POST',
    headers: {
      apikey: cfg.serviceKey,
      Authorization: `Bearer ${cfg.serviceKey}`,
      'Content-Type': 'application/json',
      Prefer: 'return=minimal',
    },
    body: JSON.stringify({
      organisation_id: entry.organisationId ?? null,
      actor_user_id: entry.actorUserId ?? null,
      actor_email: entry.actorEmail ?? null,
      action: entry.action,
      previous_status: entry.previousStatus ?? null,
      new_status: entry.newStatus ?? null,
      reason: entry.reason ?? null,
      metadata: entry.metadata ?? {},
    }),
  }).catch(() => {});
}

export async function lookupCompaniesHouse(companyNumber: string): Promise<{
  checked: boolean;
  found: boolean;
  reason?: string;
  data?: Record<string, unknown>;
}> {
  const apiKey = Deno.env.get('COMPANIES_HOUSE_API_KEY')?.trim();
  if (!apiKey) {
    return {
      checked: false,
      found: false,
      reason: 'COMPANIES_HOUSE_API_KEY is not configured in Supabase secrets.',
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6000);
  try {
    const basic = btoa(`${apiKey}:`);
    const res = await fetch(
      `https://api.company-information.service.gov.uk/company/${encodeURIComponent(companyNumber)}`,
      {
        headers: {
          Authorization: `Basic ${basic}`,
          Accept: 'application/json',
        },
        signal: controller.signal,
      },
    );
    if (res.status === 404) {
      return { checked: true, found: false, reason: 'Company number not found on Companies House.' };
    }
    if (!res.ok) {
      return { checked: false, found: false, reason: `Companies House returned HTTP ${res.status}.` };
    }
    const raw = (await res.json()) as Record<string, unknown>;
    return {
      checked: true,
      found: true,
      data: {
        company_name: raw.company_name,
        company_number: raw.company_number,
        company_status: raw.company_status,
        type: raw.type,
        date_of_creation: raw.date_of_creation,
        sic_codes: raw.sic_codes ?? [],
        registered_office_address: raw.registered_office_address ?? null,
      },
    };
  } catch (err) {
    return {
      checked: false,
      found: false,
      reason: err instanceof Error ? err.message : 'Companies House lookup failed.',
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchPricingConfig(): Promise<{
  settings: {
    min_contribution_margin_bps: number;
    default_bundle_expiry_days: number;
    default_subscription_expiry_days: number;
    default_vat_rate_bps: number;
    live_billing_enabled: boolean;
  };
  endpoints: EndpointCostRow[];
}> {
  const cfg = getSupabaseServerConfig();
  const defaults = {
    min_contribution_margin_bps: 4000,
    default_bundle_expiry_days: 180,
    default_subscription_expiry_days: 30,
    default_vat_rate_bps: 2000,
    live_billing_enabled: false,
  };
  if (!cfg?.serviceKey) return { settings: defaults, endpoints: [] };

  const headers = { apikey: cfg.serviceKey, Authorization: `Bearer ${cfg.serviceKey}` };
  const [setRes, epRes] = await Promise.all([
    fetch(`${cfg.supabaseUrl}/rest/v1/trade_pricing_settings?id=eq.1&limit=1`, { headers }),
    fetch(`${cfg.supabaseUrl}/rest/v1/report_endpoint_costs?order=category.asc,name.asc`, { headers }),
  ]);

  const setRows = setRes.ok ? ((await setRes.json().catch(() => [])) as typeof defaults[]) : [];
  const endpoints = epRes.ok ? ((await epRes.json().catch(() => [])) as EndpointCostRow[]) : [];
  return { settings: setRows[0] ?? defaults, endpoints };
}

function timingSafeStringEqual(a: string, b: string): boolean {
  if (a.length === 0 || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

/**
 * Verifies an internal server-to-server call between Car AI Edge Functions using
 * constant-time comparison against `SUPABASE_SERVICE_ROLE_KEY`.
 */
export function isVerifiedInternalServiceKey(req: Request): boolean {
  const internalKey = req.headers.get('x-internal-trade-key')?.trim() ?? '';
  if (!internalKey) return false;
  const cfg = getSupabaseServerConfig();
  if (!cfg?.serviceKey) return false;
  return timingSafeStringEqual(internalKey, cfg.serviceKey);
}

/**
 * Verifies an internal server-to-server call originating from `trade-report` after a
 * dealer credit has already been atomically reserved.
 * Requires BOTH:
 *  1. `x-internal-trade-key` matching `SUPABASE_SERVICE_ROLE_KEY` (constant-time)
 *  2. `x-trade-report-id` pointing to a `pending` `dealer_reports` row with a reserved
 *     credit matching `expectedNormalisedVrm`.
 * Never grants access to browsers and never deducts consumer `buyer_pass` credits.
 */
export async function verifyInternalTradeReportCall(
  req: Request,
  expectedNormalisedVrm: string,
): Promise<{ ok: true; reportId: string; organisationId: string; userId: string } | { ok: false }> {
  const internalKey = req.headers.get('x-internal-trade-key')?.trim() ?? '';
  const reportId = req.headers.get('x-trade-report-id')?.trim() ?? '';
  if (!internalKey || !reportId) return { ok: false };

  const cfg = getSupabaseServerConfig();
  if (!cfg?.serviceKey || !timingSafeStringEqual(internalKey, cfg.serviceKey)) {
    return { ok: false };
  }

  const vrm = expectedNormalisedVrm.trim().toUpperCase().replace(/\s+/g, '');
  if (!vrm) return { ok: false };

  try {
    const res = await fetch(
      `${cfg.supabaseUrl}/rest/v1/dealer_reports?id=eq.${encodeURIComponent(reportId)}&normalised_vrm=eq.${encodeURIComponent(vrm)}&status=eq.pending&credit_reservation_id=not.is.null&select=id,organisation_id,created_by_user_id&limit=1`,
      {
        headers: {
          apikey: cfg.serviceKey,
          Authorization: `Bearer ${cfg.serviceKey}`,
          Accept: 'application/json',
        },
      },
    );
    if (!res.ok) return { ok: false };
    const rows = (await res.json().catch(() => [])) as Array<{
      id: string;
      organisation_id: string;
      created_by_user_id: string;
    }>;
    const row = rows[0];
    if (!row) return { ok: false };
    return {
      ok: true,
      reportId: row.id,
      organisationId: row.organisation_id,
      userId: row.created_by_user_id,
    };
  } catch {
    return { ok: false };
  }
}
