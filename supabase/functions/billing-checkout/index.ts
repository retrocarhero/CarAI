import { errorResponse, handleCorsPreflight, jsonResponse } from '../_shared/cors.ts';
import {
  checkUserRateLimit,
  getSupabaseServerConfig,
  logApiUsage,
  requireAuthenticatedUser,
  sanitizeClientError,
} from '../_shared/auth.ts';
import {
  CONSUMER_PLAN_SPECS,
  resolveSafeCheckoutRedirectUrl,
  type ConsumerCheckoutPlanId,
} from '../_shared/pricing.ts';
import {
  calculateRetailDiscountPence,
  evaluateCampaignEligibility,
  isRetailPartnerEligiblePackage,
  resolveDeterministicAttributionSource,
  resolveEffectiveDiscountRule,
  type PartnerAgreementRecord,
  type PartnerCampaignRecord,
  type PartnerCreatorStatus,
  type RetailPartnerPackageId,
} from '../_shared/partnerProgramme.ts';

interface CheckoutRequest {
  plan: ConsumerCheckoutPlanId;
  successUrl?: string;
  cancelUrl?: string;
  affiliateCode?: string;
  promoCode?: string;
}

interface ResolvedRetailPartnerAttribution {
  creatorId: string;
  campaignId: string;
  agreementId: string;
  agreementVersion: number;
  attributionSource: 'promo_code' | 'referral_link' | 'account_attribution';
  referralCode: string;
  promoCodeUsed: string | null;
  discountPence: number;
  stripeCouponId: string | null;
  stripePromotionCodeId: string | null;
}

async function resolveRetailPartnerAttribution(params: {
  userId: string;
  planId: ConsumerCheckoutPlanId;
  explicitPromoCode?: string;
  sessionAffiliateCode?: string;
}): Promise<{ attribution: ResolvedRetailPartnerAttribution | null; promoError?: string }> {
  // Strictly retail-only: trade_pro and any B2B products NEVER receive partner attribution or discounts
  if (!isRetailPartnerEligiblePackage(params.planId, 'retail')) {
    if (params.explicitPromoCode?.trim()) {
      return {
        attribution: null,
        promoError: 'Creator promotional codes apply to retail consumer report packages only.',
      };
    }
    return { attribution: null };
  }

  const cfg = getSupabaseServerConfig();
  if (!cfg?.serviceKey) return { attribution: null };
  const headers = {
    apikey: cfg.serviceKey,
    Authorization: `Bearer ${cfg.serviceKey}`,
    Accept: 'application/json',
  };

  // Fetch persisted account-level attribution (if within expiry window)
  let accountRefCode: string | null = null;
  const acctRes = await fetch(
    `${cfg.supabaseUrl}/rest/v1/user_referral_attributions?user_id=eq.${encodeURIComponent(params.userId)}&limit=1`,
    { headers },
  ).catch(() => null);
  if (acctRes?.ok) {
    const rows = (await acctRes.json().catch(() => [])) as Array<{
      referral_code?: string;
      expires_at?: string;
    }>;
    if (rows[0]?.referral_code && rows[0].expires_at && Date.parse(rows[0].expires_at) > Date.now()) {
      accountRefCode = rows[0].referral_code;
    }
  }

  const chosen = resolveDeterministicAttributionSource({
    explicitPromoCode: params.explicitPromoCode,
    sessionReferralCode: params.sessionAffiliateCode,
    accountReferralCode: accountRefCode,
  });

  if (!chosen.code || !chosen.source) {
    return { attribution: null };
  }

  // Lookup partner campaign by promo_code or referral_code
  const campRes = await fetch(
    `${cfg.supabaseUrl}/rest/v1/partner_campaigns?or=(promo_code.eq.${encodeURIComponent(chosen.code)},referral_code.eq.${encodeURIComponent(chosen.code)})&limit=1`,
    { headers },
  ).catch(() => null);
  const camps = campRes?.ok ? ((await campRes.json().catch(() => [])) as PartnerCampaignRecord[]) : [];
  const campaign = camps[0];

  if (!campaign) {
    if (chosen.source === 'promo_code') {
      return { attribution: null, promoError: 'Promotional code is not valid.' };
    }
    return { attribution: null };
  }

  const [creatorRes, agreementRes, priorPurchaseRes] = await Promise.all([
    fetch(
      `${cfg.supabaseUrl}/rest/v1/partner_creators?id=eq.${encodeURIComponent(campaign.creator_id)}&select=id,user_id,status&limit=1`,
      { headers },
    ),
    fetch(
      `${cfg.supabaseUrl}/rest/v1/partner_agreements?creator_id=eq.${encodeURIComponent(campaign.creator_id)}&status=eq.active&order=version.desc&limit=1`,
      { headers },
    ),
    fetch(
      `${cfg.supabaseUrl}/rest/v1/billing_events?select=event_id&user_id=eq.${encodeURIComponent(params.userId)}&event_type=in.(checkout.session.completed,checkout.session.async_payment_succeeded)&limit=1`,
      { headers },
    ),
  ]);

  const creators = creatorRes.ok
    ? ((await creatorRes.json().catch(() => [])) as Array<{
        id: string;
        user_id: string | null;
        status: PartnerCreatorStatus;
      }>)
    : [];
  const creator = creators[0];
  if (!creator) return { attribution: null };

  // Block self-referral
  if (creator.user_id && creator.user_id === params.userId) {
    if (chosen.source === 'promo_code') {
      return { attribution: null, promoError: 'Creators cannot redeem their own partner code.' };
    }
    return { attribution: null };
  }

  const agreements = agreementRes.ok
    ? ((await agreementRes.json().catch(() => [])) as PartnerAgreementRecord[])
    : [];
  const agreement = agreements[0] ?? null;

  const priorRows = priorPurchaseRes.ok ? ((await priorPurchaseRes.json().catch(() => [])) as unknown[]) : [];
  const isFirstRetailPurchase = priorRows.length === 0;

  const eligibility = evaluateCampaignEligibility({
    packageId: params.planId,
    creatorStatus: creator.status,
    agreement,
    campaign,
    isFirstRetailPurchase,
    context: 'retail',
  });

  if (!eligibility.eligible || !agreement) {
    if (chosen.source === 'promo_code') {
      return { attribution: null, promoError: eligibility.reason || 'Promotional code not eligible.' };
    }
    return { attribution: null };
  }

  const spec = CONSUMER_PLAN_SPECS[params.planId];
  const discountRule = resolveEffectiveDiscountRule({
    packageId: params.planId as RetailPartnerPackageId,
    agreement,
    campaign,
  });
  const discountPence = calculateRetailDiscountPence(
    spec.pricePence,
    discountRule.discountType,
    discountRule.discountValue,
  );

  return {
    attribution: {
      creatorId: creator.id,
      campaignId: campaign.id,
      agreementId: agreement.id,
      agreementVersion: agreement.version,
      attributionSource: chosen.source,
      referralCode: campaign.referral_code,
      promoCodeUsed: chosen.source === 'promo_code' ? chosen.code : campaign.promo_code ?? null,
      discountPence,
      stripeCouponId: campaign.stripe_coupon_id ?? null,
      stripePromotionCodeId: campaign.stripe_promotion_code_id ?? null,
    },
  };
}

/**
 * Hardened consumer Stripe Checkout session creator with Retail Partner Programme support:
 * - Authoritative server-side pricing & credit spec (`CONSUMER_PLAN_SPECS`).
 * - Strict retail-only partner attribution & server-validated discount eligibility.
 * - Prevents discount stacking (when a creator Stripe coupon/promo applies, disables manual promo input).
 * - Strict redirect origin allowlist (`resolveSafeCheckoutRedirectUrl`).
 */
Deno.serve(async (req: Request): Promise<Response> => {
  const preflight = handleCorsPreflight(req);
  if (preflight) return preflight;

  if (req.method !== 'POST') {
    return errorResponse('Method not allowed. Use POST.', 405, undefined, req);
  }

  const startedAt = Date.now();
  const auth = await requireAuthenticatedUser(req);
  if (!auth.ok) {
    return errorResponse('Sign in first to purchase a Car AI report bundle.', 401, undefined, req);
  }
  const user = auth.user;

  const withinLimit = await checkUserRateLimit(user.id, 'billing-checkout', 20, { failClosed: true });
  if (!withinLimit) {
    return errorResponse(
      'Too many checkout attempts. Please wait a few minutes before retrying.',
      429,
      undefined,
      req,
    );
  }

  let body: CheckoutRequest;
  try {
    body = (await req.json()) as CheckoutRequest;
  } catch {
    return errorResponse('Invalid JSON request body.', 400, undefined, req);
  }

  const spec = CONSUMER_PLAN_SPECS[body.plan];
  if (!spec) {
    return errorResponse(
      'Specify a valid plan ("single_check", "bundle_2", "bundle_3", "buyer_pass", "bundle_5", "bundle_10", or "trade_pro").',
      400,
      undefined,
      req,
    );
  }

  const stripeSecret = Deno.env.get('STRIPE_SECRET_KEY')?.trim();
  const priceId =
    Deno.env.get(spec.priceEnvKey)?.trim() ||
    (spec.fallbackPriceEnvKey ? Deno.env.get(spec.fallbackPriceEnvKey)?.trim() : undefined);

  if (!stripeSecret || !priceId) {
    return errorResponse(
      'Stripe Checkout is temporarily unavailable due to incomplete server payment configuration.',
      503,
      undefined,
      req,
    );
  }

  // Keep live consumer payments fail-closed during pre-launch testing unless explicitly enabled
  const isLiveStripeKey =
    stripeSecret.startsWith('sk_live_') || stripeSecret.startsWith('rk_live_');
  const consumerLiveEnabled =
    Deno.env.get('CONSUMER_LIVE_BILLING_ENABLED')?.trim().toLowerCase() === 'true';
  if (isLiveStripeKey && !consumerLiveEnabled) {
    return errorResponse(
      'Live consumer payments are currently disabled during pre-launch testing. No charge was created.',
      503,
      undefined,
      req,
    );
  }

  const { attribution, promoError } = await resolveRetailPartnerAttribution({
    userId: user.id,
    planId: body.plan,
    explicitPromoCode: body.promoCode,
    sessionAffiliateCode: body.affiliateCode,
  });

  if (promoError) {
    return errorResponse(promoError, 400, undefined, req);
  }

  const reqOrigin = req.headers.get('origin');
  const successUrl = resolveSafeCheckoutRedirectUrl(
    body.successUrl,
    reqOrigin,
    `/account?checkout=success&plan=${encodeURIComponent(spec.id)}`,
  );
  const cancelUrl = resolveSafeCheckoutRedirectUrl(
    body.cancelUrl,
    reqOrigin,
    `/pricing?checkout=cancelled`,
  );

  const mode = spec.mode;
  const form = new URLSearchParams();
  form.set('mode', mode);
  form.set('line_items[0][price]', priceId);
  form.set('line_items[0][quantity]', '1');
  form.set('success_url', successUrl);
  form.set('cancel_url', cancelUrl);
  form.set('client_reference_id', user.id);

  // Prevent discount stacking: if an approved creator campaign applies a synced Stripe discount,
  // apply ONLY that single authoritative discount and do NOT enable allow_promotion_codes.
  if (attribution?.stripePromotionCodeId) {
    form.set('discounts[0][promotion_code]', attribution.stripePromotionCodeId);
  } else if (attribution?.stripeCouponId) {
    form.set('discounts[0][coupon]', attribution.stripeCouponId);
  } else if (isRetailPartnerEligiblePackage(body.plan, 'retail')) {
    form.set('allow_promotion_codes', 'true');
  }

  form.set('metadata[context]', isRetailPartnerEligiblePackage(body.plan, 'retail') ? 'retail' : 'subscription');
  form.set('metadata[user_id]', user.id);
  form.set('metadata[plan_tier]', spec.planTier);
  form.set('metadata[bundle_id]', spec.id);
  form.set('metadata[expected_price_pence]', String(spec.pricePence));

  if (attribution) {
    form.set('metadata[affiliate_code]', attribution.referralCode);
    form.set('metadata[partner_creator_id]', attribution.creatorId);
    form.set('metadata[partner_campaign_id]', attribution.campaignId);
    form.set('metadata[partner_agreement_id]', attribution.agreementId);
    form.set('metadata[partner_agreement_version]', String(attribution.agreementVersion));
    form.set('metadata[attribution_source]', attribution.attributionSource);
    form.set('metadata[expected_discount_pence]', String(attribution.discountPence));
    if (attribution.promoCodeUsed) {
      form.set('metadata[promo_code_used]', attribution.promoCodeUsed);
    }
  }

  if (spec.credits > 0) {
    form.set('metadata[credits]', String(spec.credits));
  }
  if (mode === 'subscription') {
    form.set('subscription_data[metadata][user_id]', user.id);
    form.set('subscription_data[metadata][plan_tier]', spec.planTier);
    form.set('subscription_data[metadata][bundle_id]', spec.id);
  }
  if (user.email) {
    form.set('customer_email', user.email);
  }

  const stripeRes = await fetch('https://api.stripe.com/v1/checkout/sessions', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${stripeSecret}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: form.toString(),
  });

  const payload = (await stripeRes.json().catch(() => null)) as {
    id?: string;
    url?: string;
    error?: { message?: string };
  } | null;

  // Record checkout_started funnel event for attributed retail checkouts
  const cfg = getSupabaseServerConfig();
  if (stripeRes.ok && attribution && cfg?.serviceKey) {
    await fetch(`${cfg.supabaseUrl}/rest/v1/partner_funnel_events`, {
      method: 'POST',
      headers: {
        apikey: cfg.serviceKey,
        Authorization: `Bearer ${cfg.serviceKey}`,
        'Content-Type': 'application/json',
        Prefer: 'return=minimal',
      },
      body: JSON.stringify({
        creator_id: attribution.creatorId,
        campaign_id: attribution.campaignId,
        referral_code: attribution.referralCode,
        user_id: user.id,
        event_type: 'checkout_started',
        package_id: spec.id,
      }),
    }).catch(() => {});
  }

  await logApiUsage({
    userId: user.id,
    functionName: 'billing-checkout',
    provider: 'stripe',
    statusCode: stripeRes.ok ? 200 : stripeRes.status,
    latencyMs: Date.now() - startedAt,
    estCostPence: 0,
  });

  if (!stripeRes.ok || !payload?.url) {
    return errorResponse(
      sanitizeClientError(
        payload?.error?.message,
        'Unable to create Stripe Checkout session right now.',
      ),
      502,
      undefined,
      req,
    );
  }

  return jsonResponse(
    {
      success: true,
      sessionId: payload.id,
      url: payload.url,
      appliedDiscountPence: attribution?.discountPence ?? 0,
    },
    200,
    req,
  );
});
