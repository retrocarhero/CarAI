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

interface CheckoutRequest {
  plan: ConsumerCheckoutPlanId;
  successUrl?: string;
  cancelUrl?: string;
  affiliateCode?: string;
}

async function resolveActiveAffiliateCode(rawCode: unknown): Promise<string> {
  const clean = typeof rawCode === 'string' ? rawCode.trim().toUpperCase() : '';
  if (!/^[A-Z0-9_-]{2,32}$/.test(clean)) return '';

  const cfg = getSupabaseServerConfig();
  if (!cfg?.serviceKey) return '';

  try {
    const res = await fetch(
      `${cfg.supabaseUrl}/rest/v1/affiliates?select=code&code=eq.${encodeURIComponent(clean)}&status=eq.active&limit=1`,
      {
        headers: {
          apikey: cfg.serviceKey,
          Authorization: `Bearer ${cfg.serviceKey}`,
        },
      },
    );
    if (!res.ok) return '';
    const rows = (await res.json().catch(() => [])) as Array<{ code?: string }>;
    return rows[0]?.code === clean ? clean : '';
  } catch {
    return '';
  }
}

/**
 * Hardened consumer Stripe Checkout session creator:
 * - Authoritative server-side pricing & credit spec (`CONSUMER_PLAN_SPECS`).
 * - Strict redirect origin allowlist (`resolveSafeCheckoutRedirectUrl`) preventing open redirects.
 * - Fail-closed per-user rate limit (20/hr).
 * - Server-validated active affiliate code (never allows discount stacking).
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

  // Verify affiliate code against active server-side affiliate registry
  const verifiedAffiliate = await resolveActiveAffiliateCode(body.affiliateCode);

  const mode = spec.mode;
  const form = new URLSearchParams();
  form.set('mode', mode);
  // Single promotion code supported cleanly inside Stripe without stacking
  form.set('allow_promotion_codes', 'true');
  form.set('line_items[0][price]', priceId);
  form.set('line_items[0][quantity]', '1');
  form.set('success_url', successUrl);
  form.set('cancel_url', cancelUrl);
  form.set('client_reference_id', user.id);

  form.set('metadata[user_id]', user.id);
  form.set('metadata[plan_tier]', spec.planTier);
  form.set('metadata[bundle_id]', spec.id);
  form.set('metadata[expected_price_pence]', String(spec.pricePence));
  if (verifiedAffiliate) {
    form.set('metadata[affiliate_code]', verifiedAffiliate);
  }
  if (spec.credits > 0) {
    form.set('metadata[credits]', String(spec.credits));
  }
  if (mode === 'subscription') {
    form.set('subscription_data[metadata][user_id]', user.id);
    form.set('subscription_data[metadata][plan_tier]', spec.planTier);
    form.set('subscription_data[metadata][bundle_id]', spec.id);
    if (verifiedAffiliate) {
      form.set('subscription_data[metadata][affiliate_code]', verifiedAffiliate);
    }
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
    },
    200,
    req,
  );
});
