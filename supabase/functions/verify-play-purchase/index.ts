import { errorResponse, handleCorsPreflight, jsonResponse } from '../_shared/cors.ts';
import {
  checkUserRateLimit,
  getSupabaseServerConfig,
  logApiUsage,
  requireAuthenticatedUser,
  sanitizeClientError,
} from '../_shared/auth.ts';
import { GOOGLE_PLAY_PRODUCT_SPECS } from '../_shared/pricing.ts';

interface VerifyPlayPurchaseRequest {
  productId: string;
  purchaseToken: string;
  purchaseType: 'inapp' | 'subscription';
}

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
 * Hardened Google Play Billing verification:
 * - Fail-closed per-user rate limit (20/hr).
 * - Verifies live receipt & productId against Google Play Developer API.
 * - Uses atomic `process_play_billing_event` Postgres RPC (advisory lock replay protection,
 *   cross-account 409 conflict rejection, additive credit increment instead of overwrite).
 * - Acknowledges purchase so Google does not auto-refund after 3 days.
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
    return errorResponse(auth.message, auth.status, undefined, req);
  }
  const user = auth.user;

  const withinLimit = await checkUserRateLimit(user.id, 'verify-play-purchase', 20, {
    failClosed: true,
  });
  if (!withinLimit) {
    return errorResponse('Too many purchase verification attempts. Please wait.', 429, undefined, req);
  }

  let body: VerifyPlayPurchaseRequest;
  try {
    body = (await req.json()) as VerifyPlayPurchaseRequest;
  } catch {
    return errorResponse('Invalid JSON request body.', 400, undefined, req);
  }

  const mapped = GOOGLE_PLAY_PRODUCT_SPECS[body.productId];
  const purchaseToken = body.purchaseToken?.trim() ?? '';
  if (!mapped || purchaseToken.length < 10) {
    return errorResponse('Invalid productId or missing purchaseToken.', 400, undefined, req);
  }

  const packageName = Deno.env.get('GOOGLE_PLAY_PACKAGE_NAME')?.trim();
  const serviceAccountJson = Deno.env.get('GOOGLE_PLAY_SERVICE_ACCOUNT_JSON')?.trim();
  if (!packageName || !serviceAccountJson) {
    return errorResponse(
      'Google Play Billing verification is not configured on the server yet.',
      503,
      undefined,
      req,
    );
  }

  const cfg = getSupabaseServerConfig();
  if (!cfg?.serviceKey) {
    return errorResponse('Server misconfiguration: database credentials unavailable.', 500, undefined, req);
  }

  const dbHeaders = {
    apikey: cfg.serviceKey,
    Authorization: `Bearer ${cfg.serviceKey}`,
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };

  try {
    // Stable SHA-256 event key so long Google Play tokens never collide after truncation
    const digest = await crypto.subtle.digest(
      'SHA-256',
      new TextEncoder().encode(`play-token:${purchaseToken}`),
    );
    const tokenHash = Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
    const eventKey = `play_${tokenHash}`;

    // 1. Verify live receipt with Google Play Developer API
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
      return errorResponse(`Google Play verification failed (HTTP ${playRes.status}).`, 402, undefined, req);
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
      return errorResponse(
        'Google Play purchase is not active, expired, or does not match the selected product.',
        402,
        undefined,
        req,
      );
    }

    // 2. Persist entitlement atomically via Postgres RPC (single transaction, additive credits, replay lock)
    const rpcRes = await fetch(`${cfg.supabaseUrl}/rest/v1/rpc/process_play_billing_event`, {
      method: 'POST',
      headers: dbHeaders,
      body: JSON.stringify({
        p_event_id: eventKey,
        p_user_id: user.id,
        p_purchase_token: purchaseToken,
        p_event_type: `play.${body.purchaseType}.verified`,
        p_plan_tier: mapped.planTier,
        p_credits_delta: mapped.credits,
        p_plan_expires_at: planExpiresAt,
        p_payload: playPayload,
      }),
    });

    if (!rpcRes.ok) {
      return errorResponse(
        'Failed to persist verified Google Play entitlement. Please retry.',
        500,
        undefined,
        req,
      );
    }

    const rpcData = (await rpcRes.json().catch(() => null)) as {
      ok?: boolean;
      conflict?: boolean;
      duplicate?: boolean;
      planTier?: string;
      reason?: string;
    } | null;

    if (rpcData?.conflict) {
      return errorResponse(
        'This Google Play purchase token is already linked to another Car AI account.',
        409,
        undefined,
        req,
      );
    }

    if (!rpcData?.ok) {
      return errorResponse(
        sanitizeClientError(rpcData?.reason, 'Unable to redeem Google Play purchase.'),
        500,
        undefined,
        req,
      );
    }

    // 3. Acknowledge purchase with Google Play after atomic persistence succeeds
    if (
      playPayload.acknowledgementState !== 1 &&
      playPayload.acknowledgementState !== 'ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED'
    ) {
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

    await logApiUsage({
      userId: user.id,
      functionName: 'verify-play-purchase',
      provider: 'google_play',
      statusCode: 200,
      latencyMs: Date.now() - startedAt,
    });

    return jsonResponse(
      {
        success: true,
        planTier: rpcData.planTier ?? mapped.planTier,
        planExpiresAt,
        verified: true,
        alreadyRedeemed: Boolean(rpcData.duplicate),
      },
      200,
      req,
    );
  } catch (err) {
    return errorResponse(
      sanitizeClientError(
        err instanceof Error ? err.message : null,
        'Failed to verify Google Play purchase.',
      ),
      502,
      undefined,
      req,
    );
  }
});
