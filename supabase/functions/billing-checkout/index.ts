import { errorResponse, handleCorsPreflight, jsonResponse } from '../_shared/cors.ts';

type CheckoutPlanId =
  | 'buyer_pass'
  | 'single_check'
  | 'bundle_2'
  | 'bundle_3'
  | 'bundle_5'
  | 'bundle_10'
  | 'trade_pro';

interface CheckoutRequest {
  plan: CheckoutPlanId;
  successUrl?: string;
  cancelUrl?: string;
  affiliateCode?: string;
}

interface PlanSpec {
  planTier: 'buyer_pass' | 'trade_pro';
  mode: 'payment' | 'subscription';
  credits: number;
  priceEnvKey: string;
  fallbackPriceEnvKey?: string;
}

const PLAN_SPECS: Record<CheckoutPlanId, PlanSpec> = {
  single_check: {
    planTier: 'buyer_pass',
    mode: 'payment',
    credits: 1,
    priceEnvKey: 'STRIPE_PRICE_SINGLE_CHECK',
  },
  buyer_pass: {
    planTier: 'buyer_pass',
    mode: 'payment',
    credits: 3,
    priceEnvKey: 'STRIPE_PRICE_BUYER_PASS',
  },
  bundle_2: {
    planTier: 'buyer_pass',
    mode: 'payment',
    credits: 2,
    priceEnvKey: 'STRIPE_PRICE_BUNDLE_2',
  },
  bundle_3: {
    planTier: 'buyer_pass',
    mode: 'payment',
    credits: 3,
    priceEnvKey: 'STRIPE_PRICE_BUNDLE_3',
  },
  bundle_5: {
    planTier: 'buyer_pass',
    mode: 'payment',
    credits: 5,
    priceEnvKey: 'STRIPE_PRICE_BUNDLE_5',
  },
  bundle_10: {
    planTier: 'buyer_pass',
    mode: 'payment',
    credits: 10,
    priceEnvKey: 'STRIPE_PRICE_BUNDLE_10',
  },
  trade_pro: {
    planTier: 'trade_pro',
    mode: 'subscription',
    credits: 0,
    priceEnvKey: 'STRIPE_PRICE_TRADE_PRO',
  },
};

interface SupabaseAuthUser {
  id?: string;
  email?: string;
}

async function getAuthenticatedUser(req: Request): Promise<SupabaseAuthUser | null> {
  const authHeader = req.headers.get('Authorization')?.trim();
  if (!authHeader?.toLowerCase().startsWith('bearer ')) return null;

  const supabaseUrl = Deno.env.get('SUPABASE_URL')?.trim().replace(/\/+$/, '');
  const apiKey =
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')?.trim() ||
    Deno.env.get('SUPABASE_ANON_KEY')?.trim();
  if (!supabaseUrl || !apiKey) return null;

  const res = await fetch(`${supabaseUrl}/auth/v1/user`, {
    method: 'GET',
    headers: { Authorization: authHeader, apikey: apiKey },
  });
  if (!res.ok) return null;
  const user = (await res.json().catch(() => null)) as SupabaseAuthUser | null;
  return user?.id ? user : null;
}

/**
 * Creates a Stripe Checkout Session for Web users upgrading to Buyer Pass or Trade Pro.
 * Required Supabase Edge Function secrets:
 *  - STRIPE_SECRET_KEY (sk_test_... or sk_live_...)
 *  - STRIPE_PRICE_BUYER_PASS (price_...)
 *  - STRIPE_PRICE_TRADE_PRO (price_...)
 */
Deno.serve(async (req: Request): Promise<Response> => {
  const preflight = handleCorsPreflight(req);
  if (preflight) return preflight;

  if (req.method !== 'POST') {
    return errorResponse('Method not allowed. Use POST.', 405);
  }

  const user = await getAuthenticatedUser(req);
  if (!user?.id) {
    return errorResponse('Sign in first to upgrade your Car AI plan.', 401);
  }

  let body: CheckoutRequest;
  try {
    body = (await req.json()) as CheckoutRequest;
  } catch {
    return errorResponse('Invalid JSON request body.', 400);
  }

  const spec = PLAN_SPECS[body.plan];
  if (!spec) {
    return errorResponse(
      'Specify plan as "single_check", "buyer_pass", "bundle_2", "bundle_3", "bundle_5", "bundle_10", or "trade_pro".',
      400,
    );
  }

  const stripeSecret = Deno.env.get('STRIPE_SECRET_KEY')?.trim();
  const priceId =
    Deno.env.get(spec.priceEnvKey)?.trim() ||
    (spec.fallbackPriceEnvKey ? Deno.env.get(spec.fallbackPriceEnvKey)?.trim() : undefined);

  if (!stripeSecret || !priceId) {
    return errorResponse(
      `Stripe Checkout is not configured yet (missing ${
        !stripeSecret ? 'STRIPE_SECRET_KEY' : spec.priceEnvKey
      } in Supabase Edge Function secrets).`,
      503,
    );
  }

  const origin = req.headers.get('origin') || 'http://localhost:5173';
  const successUrl =
    body.successUrl?.startsWith('http')
      ? body.successUrl
      : `${origin}/?checkout=success&plan=${spec.planTier}`;
  const cancelUrl =
    body.cancelUrl?.startsWith('http') ? body.cancelUrl : `${origin}/?checkout=cancelled`;

  const mode = spec.mode;
  const form = new URLSearchParams();
  form.set('mode', mode);
  form.set('allow_promotion_codes', 'true');
  form.set('line_items[0][price]', priceId);
  form.set('line_items[0][quantity]', '1');
  form.set('success_url', successUrl);
  form.set('cancel_url', cancelUrl);
  form.set('client_reference_id', user.id);
  const rawAffiliate = typeof body.affiliateCode === 'string' ? body.affiliateCode.trim().toUpperCase() : '';
  const safeAffiliate = /^[A-Z0-9_-]{2,32}$/.test(rawAffiliate) ? rawAffiliate : '';

  form.set('metadata[user_id]', user.id);
  form.set('metadata[plan_tier]', spec.planTier);
  form.set('metadata[bundle_id]', body.plan);
  if (safeAffiliate) {
    form.set('metadata[affiliate_code]', safeAffiliate);
  }
  if (spec.credits > 0) {
    form.set('metadata[credits]', String(spec.credits));
  }
  if (mode === 'subscription') {
    form.set('subscription_data[metadata][user_id]', user.id);
    form.set('subscription_data[metadata][plan_tier]', spec.planTier);
    if (safeAffiliate) {
      form.set('subscription_data[metadata][affiliate_code]', safeAffiliate);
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

  if (!stripeRes.ok || !payload?.url) {
    return errorResponse(
      payload?.error?.message || `Stripe returned HTTP ${stripeRes.status}`,
      502,
    );
  }

  return jsonResponse({
    success: true,
    sessionId: payload.id,
    url: payload.url,
  });
});
