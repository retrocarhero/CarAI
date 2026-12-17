import { errorResponse, jsonResponse } from '../_shared/cors.ts';
import { getSupabaseServerConfig } from '../_shared/auth.ts';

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

export async function verifyStripeSignature(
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

/**
 * Atomic, fail-closed Stripe Webhook handler (Audit Finding #2).
 * - Verifies HMAC-SHA256 Stripe-Signature.
 * - Executes entitlement update + billing_events idempotency record inside ONE Postgres
 *   transaction via `process_stripe_billing_event` RPC.
 * - Returns HTTP 500 on any DB error so Stripe retries automatically and no paid customer
 *   is ever left without access.
 */
Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method !== 'POST') {
    return errorResponse('Method not allowed.', 405);
  }

  const webhookSecret = Deno.env.get('STRIPE_WEBHOOK_SECRET')?.trim();
  if (!webhookSecret) {
    return errorResponse('STRIPE_WEBHOOK_SECRET is not configured.', 500);
  }

  const cfg = getSupabaseServerConfig();
  if (!cfg?.serviceKey) {
    return errorResponse('SUPABASE_SERVICE_ROLE_KEY is not configured.', 500);
  }

  const sigHeader = req.headers.get('stripe-signature') ?? '';
  const rawBody = await req.text();
  const valid = await verifyStripeSignature(rawBody, sigHeader, webhookSecret);
  if (!valid) {
    return errorResponse('Invalid Stripe webhook signature.', 400);
  }

  let event: {
    id: string;
    type: string;
    data?: { object?: Record<string, unknown> };
  };
  try {
    event = JSON.parse(rawBody);
  } catch {
    return errorResponse('Invalid JSON webhook payload.', 400);
  }

  const obj = event.data?.object ?? {};
  const metadata = (obj.metadata as Record<string, unknown> | undefined) ?? {};
  const userId =
    (typeof metadata.user_id === 'string' && metadata.user_id) ||
    (typeof obj.client_reference_id === 'string' && obj.client_reference_id) ||
    null;

  const customerId = typeof obj.customer === 'string' ? obj.customer : null;
  const subscriptionId =
    typeof obj.subscription === 'string'
      ? obj.subscription
      : event.type.startsWith('customer.subscription.') && typeof obj.id === 'string'
        ? obj.id
        : null;

  const metaPlan =
    metadata.plan_tier === 'trade_pro' || metadata.plan_tier === 'buyer_pass'
      ? metadata.plan_tier
      : null;

  let planTier: string | null = null;
  let creditsDelta = 0;
  let planExpiresAt: string | null = null;

  if (event.type === 'checkout.session.completed') {
    // Only grant entitlement once Stripe confirms payment_status is paid (or no_payment_required)
    const paymentStatus = typeof obj.payment_status === 'string' ? obj.payment_status : 'paid';
    if (paymentStatus !== 'paid' && paymentStatus !== 'no_payment_required') {
      return jsonResponse({ received: true, skipped: 'unpaid_session' });
    }
    planTier = metaPlan ?? (obj.mode === 'subscription' ? 'trade_pro' : 'buyer_pass');
    const rawMetaCredits =
      typeof metadata.credits === 'string'
        ? Number.parseInt(metadata.credits, 10)
        : typeof metadata.credits === 'number'
          ? Math.trunc(metadata.credits)
          : NaN;
    const resolvedCredits =
      Number.isFinite(rawMetaCredits) && rawMetaCredits >= 1 && rawMetaCredits <= 50
        ? rawMetaCredits
        : 3;
    creditsDelta = planTier === 'buyer_pass' ? resolvedCredits : 0;
  } else if (event.type === 'customer.subscription.deleted') {
    planTier = 'free';
    planExpiresAt = new Date().toISOString();
  } else if (event.type === 'customer.subscription.updated') {
    const status = typeof obj.status === 'string' ? obj.status : '';
    const active = status === 'active' || status === 'trialing';
    planTier = active ? metaPlan ?? 'trade_pro' : 'free';
    if (typeof obj.current_period_end === 'number' && Number.isFinite(obj.current_period_end)) {
      planExpiresAt = new Date(obj.current_period_end * 1000).toISOString();
    }
  } else {
    return jsonResponse({ received: true, ignored: event.type });
  }

  const rpcRes = await fetch(`${cfg.supabaseUrl}/rest/v1/rpc/process_stripe_billing_event`, {
    method: 'POST',
    headers: {
      apikey: cfg.serviceKey,
      Authorization: `Bearer ${cfg.serviceKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      p_event_id: event.id,
      p_user_id: userId,
      p_stripe_customer_id: customerId,
      p_stripe_subscription_id: subscriptionId,
      p_event_type: event.type,
      p_plan_tier: planTier,
      p_credits_delta: creditsDelta,
      p_plan_expires_at: planExpiresAt,
      p_payload: event,
    }),
  });

  if (!rpcRes.ok) {
    const errText = await rpcRes.text().catch(() => '');
    console.error('[stripe-webhook] Atomic RPC failed:', rpcRes.status, errText);
    // Fail closed with HTTP 500 so Stripe automatically retries
    return errorResponse('Failed to persist billing entitlement; retry requested.', 500);
  }

  const rpcResult = (await rpcRes.json().catch(() => ({ ok: true }))) as Record<string, unknown>;
  return jsonResponse({ received: true, ...rpcResult });
});
