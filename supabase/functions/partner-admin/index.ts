import { errorResponse, handleCorsPreflight, jsonResponse } from '../_shared/cors.ts';
import { getSupabaseServerConfig, sanitizeClientError } from '../_shared/auth.ts';
import { requireAdminUser } from '../_shared/trade.ts';
import {
  buildSafeCsv,
  calculateRetailPackageProfitability,
  DEFAULT_PARTNER_COST_ASSUMPTIONS,
  isRetailPartnerEligiblePackage,
  type PackageCommercialRule,
  type PartnerAgreementRecord,
  type PartnerApplicationStatus,
  type PartnerCampaignRecord,
  type PartnerCampaignStatus,
  type PartnerCommissionType,
  type PartnerCreatorStatus,
  type PartnerDiscountType,
  type PartnerLedgerStatus,
  type RetailPartnerPackageId,
} from '../_shared/partnerProgramme.ts';

interface PartnerAdminBody {
  action?:
    | 'overview'
    | 'list_applications'
    | 'review_application'
    | 'invite_creator'
    | 'list_creators'
    | 'update_creator_status'
    | 'grant_demo_credits'
    | 'save_agreement'
    | 'save_campaign'
    | 'update_ledger_status'
    | 'record_payout'
    | 'update_settings'
    | 'simulate_profitability'
    | 'export_csv';
  // Filters
  fromDate?: string;
  toDate?: string;
  creatorId?: string;
  campaignId?: string;
  platform?: string;
  packageId?: string;
  statusFilter?: string;
  // Application review & manual invite
  applicationId?: string;
  newStatus?: PartnerApplicationStatus;
  internalNotes?: string;
  fullName?: string;
  displayName?: string;
  email?: string;
  primaryPlatform?: string;
  socialUrls?: string[];
  websiteUrl?: string;
  country?: string;
  // Creator updates
  creatorStatus?: PartnerCreatorStatus;
  demoCreditsDelta?: number;
  // Commercial agreement config
  title?: string;
  summaryNotes?: string;
  attributionWindowDays?: number;
  holdingPeriodDays?: number;
  minimumPayoutPence?: number;
  firstPurchaseOnly?: boolean;
  allowRepeatPurchases?: boolean;
  vatRateBps?: number;
  defaultCommissionType?: PartnerCommissionType;
  defaultCommissionValue?: number;
  defaultDiscountType?: PartnerDiscountType;
  defaultDiscountValue?: number;
  packageRules?: Record<string, PackageCommercialRule>;
  // Campaign & Stripe sync config
  name?: string;
  referralCode?: string;
  promoCode?: string | null;
  campaignStatus?: PartnerCampaignStatus;
  eligiblePackages?: string[];
  discountType?: PartnerDiscountType;
  discountValue?: number;
  packageDiscountOverrides?: Record<string, { discountType?: PartnerDiscountType; discountValue?: number }>;
  commissionOverrides?: Record<string, { commissionType?: PartnerCommissionType; commissionValue?: number }>;
  startsAt?: string | null;
  expiresAt?: string | null;
  maxRedemptions?: number | null;
  sponsorshipSpendPence?: number;
  sponsorshipCostBasis?: 'estimated' | 'actual';
  syncToStripe?: boolean;
  notes?: string | null;
  // Ledger & payouts
  ledgerId?: string;
  ledgerStatus?: PartnerLedgerStatus;
  paymentReference?: string;
  paymentMethod?: string;
  periodStart?: string;
  periodEnd?: string;
  // Settings & simulator
  minContributionMarginBps?: number;
  estSupplierCostPerCreditPence?: number;
  estAiCostPerCreditPence?: number;
  estPaymentFeeBps?: number;
  estPaymentFeeFixedPence?: number;
  proposedPackages?: Array<{
    packageId: RetailPartnerPackageId;
    discountType: PartnerDiscountType;
    discountValue: number;
    commissionType: PartnerCommissionType;
    commissionValue: number;
  }>;
  exportKind?: 'ledger' | 'creators' | 'payouts';
}

const VALID_APP_STATUSES = new Set<PartnerApplicationStatus>([
  'submitted',
  'under_review',
  'approved',
  'rejected',
  'suspended',
  'withdrawn',
]);

async function writeAudit(
  cfg: { supabaseUrl: string; serviceKey: string },
  actorUserId: string,
  entityType: string,
  entityId: string,
  action: string,
  details: Record<string, unknown>,
) {
  await fetch(`${cfg.supabaseUrl}/rest/v1/partner_audit_log`, {
    method: 'POST',
    headers: {
      apikey: cfg.serviceKey,
      Authorization: `Bearer ${cfg.serviceKey}`,
      'Content-Type': 'application/json',
      Prefer: 'return=minimal',
    },
    body: JSON.stringify({
      actor_user_id: actorUserId,
      actor_role: 'admin',
      entity_type: entityType,
      entity_id: entityId,
      action,
      details,
    }),
  }).catch(() => {});
}

async function syncCampaignDiscountToStripe(params: {
  campaignName: string;
  promoCode: string;
  discountType: PartnerDiscountType;
  discountValue: number;
  maxRedemptions?: number | null;
  expiresAt?: string | null;
  creatorId: string;
}): Promise<{ couponId: string; promotionCodeId: string } | { error: string }> {
  const stripeSecret = Deno.env.get('STRIPE_SECRET_KEY')?.trim();
  if (!stripeSecret) {
    return { error: 'STRIPE_SECRET_KEY is not configured in Edge Function secrets.' };
  }
  if (params.discountType === 'none' || params.discountValue <= 0) {
    return { error: 'Set a positive fixed or percentage discount before syncing to Stripe.' };
  }

  const couponForm = new URLSearchParams();
  couponForm.set('name', `Car AI Partner: ${params.campaignName}`.slice(0, 40));
  couponForm.set('duration', 'once');
  couponForm.set('metadata[context]', 'retail_partner');
  couponForm.set('metadata[creator_id]', params.creatorId);
  if (params.discountType === 'percent_bps') {
    couponForm.set('percent_off', String(Math.min(100, Number((params.discountValue / 100).toFixed(2)))));
  } else {
    couponForm.set('amount_off', String(Math.round(params.discountValue)));
    couponForm.set('currency', 'gbp');
  }

  const couponRes = await fetch('https://api.stripe.com/v1/coupons', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${stripeSecret}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: couponForm.toString(),
  });
  const couponJson = (await couponRes.json().catch(() => null)) as {
    id?: string;
    error?: { message?: string };
  } | null;
  if (!couponRes.ok || !couponJson?.id) {
    return {
      error: sanitizeClientError(couponJson?.error?.message, 'Failed to create Stripe coupon.'),
    };
  }

  const promoForm = new URLSearchParams();
  promoForm.set('coupon', couponJson.id);
  promoForm.set('code', params.promoCode);
  promoForm.set('active', 'true');
  promoForm.set('metadata[context]', 'retail_partner');
  promoForm.set('metadata[creator_id]', params.creatorId);
  if (typeof params.maxRedemptions === 'number' && params.maxRedemptions > 0) {
    promoForm.set('max_redemptions', String(params.maxRedemptions));
  }
  if (params.expiresAt) {
    const expSec = Math.floor(Date.parse(params.expiresAt) / 1000);
    if (Number.isFinite(expSec) && expSec > Math.floor(Date.now() / 1000)) {
      promoForm.set('expires_at', String(expSec));
    }
  }

  const promoRes = await fetch('https://api.stripe.com/v1/promotion_codes', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${stripeSecret}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: promoForm.toString(),
  });
  const promoJson = (await promoRes.json().catch(() => null)) as {
    id?: string;
    error?: { message?: string };
  } | null;
  if (!promoRes.ok || !promoJson?.id) {
    return {
      error: sanitizeClientError(
        promoJson?.error?.message,
        'Coupon created, but Stripe Promotion Code sync failed.',
      ),
    };
  }

  return { couponId: couponJson.id, promotionCodeId: promoJson.id };
}

Deno.serve(async (req: Request): Promise<Response> => {
  const preflight = handleCorsPreflight(req);
  if (preflight) return preflight;

  if (req.method !== 'POST') {
    return errorResponse('Method not allowed. Use POST.', 405, undefined, req);
  }

  const admin = await requireAdminUser(req);
  if (!admin.ok) return errorResponse(admin.message, admin.status, undefined, req);

  const cfg = getSupabaseServerConfig();
  if (!cfg?.serviceKey) {
    return errorResponse('Database configuration unavailable.', 503, undefined, req);
  }

  let body: PartnerAdminBody = {};
  try {
    body = (await req.json()) as PartnerAdminBody;
  } catch {
    body = {};
  }

  const headers = {
    apikey: cfg.serviceKey,
    Authorization: `Bearer ${cfg.serviceKey}`,
    'Content-Type': 'application/json',
  };

  // Load singleton settings helper
  const loadSettings = async () => {
    const res = await fetch(`${cfg.supabaseUrl}/rest/v1/partner_programme_settings?id=eq.1&limit=1`, {
      headers,
    });
    const rows = res.ok ? ((await res.json().catch(() => [])) as Array<Record<string, number>>) : [];
    const s = rows[0];
    return {
      minContributionMarginBps:
        s?.min_contribution_margin_bps ?? DEFAULT_PARTNER_COST_ASSUMPTIONS.minContributionMarginBps,
      vatRateBps: s?.default_vat_rate_bps ?? DEFAULT_PARTNER_COST_ASSUMPTIONS.vatRateBps,
      holdingPeriodDays: s?.default_holding_period_days ?? 14,
      minimumPayoutPence: s?.default_minimum_payout_pence ?? 2500,
      attributionWindowDays: s?.default_attribution_window_days ?? 30,
      supplierCostPerCreditPence:
        s?.est_supplier_cost_per_credit_pence ??
        DEFAULT_PARTNER_COST_ASSUMPTIONS.supplierCostPerCreditPence,
      aiCostPerCreditPence:
        s?.est_ai_cost_per_credit_pence ?? DEFAULT_PARTNER_COST_ASSUMPTIONS.aiCostPerCreditPence,
      paymentFeeBps: s?.est_payment_fee_bps ?? DEFAULT_PARTNER_COST_ASSUMPTIONS.paymentFeeBps,
      paymentFeeFixedPence:
        s?.est_payment_fee_fixed_pence ?? DEFAULT_PARTNER_COST_ASSUMPTIONS.paymentFeeFixedPence,
    };
  };

  // =========================================================================
  // 1. Applications List & Review
  // =========================================================================
  if (body.action === 'list_applications') {
    const filter =
      body.statusFilter && VALID_APP_STATUSES.has(body.statusFilter as PartnerApplicationStatus)
        ? `&status=eq.${encodeURIComponent(body.statusFilter)}`
        : '';
    const res = await fetch(
      `${cfg.supabaseUrl}/rest/v1/partner_applications?order=created_at.desc&limit=200${filter}`,
      { headers },
    );
    const applications = res.ok ? await res.json().catch(() => []) : [];
    return jsonResponse({ success: true, applications }, 200, req);
  }

  if (body.action === 'review_application') {
    const appId = (body.applicationId ?? '').trim();
    const newStatus = body.newStatus;
    if (!appId || !newStatus || !VALID_APP_STATUSES.has(newStatus)) {
      return errorResponse('Provide valid applicationId and newStatus.', 400, undefined, req);
    }

    const appRes = await fetch(
      `${cfg.supabaseUrl}/rest/v1/partner_applications?id=eq.${encodeURIComponent(appId)}&limit=1`,
      { headers },
    );
    const apps = appRes.ok ? ((await appRes.json().catch(() => [])) as Array<Record<string, unknown>>) : [];
    const app = apps[0];
    if (!app) return errorResponse('Application not found.', 404, undefined, req);

    const nowIso = new Date().toISOString();
    await fetch(`${cfg.supabaseUrl}/rest/v1/partner_applications?id=eq.${encodeURIComponent(appId)}`, {
      method: 'PATCH',
      headers: { ...headers, Prefer: 'return=minimal' },
      body: JSON.stringify({
        status: newStatus,
        internal_notes: body.internalNotes ?? app.internal_notes ?? null,
        reviewed_by_user_id: admin.user.id,
        reviewed_at: nowIso,
        updated_at: nowIso,
      }),
    });

    let createdCreatorId: string | null = null;
    if (newStatus === 'approved') {
      // Create creator account in `pending_agreement` status (must accept commercial terms before codes activate!)
      const existingRes = await fetch(
        `${cfg.supabaseUrl}/rest/v1/partner_creators?application_id=eq.${encodeURIComponent(appId)}&limit=1`,
        { headers },
      );
      const existing = existingRes.ok
        ? ((await existingRes.json().catch(() => [])) as Array<{ id: string }>)
        : [];
      if (existing[0]) {
        createdCreatorId = existing[0].id;
      } else {
        const createRes = await fetch(`${cfg.supabaseUrl}/rest/v1/partner_creators`, {
          method: 'POST',
          headers: { ...headers, Prefer: 'return=representation' },
          body: JSON.stringify({
            application_id: appId,
            user_id: typeof app.applicant_user_id === 'string' ? app.applicant_user_id : null,
            full_name: String(app.full_name ?? ''),
            display_name: String(app.creator_name ?? ''),
            email: String(app.email ?? '').toLowerCase(),
            primary_platform: String(app.primary_platform ?? 'YouTube'),
            social_urls: Array.isArray(app.social_urls) ? app.social_urls : [],
            website_url: typeof app.website_url === 'string' ? app.website_url : null,
            country: String(app.country ?? 'United Kingdom'),
            status: 'pending_agreement',
            internal_notes: body.internalNotes ?? null,
            created_by_user_id: admin.user.id,
          }),
        });
        const created = createRes.ok
          ? ((await createRes.json().catch(() => [])) as Array<{ id: string }>)
          : [];
        createdCreatorId = created[0]?.id ?? null;
      }
    }

    await writeAudit(cfg, admin.user.id, 'partner_application', appId, `status_${newStatus}`, {
      previousStatus: app.status,
      newStatus,
      createdCreatorId,
      internalNotes: body.internalNotes ?? null,
    });

    return jsonResponse({ success: true, applicationId: appId, status: newStatus, creatorId: createdCreatorId }, 200, req);
  }

  // Manual creator invitation (bypasses public form while keeping full audit trail & pending_agreement gate)
  if (body.action === 'invite_creator') {
    const fullName = (body.fullName ?? '').trim();
    const displayName = (body.displayName ?? fullName).trim();
    const email = (body.email ?? '').trim().toLowerCase();
    const primaryPlatform = (body.primaryPlatform ?? 'YouTube').trim();

    if (fullName.length < 2 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return errorResponse('Provide valid fullName and email to invite a creator.', 400, undefined, req);
    }

    const createRes = await fetch(`${cfg.supabaseUrl}/rest/v1/partner_creators`, {
      method: 'POST',
      headers: { ...headers, Prefer: 'return=representation' },
      body: JSON.stringify({
        full_name: fullName,
        display_name: displayName,
        email,
        primary_platform: primaryPlatform,
        social_urls: Array.isArray(body.socialUrls) ? body.socialUrls.slice(0, 6) : [],
        website_url: body.websiteUrl?.trim() || null,
        country: body.country?.trim() || 'United Kingdom',
        status: 'pending_agreement',
        internal_notes: body.internalNotes ?? 'Manually invited by administrator',
        created_by_user_id: admin.user.id,
      }),
    });

    if (!createRes.ok) {
      return errorResponse('Could not create invited creator profile.', 500, undefined, req);
    }
    const rows = (await createRes.json().catch(() => [])) as Array<{ id: string }>;
    const creatorId = rows[0]?.id ?? '';

    await writeAudit(cfg, admin.user.id, 'partner_creator', creatorId, 'creator_invited', {
      displayName,
      email,
      primaryPlatform,
    });

    return jsonResponse({ success: true, creatorId }, 200, req);
  }

  // =========================================================================
  // 2. Creators, Commercial Agreements, Demo Credits & Campaigns
  // =========================================================================
  if (body.action === 'list_creators') {
    const [creatorsRes, agreementsRes, campaignsRes] = await Promise.all([
      fetch(`${cfg.supabaseUrl}/rest/v1/partner_creators?order=created_at.desc&limit=200`, { headers }),
      fetch(`${cfg.supabaseUrl}/rest/v1/partner_agreements?order=version.desc&limit=500`, { headers }),
      fetch(`${cfg.supabaseUrl}/rest/v1/partner_campaigns?order=created_at.desc&limit=500`, { headers }),
    ]);

    return jsonResponse(
      {
        success: true,
        creators: creatorsRes.ok ? await creatorsRes.json().catch(() => []) : [],
        agreements: agreementsRes.ok ? await agreementsRes.json().catch(() => []) : [],
        campaigns: campaignsRes.ok ? await campaignsRes.json().catch(() => []) : [],
      },
      200,
      req,
    );
  }

  if (body.action === 'update_creator_status') {
    const creatorId = (body.creatorId ?? '').trim();
    const status = body.creatorStatus;
    if (!creatorId || !status || !['pending_agreement', 'active', 'suspended', 'withdrawn'].includes(status)) {
      return errorResponse('Provide valid creatorId and creatorStatus.', 400, undefined, req);
    }
    await fetch(`${cfg.supabaseUrl}/rest/v1/partner_creators?id=eq.${encodeURIComponent(creatorId)}`, {
      method: 'PATCH',
      headers: { ...headers, Prefer: 'return=minimal' },
      body: JSON.stringify({ status, updated_at: new Date().toISOString() }),
    });
    await writeAudit(cfg, admin.user.id, 'partner_creator', creatorId, `creator_status_${status}`, { status });
    return jsonResponse({ success: true }, 200, req);
  }

  if (body.action === 'grant_demo_credits') {
    const creatorId = (body.creatorId ?? '').trim();
    const delta = Math.trunc(Number(body.demoCreditsDelta ?? 0));
    if (!creatorId || !Number.isFinite(delta) || delta < 1 || delta > 50) {
      return errorResponse('Provide creatorId and demoCreditsDelta between 1 and 50.', 400, undefined, req);
    }
    const cRes = await fetch(
      `${cfg.supabaseUrl}/rest/v1/partner_creators?id=eq.${encodeURIComponent(creatorId)}&select=demo_report_credits&limit=1`,
      { headers },
    );
    const rows = cRes.ok ? ((await cRes.json().catch(() => [])) as Array<{ demo_report_credits: number }>) : [];
    if (!rows[0]) return errorResponse('Creator not found.', 404, undefined, req);
    const nextCredits = (rows[0].demo_report_credits ?? 0) + delta;

    await fetch(`${cfg.supabaseUrl}/rest/v1/partner_creators?id=eq.${encodeURIComponent(creatorId)}`, {
      method: 'PATCH',
      headers: { ...headers, Prefer: 'return=minimal' },
      body: JSON.stringify({ demo_report_credits: nextCredits, updated_at: new Date().toISOString() }),
    });
    await writeAudit(cfg, admin.user.id, 'partner_creator', creatorId, 'demo_credits_granted', {
      delta,
      newBalance: nextCredits,
    });
    return jsonResponse({ success: true, demoReportCredits: nextCredits }, 200, req);
  }

  if (body.action === 'save_agreement') {
    const creatorId = (body.creatorId ?? '').trim();
    if (!creatorId) return errorResponse('creatorId is required.', 400, undefined, req);

    // Strip any non-retail package keys from packageRules
    const cleanPackageRules: Record<string, PackageCommercialRule> = {};
    for (const [pkgId, rule] of Object.entries(body.packageRules ?? {})) {
      if (isRetailPartnerEligiblePackage(pkgId, 'retail')) {
        cleanPackageRules[pkgId] = rule;
      }
    }

    const latestRes = await fetch(
      `${cfg.supabaseUrl}/rest/v1/partner_agreements?creator_id=eq.${encodeURIComponent(creatorId)}&select=version&order=version.desc&limit=1`,
      { headers },
    );
    const latest = latestRes.ok ? ((await latestRes.json().catch(() => [])) as Array<{ version: number }>) : [];
    const nextVersion = (latest[0]?.version ?? 0) + 1;

    // Revoke any older unaccepted drafts/pending agreements before creating new pending version
    await fetch(
      `${cfg.supabaseUrl}/rest/v1/partner_agreements?creator_id=eq.${encodeURIComponent(creatorId)}&status=eq.pending_acceptance`,
      {
        method: 'PATCH',
        headers: { ...headers, Prefer: 'return=minimal' },
        body: JSON.stringify({ status: 'revoked', updated_at: new Date().toISOString() }),
      },
    );

    const settings = await loadSettings();
    const createRes = await fetch(`${cfg.supabaseUrl}/rest/v1/partner_agreements`, {
      method: 'POST',
      headers: { ...headers, Prefer: 'return=representation' },
      body: JSON.stringify({
        creator_id: creatorId,
        version: nextVersion,
        status: 'pending_acceptance',
        title: (body.title ?? `Car AI Retail Partner Agreement v${nextVersion}`).trim(),
        summary_notes: body.summaryNotes?.trim() || null,
        attribution_window_days: Math.max(1, Math.min(365, Math.round(body.attributionWindowDays ?? settings.attributionWindowDays))),
        holding_period_days: Math.max(0, Math.min(180, Math.round(body.holdingPeriodDays ?? settings.holdingPeriodDays))),
        minimum_payout_pence: Math.max(0, Math.round(body.minimumPayoutPence ?? settings.minimumPayoutPence)),
        first_purchase_only: Boolean(body.firstPurchaseOnly),
        allow_repeat_purchases: body.allowRepeatPurchases !== false,
        vat_rate_bps: Math.max(0, Math.min(3000, Math.round(body.vatRateBps ?? settings.vatRateBps))),
        default_commission_type: body.defaultCommissionType ?? 'fixed_per_package',
        default_commission_value: Math.max(0, Math.round(body.defaultCommissionValue ?? 0)),
        default_discount_type: body.defaultDiscountType ?? 'none',
        default_discount_value: Math.max(0, Math.round(body.defaultDiscountValue ?? 0)),
        package_rules: cleanPackageRules,
        created_by_user_id: admin.user.id,
      }),
    });

    if (!createRes.ok) {
      return errorResponse('Failed to save commercial agreement.', 500, undefined, req);
    }
    const created = (await createRes.json().catch(() => [])) as PartnerAgreementRecord[];
    const agreement = created[0];

    await writeAudit(cfg, admin.user.id, 'partner_agreement', agreement?.id ?? creatorId, 'agreement_issued', {
      creatorId,
      version: nextVersion,
      defaultCommissionType: body.defaultCommissionType,
      defaultCommissionValue: body.defaultCommissionValue,
      packageRules: cleanPackageRules,
    });

    return jsonResponse({ success: true, agreement }, 200, req);
  }

  if (body.action === 'save_campaign') {
    const creatorId = (body.creatorId ?? '').trim();
    const name = (body.name ?? '').trim();
    const referralCode = (body.referralCode ?? '').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 32);
    const promoCode = body.promoCode
      ? body.promoCode.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 32)
      : null;

    if (!creatorId || name.length < 2 || referralCode.length < 2) {
      return errorResponse('Provide creatorId, campaign name, and referralCode (min 2 chars).', 400, undefined, req);
    }

    // Strictly enforce retail-only package eligibility
    const eligiblePackages = (body.eligiblePackages ?? ['single_check', 'bundle_2', 'bundle_3']).filter((p) =>
      isRetailPartnerEligiblePackage(p, 'retail'),
    );
    if (eligiblePackages.length === 0) {
      return errorResponse('Select at least one eligible retail report package.', 400, undefined, req);
    }

    const discountType: PartnerDiscountType = body.discountType ?? 'none';
    const discountValue = Math.max(0, Math.round(body.discountValue ?? 0));

    let stripeCouponId: string | null = null;
    let stripePromotionCodeId: string | null = null;
    let stripeSyncNote: string | null = null;

    if (body.syncToStripe && promoCode && discountType !== 'none' && discountValue > 0) {
      const synced = await syncCampaignDiscountToStripe({
        campaignName: name,
        promoCode,
        discountType,
        discountValue,
        maxRedemptions: body.maxRedemptions,
        expiresAt: body.expiresAt,
        creatorId,
      });
      if ('error' in synced) {
        stripeSyncNote = synced.error;
      } else {
        stripeCouponId = synced.couponId;
        stripePromotionCodeId = synced.promotionCodeId;
      }
    }

    const payload: Record<string, unknown> = {
      creator_id: creatorId,
      name,
      referral_code: referralCode,
      promo_code: promoCode,
      status: body.campaignStatus ?? 'active',
      eligible_packages: eligiblePackages,
      discount_type: discountType,
      discount_value: discountValue,
      package_discount_overrides: body.packageDiscountOverrides ?? {},
      commission_overrides: body.commissionOverrides ?? {},
      starts_at: body.startsAt || null,
      expires_at: body.expiresAt || null,
      max_redemptions:
        typeof body.maxRedemptions === 'number' && body.maxRedemptions > 0
          ? Math.round(body.maxRedemptions)
          : null,
      first_purchase_only: Boolean(body.firstPurchaseOnly),
      sponsorship_spend_pence: Math.max(0, Math.round(body.sponsorshipSpendPence ?? 0)),
      sponsorship_cost_basis: body.sponsorshipCostBasis === 'estimated' ? 'estimated' : 'actual',
      notes: body.notes ?? null,
      updated_at: new Date().toISOString(),
    };
    if (stripeCouponId) payload.stripe_coupon_id = stripeCouponId;
    if (stripePromotionCodeId) payload.stripe_promotion_code_id = stripePromotionCodeId;

    let res: Response;
    if (body.campaignId) {
      res = await fetch(
        `${cfg.supabaseUrl}/rest/v1/partner_campaigns?id=eq.${encodeURIComponent(body.campaignId)}`,
        {
          method: 'PATCH',
          headers: { ...headers, Prefer: 'return=representation' },
          body: JSON.stringify(payload),
        },
      );
    } else {
      payload.created_by_user_id = admin.user.id;
      res = await fetch(`${cfg.supabaseUrl}/rest/v1/partner_campaigns`, {
        method: 'POST',
        headers: { ...headers, Prefer: 'return=representation' },
        body: JSON.stringify(payload),
      });
    }

    if (!res.ok) {
      return errorResponse(
        'Could not save campaign (check that referralCode and promoCode are unique).',
        409,
        undefined,
        req,
      );
    }

    const saved = (await res.json().catch(() => [])) as PartnerCampaignRecord[];
    await writeAudit(
      cfg,
      admin.user.id,
      'partner_campaign',
      saved[0]?.id ?? referralCode,
      body.campaignId ? 'campaign_updated' : 'campaign_created',
      { referralCode, promoCode, status: payload.status, stripeCouponId, stripePromotionCodeId },
    );

    return jsonResponse({ success: true, campaign: saved[0], stripeSyncNote }, 200, req);
  }

  // =========================================================================
  // 3. Commission Ledger Moderation & Manual Payout Settlement
  // =========================================================================
  if (body.action === 'update_ledger_status') {
    const ledgerId = (body.ledgerId ?? '').trim();
    const ledgerStatus = body.ledgerStatus;
    if (
      !ledgerId ||
      !ledgerStatus ||
      !['pending', 'approved', 'payable', 'paid', 'reversed', 'disputed'].includes(ledgerStatus)
    ) {
      return errorResponse('Provide valid ledgerId and ledgerStatus.', 400, undefined, req);
    }

    const patch: Record<string, unknown> = {
      status: ledgerStatus,
      updated_at: new Date().toISOString(),
    };
    if (ledgerStatus === 'reversed' || ledgerStatus === 'disputed') {
      patch.commission_pence = 0;
    }

    await fetch(`${cfg.supabaseUrl}/rest/v1/partner_commission_ledger?id=eq.${encodeURIComponent(ledgerId)}`, {
      method: 'PATCH',
      headers: { ...headers, Prefer: 'return=minimal' },
      body: JSON.stringify(patch),
    });

    await writeAudit(cfg, admin.user.id, 'partner_commission_ledger', ledgerId, `ledger_${ledgerStatus}`, {
      ledgerStatus,
    });
    return jsonResponse({ success: true }, 200, req);
  }

  if (body.action === 'record_payout') {
    const creatorId = (body.creatorId ?? '').trim();
    if (!creatorId) return errorResponse('creatorId is required.', 400, undefined, req);

    // Collect all eligible payable (or matured approved) ledger entries for this creator
    const ledRes = await fetch(
      `${cfg.supabaseUrl}/rest/v1/partner_commission_ledger?creator_id=eq.${encodeURIComponent(creatorId)}&status=in.(approved,payable)&payout_id=is.null&limit=500`,
      { headers },
    );
    const eligibleRows = ledRes.ok
      ? ((await ledRes.json().catch(() => [])) as Array<{
          id: string;
          commission_pence: number;
          status: string;
          payable_after: string;
          created_at: string;
        }>)
      : [];

    const nowMs = Date.now();
    const matured = eligibleRows.filter(
      (r) => r.status === 'payable' || Date.parse(r.payable_after) <= nowMs,
    );
    if (matured.length === 0) {
      return errorResponse('No matured payable commission entries found for this creator.', 400, undefined, req);
    }

    const totalPence = matured.reduce((acc, r) => acc + r.commission_pence, 0);
    const statementNumber = `CAI-STMT-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${Math.floor(1000 + Math.random() * 9000)}`;
    const periodStart = body.periodStart || matured[matured.length - 1]!.created_at;
    const periodEnd = body.periodEnd || new Date().toISOString();

    const payRes = await fetch(`${cfg.supabaseUrl}/rest/v1/partner_payouts`, {
      method: 'POST',
      headers: { ...headers, Prefer: 'return=representation' },
      body: JSON.stringify({
        creator_id: creatorId,
        statement_number: statementNumber,
        period_start: periodStart,
        period_end: periodEnd,
        currency: 'gbp',
        total_commission_pence: totalPence,
        ledger_count: matured.length,
        status: 'paid',
        payment_reference: (body.paymentReference ?? '').trim() || null,
        payment_method: (body.paymentMethod ?? 'bank_transfer').trim(),
        paid_at: new Date().toISOString(),
        notes: body.notes ?? null,
        created_by_user_id: admin.user.id,
      }),
    });

    if (!payRes.ok) {
      return errorResponse('Failed to create settlement statement.', 500, undefined, req);
    }
    const createdPayouts = (await payRes.json().catch(() => [])) as Array<{ id: string }>;
    const payoutId = createdPayouts[0]?.id;

    // Mark all settled ledger entries as `paid`
    const idList = matured.map((r) => r.id).join(',');
    await fetch(
      `${cfg.supabaseUrl}/rest/v1/partner_commission_ledger?id=in.(${idList})`,
      {
        method: 'PATCH',
        headers: { ...headers, Prefer: 'return=minimal' },
        body: JSON.stringify({
          status: 'paid',
          payout_id: payoutId,
          updated_at: new Date().toISOString(),
        }),
      },
    );

    await writeAudit(cfg, admin.user.id, 'partner_payout', payoutId ?? statementNumber, 'payout_recorded', {
      creatorId,
      statementNumber,
      totalPence,
      ledgerCount: matured.length,
      paymentReference: body.paymentReference ?? null,
    });

    return jsonResponse(
      {
        success: true,
        payoutId,
        statementNumber,
        totalCommissionPence: totalPence,
        ledgerCount: matured.length,
      },
      200,
      req,
    );
  }

  // =========================================================================
  // 4. Settings & Profitability Margin Simulator
  // =========================================================================
  if (body.action === 'update_settings') {
    const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
    if (typeof body.minContributionMarginBps === 'number') {
      patch.min_contribution_margin_bps = Math.max(0, Math.min(9500, Math.round(body.minContributionMarginBps)));
    }
    if (typeof body.vatRateBps === 'number') {
      patch.default_vat_rate_bps = Math.max(0, Math.min(3000, Math.round(body.vatRateBps)));
    }
    if (typeof body.holdingPeriodDays === 'number') {
      patch.default_holding_period_days = Math.max(0, Math.min(180, Math.round(body.holdingPeriodDays)));
    }
    if (typeof body.minimumPayoutPence === 'number') {
      patch.default_minimum_payout_pence = Math.max(0, Math.round(body.minimumPayoutPence));
    }
    if (typeof body.estSupplierCostPerCreditPence === 'number') {
      patch.est_supplier_cost_per_credit_pence = Math.max(0, Math.round(body.estSupplierCostPerCreditPence));
    }
    if (typeof body.estAiCostPerCreditPence === 'number') {
      patch.est_ai_cost_per_credit_pence = Math.max(0, Math.round(body.estAiCostPerCreditPence));
    }
    if (typeof body.estPaymentFeeBps === 'number') {
      patch.est_payment_fee_bps = Math.max(0, Math.min(1000, Math.round(body.estPaymentFeeBps)));
    }
    if (typeof body.estPaymentFeeFixedPence === 'number') {
      patch.est_payment_fee_fixed_pence = Math.max(0, Math.round(body.estPaymentFeeFixedPence));
    }

    await fetch(`${cfg.supabaseUrl}/rest/v1/partner_programme_settings?id=eq.1`, {
      method: 'PATCH',
      headers: { ...headers, Prefer: 'return=minimal' },
      body: JSON.stringify(patch),
    });
    await writeAudit(cfg, admin.user.id, 'partner_programme_settings', '1', 'settings_updated', patch);
    return jsonResponse({ success: true, settings: await loadSettings() }, 200, req);
  }

  if (body.action === 'simulate_profitability') {
    const settings = await loadSettings();
    const proposals = body.proposedPackages ?? [];
    const results = proposals
      .filter((p) => isRetailPartnerEligiblePackage(p.packageId, 'retail'))
      .map((p) =>
        calculateRetailPackageProfitability({
          packageId: p.packageId,
          discountType: p.discountType,
          discountValue: p.discountValue,
          commissionType: p.commissionType,
          commissionValue: p.commissionValue,
          assumptions: settings,
        }),
      );
    return jsonResponse({ success: true, settings, results }, 200, req);
  }

  // =========================================================================
  // 5. Consolidated Marketing Analytics, Funnel & CSV Export
  // =========================================================================
  if (body.action === 'overview' || body.action === 'export_csv') {
    const settings = await loadSettings();

    const dateFilters: string[] = [];
    if (body.fromDate) dateFilters.push(`created_at=gte.${encodeURIComponent(body.fromDate)}`);
    if (body.toDate) dateFilters.push(`created_at=lte.${encodeURIComponent(body.toDate)}`);
    const dateQuery = dateFilters.length ? `&${dateFilters.join('&')}` : '';

    const [creatorsRes, campaignsRes, appsRes, funnelRes, ledgerRes, payoutsRes] = await Promise.all([
      fetch(`${cfg.supabaseUrl}/rest/v1/partner_creators?limit=500`, { headers }),
      fetch(`${cfg.supabaseUrl}/rest/v1/partner_campaigns?limit=500`, { headers }),
      fetch(`${cfg.supabaseUrl}/rest/v1/partner_applications?select=id,status&limit=500`, { headers }),
      fetch(
        `${cfg.supabaseUrl}/rest/v1/partner_funnel_events?select=creator_id,campaign_id,event_type,package_id,platform,created_at&limit=10000${dateQuery}`,
        { headers },
      ),
      fetch(
        `${cfg.supabaseUrl}/rest/v1/partner_commission_ledger?order=created_at.desc&limit=5000${dateQuery}`,
        { headers },
      ),
      fetch(`${cfg.supabaseUrl}/rest/v1/partner_payouts?order=created_at.desc&limit=500`, { headers }),
    ]);

    const creators = (creatorsRes.ok ? await creatorsRes.json().catch(() => []) : []) as Array<{
      id: string;
      display_name: string;
      primary_platform: string;
      status: string;
    }>;
    const campaigns = (campaignsRes.ok ? await campaignsRes.json().catch(() => []) : []) as PartnerCampaignRecord[];
    const applications = (appsRes.ok ? await appsRes.json().catch(() => []) : []) as Array<{ status: string }>;
    const funnelEvents = (funnelRes.ok ? await funnelRes.json().catch(() => []) : []) as Array<{
      creator_id: string | null;
      campaign_id: string | null;
      event_type: string;
      package_id: string | null;
      platform: string | null;
    }>;
    const ledger = (ledgerRes.ok ? await ledgerRes.json().catch(() => []) : []) as Array<{
      id: string;
      billing_event_id: string;
      creator_id: string;
      campaign_id: string | null;
      agreement_version: number;
      buyer_user_id: string | null;
      package_id: string;
      report_credits_sold: number;
      attribution_source: string;
      promo_code_used: string | null;
      gross_amount_pence: number;
      discount_pence: number;
      net_paid_pence: number;
      refunded_amount_pence: number;
      vat_pence: number;
      net_ex_vat_pence: number;
      commission_type: string;
      commission_rate_value: number;
      commission_pence: number;
      supplier_cost_pence: number;
      ai_cost_pence: number;
      payment_fee_pence: number;
      cost_basis: 'estimated' | 'actual';
      status: PartnerLedgerStatus;
      payable_after: string;
      created_at: string;
    }>;
    const payouts = (payoutsRes.ok ? await payoutsRes.json().catch(() => []) : []) as Array<Record<string, unknown>>;

    const creatorById = new Map(creators.map((c) => [c.id, c]));
    const campaignById = new Map(campaigns.map((c) => [c.id, c]));

    // Apply optional filters
    const filteredLedger = ledger.filter((row) => {
      if (body.creatorId && row.creator_id !== body.creatorId) return false;
      if (body.campaignId && row.campaign_id !== body.campaignId) return false;
      if (body.packageId && row.package_id !== body.packageId) return false;
      if (body.platform) {
        const plat = creatorById.get(row.creator_id)?.primary_platform ?? '';
        if (plat.toLowerCase() !== body.platform.toLowerCase()) return false;
      }
      return true;
    });

    const filteredFunnel = funnelEvents.filter((ev) => {
      if (body.creatorId && ev.creator_id !== body.creatorId) return false;
      if (body.campaignId && ev.campaign_id !== body.campaignId) return false;
      if (body.packageId && ev.package_id && ev.package_id !== body.packageId) return false;
      if (body.platform && (ev.platform ?? '').toLowerCase() !== body.platform.toLowerCase()) return false;
      return true;
    });

    if (body.action === 'export_csv') {
      const kind = body.exportKind ?? 'ledger';
      let csv = '';
      if (kind === 'payouts') {
        csv = buildSafeCsv(
          ['Statement', 'Creator', 'Period Start', 'Period End', 'Sales', 'Total GBP', 'Status', 'Payment Ref', 'Paid At'],
          payouts.map((p) => [
            String(p.statement_number ?? ''),
            creatorById.get(String(p.creator_id ?? ''))?.display_name ?? String(p.creator_id ?? ''),
            String(p.period_start ?? ''),
            String(p.period_end ?? ''),
            Number(p.ledger_count ?? 0),
            (Number(p.total_commission_pence ?? 0) / 100).toFixed(2),
            String(p.status ?? ''),
            String(p.payment_reference ?? ''),
            String(p.paid_at ?? ''),
          ]),
        );
      } else {
        csv = buildSafeCsv(
          [
            'Date', 'Creator', 'Platform', 'Campaign', 'Package', 'Credits', 'Promo Code',
            'Gross GBP', 'Discount GBP', 'Net Ex-VAT GBP', 'Refunded GBP', 'Commission Type',
            'Commission GBP', 'Supplier Cost GBP', 'AI Cost GBP', 'Payment Fee GBP',
            'Cost Basis', 'Status',
          ],
          filteredLedger.map((r) => [
            r.created_at,
            creatorById.get(r.creator_id)?.display_name ?? r.creator_id,
            creatorById.get(r.creator_id)?.primary_platform ?? '',
            r.campaign_id ? campaignById.get(r.campaign_id)?.name ?? '' : '',
            r.package_id,
            r.report_credits_sold,
            r.promo_code_used ?? '',
            (r.gross_amount_pence / 100).toFixed(2),
            (r.discount_pence / 100).toFixed(2),
            (r.net_ex_vat_pence / 100).toFixed(2),
            (r.refunded_amount_pence / 100).toFixed(2),
            r.commission_type,
            (r.commission_pence / 100).toFixed(2),
            (r.supplier_cost_pence / 100).toFixed(2),
            (r.ai_cost_pence / 100).toFixed(2),
            (r.payment_fee_pence / 100).toFixed(2),
            r.cost_basis,
            r.status,
          ]),
        );
      }
      return jsonResponse({ success: true, filename: `car-ai-partners-${kind}.csv`, csv }, 200, req);
    }

    // Aggregate funnel
    const funnel = {
      visits: 0,
      freeChecks: 0,
      registrations: 0,
      checkoutsStarted: 0,
      purchasesCompleted: 0,
      reportsDelivered: 0,
    };
    for (const ev of filteredFunnel) {
      if (ev.event_type === 'visit') funnel.visits += 1;
      else if (ev.event_type === 'free_check') funnel.freeChecks += 1;
      else if (ev.event_type === 'registration') funnel.registrations += 1;
      else if (ev.event_type === 'checkout_started') funnel.checkoutsStarted += 1;
      else if (ev.event_type === 'purchase_completed') funnel.purchasesCompleted += 1;
      else if (ev.event_type === 'report_delivered') funnel.reportsDelivered += 1;
    }

    // Aggregate financials & breakdowns
    let grossRevenuePence = 0;
    let totalDiscountsPence = 0;
    let netExVatPence = 0;
    let refundsPence = 0;
    let disputedCount = 0;
    let completedSales = 0;
    let totalCommissionPence = 0;
    let outstandingLiabilityPence = 0;
    let paidCommissionPence = 0;
    let supplierCostPence = 0;
    let aiCostPence = 0;
    let paymentFeePence = 0;
    const uniqueBuyers = new Set<string>();

    const byCreator: Record<string, { id: string; name: string; platform: string; sales: number; netExVatPence: number; commissionPence: number; contributionPence: number }> = {};
    const byPlatform: Record<string, { platform: string; visits: number; sales: number; netExVatPence: number; commissionPence: number }> = {};
    const byPackage: Record<string, { packageId: string; sales: number; credits: number; netExVatPence: number; commissionPence: number }> = {};

    for (const ev of filteredFunnel) {
      if (ev.event_type === 'visit') {
        const p = ev.platform || 'Unknown';
        byPlatform[p] ??= { platform: p, visits: 0, sales: 0, netExVatPence: 0, commissionPence: 0 };
        byPlatform[p]!.visits += 1;
      }
    }

    for (const row of filteredLedger) {
      grossRevenuePence += row.gross_amount_pence;
      totalDiscountsPence += row.discount_pence;
      refundsPence += row.refunded_amount_pence;

      if (row.status === 'disputed') {
        disputedCount += 1;
        continue;
      }
      if (row.status === 'reversed') {
        continue;
      }

      completedSales += 1;
      if (row.buyer_user_id) uniqueBuyers.add(row.buyer_user_id);

      const effectiveNetExVat = Math.max(0, row.net_ex_vat_pence - Math.round((row.refunded_amount_pence * 10_000) / (10_000 + settings.vatRateBps)));
      netExVatPence += effectiveNetExVat;
      totalCommissionPence += row.commission_pence;
      if (row.status === 'paid') paidCommissionPence += row.commission_pence;
      else outstandingLiabilityPence += row.commission_pence;

      supplierCostPence += row.supplier_cost_pence;
      aiCostPence += row.ai_cost_pence;
      paymentFeePence += row.payment_fee_pence;

      const rowContribution =
        effectiveNetExVat -
        (row.commission_pence + row.supplier_cost_pence + row.ai_cost_pence + row.payment_fee_pence);

      const c = creatorById.get(row.creator_id);
      const cName = c?.display_name ?? row.creator_id;
      const plat = c?.primary_platform ?? 'Other';

      byCreator[row.creator_id] ??= {
        id: row.creator_id,
        name: cName,
        platform: plat,
        sales: 0,
        netExVatPence: 0,
        commissionPence: 0,
        contributionPence: 0,
      };
      byCreator[row.creator_id]!.sales += 1;
      byCreator[row.creator_id]!.netExVatPence += effectiveNetExVat;
      byCreator[row.creator_id]!.commissionPence += row.commission_pence;
      byCreator[row.creator_id]!.contributionPence += rowContribution;

      byPlatform[plat] ??= { platform: plat, visits: 0, sales: 0, netExVatPence: 0, commissionPence: 0 };
      byPlatform[plat]!.sales += 1;
      byPlatform[plat]!.netExVatPence += effectiveNetExVat;
      byPlatform[plat]!.commissionPence += row.commission_pence;

      byPackage[row.package_id] ??= { packageId: row.package_id, sales: 0, credits: 0, netExVatPence: 0, commissionPence: 0 };
      byPackage[row.package_id]!.sales += 1;
      byPackage[row.package_id]!.credits += row.report_credits_sold;
      byPackage[row.package_id]!.netExVatPence += effectiveNetExVat;
      byPackage[row.package_id]!.commissionPence += row.commission_pence;
    }

    const sponsorshipSpendPence = campaigns
      .filter((c) => (!body.creatorId || c.creator_id === body.creatorId) && (!body.campaignId || c.id === body.campaignId))
      .reduce((acc, c) => acc + (c.sponsorship_spend_pence ?? 0), 0);

    const totalMarketingSpendPence = totalCommissionPence + sponsorshipSpendPence;
    const totalVariableCostsPence = supplierCostPence + aiCostPence + paymentFeePence;
    const contributionProfitPence =
      netExVatPence - totalMarketingSpendPence - totalVariableCostsPence;
    const convertedCustomers = Math.max(uniqueBuyers.size, completedSales);
    const cacPence =
      convertedCustomers > 0 ? Math.round(totalMarketingSpendPence / convertedCustomers) : 0;
    const returnOnMarketingPct =
      totalMarketingSpendPence > 0
        ? Number(((contributionProfitPence / totalMarketingSpendPence) * 100).toFixed(1))
        : null;

    return jsonResponse(
      {
        success: true,
        settings,
        counts: {
          pendingApplications: applications.filter((a) => a.status === 'submitted' || a.status === 'under_review').length,
          activeCreators: creators.filter((c) => c.status === 'active').length,
          totalCreators: creators.length,
          activeCampaigns: campaigns.filter((c) => c.status === 'active').length,
        },
        funnel: {
          ...funnel,
          visitToPurchasePct:
            funnel.visits > 0 ? Number(((completedSales / funnel.visits) * 100).toFixed(2)) : 0,
        },
        financials: {
          completedSales,
          grossRevenuePence,
          totalDiscountsPence,
          netExVatPence,
          refundsPence,
          disputedCount,
          totalCommissionPence,
          outstandingLiabilityPence,
          paidCommissionPence,
          supplierCostPence,
          aiCostPence,
          paymentFeePence,
          sponsorshipSpendPence,
          cacPence,
          contributionProfitPence,
          returnOnMarketingPct,
          costBasisNote: 'Supplier, AI, and Stripe processing costs use estimated unit costs unless overridden by actual invoice figures.',
        },
        breakdowns: {
          byCreator: Object.values(byCreator).sort((a, b) => b.netExVatPence - a.netExVatPence),
          byPlatform: Object.values(byPlatform).sort((a, b) => b.netExVatPence - a.netExVatPence),
          byPackage: Object.values(byPackage).sort((a, b) => b.netExVatPence - a.netExVatPence),
        },
        ledger: filteredLedger.slice(0, 200).map((r) => ({
          ...r,
          creatorName: creatorById.get(r.creator_id)?.display_name ?? r.creator_id,
          campaignName: r.campaign_id ? campaignById.get(r.campaign_id)?.name ?? null : null,
        })),
        payouts: payouts.slice(0, 100).map((p) => ({
          ...p,
          creatorName: creatorById.get(String(p.creator_id ?? ''))?.display_name ?? String(p.creator_id ?? ''),
        })),
      },
      200,
      req,
    );
  }

  return errorResponse('Unsupported partner-admin action.', 400, undefined, req);
});
