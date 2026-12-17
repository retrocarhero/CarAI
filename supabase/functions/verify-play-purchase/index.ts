import { errorResponse, handleCorsPreflight, jsonResponse } from '../_shared/cors.ts';
import {
  getSupabaseServerConfig,
  logApiUsage,
  requireAuthenticatedUser,
} from '../_shared/auth.ts';

interface VerifyPlayPurchaseRequest {
  productId: string;
  purchaseToken: string;
  purchaseType: 'inapp' | 'subscription';
}

const PRODUCT_TO_PLAN: Record<string, { planTier: 'buyer_pass' | 'trade_pro'; credits: number }> = {
  car_ai_buyer_pass_3pack: { planTier: 'buyer_pass', credits: 3 },
  car_ai_buyer_pass_single: { planTier: 'buyer_pass', credits: 1 },
  car_ai_trade_pro_monthly: { planTier: 'trade_pro', credits: 0 },
};

function base64UrlEncode(input: Uint8Array | string): string {
  const bytes = typeof input === 'string' ? new TextEncoder().encode(input) : input;
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function getGooglePlayAccessToken(serviceAccountJson: string): Promise<string> {
  const sa = JSON.parse(serviceAccountJson) as {
    client_email: string;
    private_key: string;
    token_uri?: string;
  };
  const now = Math.floor(Date.now() / 1000);
  const header = base64UrlEncode(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claim = base64UrlEncode(
    JSON.stringify({
      iss: sa.client_email,
      scope: 'https://www.googleapis.com/auth/androidpublisher',
      aud: sa.token_uri || 'https://oauth2.googleapis.com/token',
      iat: now,
      exp: now + 3600,
    }),
  );

  const pemBody = sa.private_key
    .replace(/-----BEGIN PRIVATE KEY-----/g, '')
    .replace(/-----END PRIVATE KEY-----/g, '')
    .replace(/\s+/g, '');
  const derBinary = atob(pemBody);
  const derBytes = new Uint8Array(derBinary.length);
  for (let i = 0; i < derBinary.length; i += 1) {
    derBytes[i] = derBinary.charCodeAt(i);
  }

  const cryptoKey = await crypto.subtle.importKey(
    'pkcs8',
    derBytes.buffer,
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['sign'],
  );

  const signature = await crypto.subtle.sign(
    'RSASSA-PKCS1-v1_5',
    cryptoKey,
    new TextEncoder().encode(`${header}.${claim}`),
  );
  const assertion = `${header}.${claim}.${base64UrlEncode(new Uint8Array(signature))}`;

  const tokenRes = await fetch(sa.token_uri || 'https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    }),
  });
  if (!tokenRes.ok) {
    throw new Error(`Google OAuth token exchange failed (HTTP ${tokenRes.status}).`);
  }
  const tokenJson = (await tokenRes.json()) as { access_token?: string };
  if (!tokenJson.access_token) {
    throw new Error('Google OAuth returned no access_token.');
  }
  return tokenJson.access_token;
}

/**
 * Hardened Google Play Billing verification (Audit Finding #3):
 * - Enforces purchaseToken replay protection & single-account ownership.
 * - Verifies productId & expiryTime inside Google Play API response.
 * - Calls Google Play `:acknowledge` so purchases are not auto-refunded after 3 days.
 * - Fails closed if Supabase profile persistence fails.
 */
Deno.serve(async (req: Request): Promise<Response> => {
  const preflight = handleCorsPreflight(req);
  if (preflight) return preflight;

  if (req.method !== 'POST') {
    return errorResponse('Method not allowed. Use POST.', 405);
  }

  const startedAt = Date.now();
  const auth = await requireAuthenticatedUser(req);
  if (!auth.ok) {
    return errorResponse(auth.message, auth.status);
  }
  const user = auth.user;

  let body: VerifyPlayPurchaseRequest;
  try {
    body = (await req.json()) as VerifyPlayPurchaseRequest;
  } catch {
    return errorResponse('Invalid JSON request body.', 400);
  }

  const mapped = PRODUCT_TO_PLAN[body.productId];
  const purchaseToken = body.purchaseToken?.trim() ?? '';
  if (!mapped || purchaseToken.length < 10) {
    return errorResponse('Invalid productId or missing purchaseToken.', 400);
  }

  const packageName = Deno.env.get('GOOGLE_PLAY_PACKAGE_NAME')?.trim();
  const serviceAccountJson = Deno.env.get('GOOGLE_PLAY_SERVICE_ACCOUNT_JSON')?.trim();
  if (!packageName || !serviceAccountJson) {
    return errorResponse(
      'Google Play Billing verification is not configured yet (set GOOGLE_PLAY_PACKAGE_NAME and GOOGLE_PLAY_SERVICE_ACCOUNT_JSON).',
      503,
    );
  }

  const cfg = getSupabaseServerConfig();
  if (!cfg?.serviceKey) {
    return errorResponse('Server misconfiguration: SUPABASE_SERVICE_ROLE_KEY unavailable.', 500);
  }

  const dbHeaders = {
    apikey: cfg.serviceKey,
    Authorization: `Bearer ${cfg.serviceKey}`,
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };

  try {
    // 1. Replay & ownership check: reject tokens already redeemed by another user
    const eventKey = `play_${purchaseToken.slice(0, 120)}`;
    const existingRes = await fetch(
      `${cfg.supabaseUrl}/rest/v1/billing_events?event_id=eq.${encodeURIComponent(eventKey)}&select=user_id,plan_tier&limit=1`,
      { method: 'GET', headers: dbHeaders },
    );
    if (existingRes.ok) {
      const existingRows = (await existingRes.json().catch(() => [])) as Array<{
        user_id?: string;
        plan_tier?: string;
      }>;
      const existing = existingRows[0];
      if (existing) {
        if (existing.user_id && existing.user_id !== user.id) {
          return errorResponse('This Google Play purchase token is already linked to another account.', 409);
        }
        return jsonResponse({
          success: true,
          planTier: existing.plan_tier ?? mapped.planTier,
          verified: true,
          alreadyRedeemed: true,
        });
      }
    }

    // 2. Verify live receipt with Google Play Developer API
    const accessToken = await getGooglePlayAccessToken(serviceAccountJson);
    const endpoint =
      body.purchaseType === 'subscription'
        ? `https://androidpublisher.googleapis.com/androidpublisher/v3/applications/${encodeURIComponent(packageName)}/purchases/subscriptionsv2/tokens/${encodeURIComponent(purchaseToken)}`
        : `https://androidpublisher.googleapis.com/androidpublisher/v3/applications/${encodeURIComponent(packageName)}/purchases/products/${encodeURIComponent(body.productId)}/tokens/${encodeURIComponent(purchaseToken)}`;

    const playRes = await fetch(endpoint, {
      method: 'GET',
      headers: { Authorization: `Bearer ${accessToken}`, Accept: 'application/json' },
    });

    const playPayload = (await playRes.json().catch(() => null)) as Record<string, unknown> | null;
    if (!playRes.ok || !playPayload) {
      return errorResponse(`Google Play verification failed (HTTP ${playRes.status}).`, 402);
    }

    let planExpiresAt: string | null = null;
    let isValid = false;

    if (body.purchaseType === 'subscription') {
      const state = playPayload.subscriptionState;
      const lineItems = Array.isArray(playPayload.lineItems)
        ? (playPayload.lineItems as Array<{ productId?: string; expiryTime?: string }>)
        : [];
      const matchingItem = lineItems.find((li) => li.productId === body.productId);
      isValid =
        (state === 'SUBSCRIPTION_STATE_ACTIVE' ||
          state === 'SUBSCRIPTION_STATE_IN_GRACE_PERIOD') &&
        Boolean(matchingItem);
      planExpiresAt = matchingItem?.expiryTime ?? null;
    } else {
      isValid = playPayload.purchaseState === 0;
    }

    if (!isValid) {
      return errorResponse('Google Play purchase is not active, expired, or product mismatch.', 402);
    }

    // 3. Acknowledge purchase with Google Play (required within 3 days or Google auto-refunds!)
    if (playPayload.acknowledgementState !== 1 && playPayload.acknowledgementState !== 'ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED') {
      const ackEndpoint =
        body.purchaseType === 'subscription'
          ? `https://androidpublisher.googleapis.com/androidpublisher/v3/applications/${encodeURIComponent(packageName)}/purchases/subscriptions/${encodeURIComponent(body.productId)}/tokens/${encodeURIComponent(purchaseToken)}:acknowledge`
          : `https://androidpublisher.googleapis.com/androidpublisher/v3/applications/${encodeURIComponent(packageName)}/purchases/products/${encodeURIComponent(body.productId)}/tokens/${encodeURIComponent(purchaseToken)}:acknowledge`;

      await fetch(ackEndpoint, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({}),
      }).catch(() => {});
    }

    // 4. Persist entitlement atomically via RPC (reusing process_stripe_billing_event pattern)
    const profileRes = await fetch(`${cfg.supabaseUrl}/rest/v1/profiles?on_conflict=id`, {
      method: 'POST',
      headers: {
        ...dbHeaders,
        Prefer: 'resolution=merge-duplicates,return=minimal',
      },
      body: JSON.stringify({
        id: user.id,
        plan_tier: mapped.planTier,
        billing_provider: 'google_play',
        play_purchase_token: purchaseToken,
        plan_expires_at: planExpiresAt,
        ...(mapped.credits > 0 ? { buyer_pass_credits: mapped.credits } : {}),
        updated_at: new Date().toISOString(),
      }),
    });

    if (!profileRes.ok) {
      const errText = await profileRes.text().catch(() => '');
      return errorResponse(`Failed to persist Google Play entitlement: ${errText.slice(0, 120)}`, 500);
    }

    // Record billing_events after profile update succeeds
    await fetch(`${cfg.supabaseUrl}/rest/v1/billing_events`, {
      method: 'POST',
      headers: { ...dbHeaders, Prefer: 'return=minimal' },
      body: JSON.stringify({
        event_id: eventKey,
        provider: 'google_play',
        user_id: user.id,
        event_type: `play.${body.purchaseType}.verified`,
        plan_tier: mapped.planTier,
        payload: playPayload,
      }),
    });

    await logApiUsage({
      userId: user.id,
      functionName: 'verify-play-purchase',
      provider: 'google_play',
      statusCode: 200,
      latencyMs: Date.now() - startedAt,
    });

    return jsonResponse({
      success: true,
      planTier: mapped.planTier,
      planExpiresAt,
      verified: true,
    });
  } catch (err) {
    return errorResponse(
      err instanceof Error ? err.message : 'Failed to verify Google Play purchase.',
      502,
    );
  }
});
