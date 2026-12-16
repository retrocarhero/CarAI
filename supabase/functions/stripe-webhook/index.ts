import { errorResponse, jsonResponse } from '../_shared/cors.ts';

function hexFromBytes(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

async function verifyStripeSignature(
  rawBody: string,
  sigHeader: string,
  secret: string,
): Promise<boolean> {
  const parts = Object.fromEntries(
    sigHeader
      .split(',')
      .map((kv) => kv.split('=').map((p) => p.trim()))
      .filter((pair) => pair.length === 2),
  );
  const timestamp = parts.t;
  const v1 = parts.v1;
  if (!timestamp || !v1) return false;

  // Reject replayed webhooks older than 5 minutes
  const tsSeconds = Number.parseInt(timestamp, 10);
  if (!Number.isFinite(tsSeconds) || Math.abs(Date.now() / 1000 - tsSeconds) > 300) {
    return false;
  }

  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const signedPayload = `${timestamp}.${rawBody}`;
  const mac = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(signedPayload));
  const expected = hexFromBytes(new Uint8Array(mac));
  return constantTimeEqual(expected, v1);
}

async function updateProfileEntitlement(
  userId: string,
  patch: Record<string, unknown>,
): Promise<void> {
  const supabaseUrl = Deno.env.get('SUPABASE_URL')?.trim().replace(/\/+$/, '');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')?.trim();
  if (!supabaseUrl || !serviceKey) return;

  await fetch(`${supabaseUrl}/rest/v1/profiles?on_conflict=id`, {
    method: 'POST',
    headers: {
      apikey: serviceKey,
      Authorization: `Bearer ${serviceKey}`,
      'Content-Type': 'application/json',
      Prefer: 'resolution=merge-duplicates,return=minimal',
    },
    body: JSON.stringify({
      id: userId,
      ...patch,
      updated_at: new Date().toISOString(),
    }),
  });
}

async function recordBillingEvent(
  eventId: string,
  userId: string | null,
  eventType: string,
  planTier: string | null,
  payload: unknown,
): Promise<boolean> {
  const supabaseUrl = Deno.env.get('SUPABASE_URL')?.trim().replace(/\/+$/, '');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')?.trim();
  if (!supabaseUrl || !serviceKey) return true;

  const res = await fetch(`${supabaseUrl}/rest/v1/billing_events`, {
    method: 'POST',
    headers: {
      apikey: serviceKey,
      Authorization: `Bearer ${serviceKey}`,
      'Content-Type': 'application/json',
      Prefer: 'return=minimal',
    },
    body: JSON.stringify({
      event_id: eventId,
      provider: 'stripe',
      user_id: userId,
      event_type: eventType,
      plan_tier: planTier,
      payload,
    }),
  });
  // HTTP 409 means event_id already processed (idempotent duplicate)
  return res.status !== 409;
}

/**
 * Stripe Webhook handler: verifies HMAC-SHA256 Stripe-Signature and automatically
 * updates `public.profiles.plan_tier` when Buyer Pass or Trade Pro checkouts succeed
 * or subscriptions cancel.
 * Required secret: STRIPE_WEBHOOK_SECRET (whsec_...)
 */
Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method !== 'POST') {
    return errorResponse('Method not allowed.', 405);
  }

  const webhookSecret = Deno.env.get('STRIPE_WEBHOOK_SECRET')?.trim();
  if (!webhookSecret) {
    return errorResponse('STRIPE_WEBHOOK_SECRET is not configured.', 500);
  }

  const sigHeader = req.headers.get('stripe-signature') ?? '';
  const rawBody = await req.text();
  const valid = await verifyStripeSignature(rawBody, sigHeader, webhookSecret);
  if (!valid) {
    return errorResponse('Invalid Stripe webhook signature.', 400);
  }

  const event = JSON.parse(rawBody) as {
    id: string;
    type: string;
    data?: { object?: Record<string, unknown> };
  };
  const obj = event.data?.object ?? {};
  const metadata = (obj.metadata as Record<string, unknown> | undefined) ?? {};
  const userId =
    (typeof metadata.user_id === 'string' && metadata.user_id) ||
    (typeof obj.client_reference_id === 'string' && obj.client_reference_id) ||
    null;
  const planTier =
    metadata.plan_tier === 'trade_pro' || metadata.plan_tier === 'buyer_pass'
      ? metadata.plan_tier
      : null;

  const isFresh = await recordBillingEvent(event.id, userId, event.type, planTier, event);
  if (!isFresh) {
    return jsonResponse({ received: true, duplicate: true });
  }

  if (event.type === 'checkout.session.completed' && userId) {
    const resolvedTier = planTier ?? (obj.mode === 'subscription' ? 'trade_pro' : 'buyer_pass');
    await updateProfileEntitlement(userId, {
      plan_tier: resolvedTier,
      billing_provider: 'stripe',
      stripe_customer_id: typeof obj.customer === 'string' ? obj.customer : null,
      stripe_subscription_id: typeof obj.subscription === 'string' ? obj.subscription : null,
      ...(resolvedTier === 'buyer_pass' ? { buyer_pass_credits: 3 } : {}),
    });
  } else if (event.type === 'customer.subscription.deleted' && userId) {
    await updateProfileEntitlement(userId, {
      plan_tier: 'free',
      stripe_subscription_id: null,
      plan_expires_at: new Date().toISOString(),
    });
  } else if (event.type === 'customer.subscription.updated' && userId) {
    const status = typeof obj.status === 'string' ? obj.status : '';
    const active = status === 'active' || status === 'trialing';
    await updateProfileEntitlement(userId, {
      plan_tier: active ? planTier ?? 'trade_pro' : 'free',
      billing_provider: 'stripe',
      stripe_subscription_id: typeof obj.id === 'string' ? obj.id : null,
    });
  }

  return jsonResponse({ received: true });
});
