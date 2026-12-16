import { errorResponse, handleCorsPreflight, jsonResponse } from '../_shared/cors.ts';

interface VerifyPlayPurchaseRequest {
  productId: string;
  purchaseToken: string;
  purchaseType: 'inapp' | 'subscription';
}

interface SupabaseAuthUser {
  id?: string;
  email?: string;
}

const PRODUCT_TO_PLAN: Record<string, { planTier: 'buyer_pass' | 'trade_pro'; credits?: number }> = {
  car_ai_buyer_pass_3pack: { planTier: 'buyer_pass', credits: 3 },
  car_ai_buyer_pass_single: { planTier: 'buyer_pass', credits: 1 },
  car_ai_trade_pro_monthly: { planTier: 'trade_pro' },
};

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
 * Verifies an Android Google Play Billing purchaseToken server-side via Google Play
 * Developer API (`androidpublisher/v3`) and upgrades `public.profiles.plan_tier`.
 * Required secrets:
 *  - GOOGLE_PLAY_PACKAGE_NAME (e.g. uk.co.carai.plateintel)
 *  - GOOGLE_PLAY_SERVICE_ACCOUNT_JSON (Google Cloud Service Account JSON with Android Publisher permission)
 */
Deno.serve(async (req: Request): Promise<Response> => {
  const preflight = handleCorsPreflight(req);
  if (preflight) return preflight;

  if (req.method !== 'POST') {
    return errorResponse('Method not allowed. Use POST.', 405);
  }

  const user = await getAuthenticatedUser(req);
  if (!user?.id) {
    return errorResponse('Authentication required to verify Google Play purchase.', 401);
  }

  let body: VerifyPlayPurchaseRequest;
  try {
    body = (await req.json()) as VerifyPlayPurchaseRequest;
  } catch {
    return errorResponse('Invalid JSON request body.', 400);
  }

  const mapped = PRODUCT_TO_PLAN[body.productId];
  if (!mapped || !body.purchaseToken?.trim()) {
    return errorResponse('Invalid productId or missing purchaseToken.', 400);
  }

  const packageName = Deno.env.get('GOOGLE_PLAY_PACKAGE_NAME')?.trim();
  const serviceAccountJson = Deno.env.get('GOOGLE_PLAY_SERVICE_ACCOUNT_JSON')?.trim();
  if (!packageName || !serviceAccountJson) {
    return errorResponse(
      'Google Play Billing verification is not configured yet (set GOOGLE_PLAY_PACKAGE_NAME and GOOGLE_PLAY_SERVICE_ACCOUNT_JSON in Supabase secrets).',
      503,
    );
  }

  try {
    const accessToken = await getGooglePlayAccessToken(serviceAccountJson);
    const endpoint =
      body.purchaseType === 'subscription'
        ? `https://androidpublisher.googleapis.com/androidpublisher/v3/applications/${encodeURIComponent(packageName)}/purchases/subscriptionsv2/tokens/${encodeURIComponent(body.purchaseToken)}`
        : `https://androidpublisher.googleapis.com/androidpublisher/v3/applications/${encodeURIComponent(packageName)}/purchases/products/${encodeURIComponent(body.productId)}/tokens/${encodeURIComponent(body.purchaseToken)}`;

    const playRes = await fetch(endpoint, {
      method: 'GET',
      headers: { Authorization: `Bearer ${accessToken}`, Accept: 'application/json' },
    });

    const playPayload = (await playRes.json().catch(() => null)) as Record<string, unknown> | null;
    if (!playRes.ok || !playPayload) {
      return errorResponse(`Google Play verification failed (HTTP ${playRes.status}).`, 402);
    }

    const isValid =
      body.purchaseType === 'subscription'
        ? playPayload.subscriptionState === 'SUBSCRIPTION_STATE_ACTIVE' ||
          playPayload.subscriptionState === 'SUBSCRIPTION_STATE_IN_GRACE_PERIOD'
        : playPayload.purchaseState === 0;

    if (!isValid) {
      return errorResponse('Google Play purchase is not active or completed.', 402);
    }

    const supabaseUrl = Deno.env.get('SUPABASE_URL')?.trim().replace(/\/+$/, '');
    const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')?.trim();
    if (supabaseUrl && serviceKey) {
      await fetch(`${supabaseUrl}/rest/v1/profiles?on_conflict=id`, {
        method: 'POST',
        headers: {
          apikey: serviceKey,
          Authorization: `Bearer ${serviceKey}`,
          'Content-Type': 'application/json',
          Prefer: 'resolution=merge-duplicates,return=minimal',
        },
        body: JSON.stringify({
          id: user.id,
          plan_tier: mapped.planTier,
          billing_provider: 'google_play',
          play_purchase_token: body.purchaseToken,
          ...(mapped.credits ? { buyer_pass_credits: mapped.credits } : {}),
          updated_at: new Date().toISOString(),
        }),
      });
    }

    return jsonResponse({
      success: true,
      planTier: mapped.planTier,
      verified: true,
    });
  } catch (err) {
    return errorResponse(
      err instanceof Error ? err.message : 'Failed to verify Google Play purchase.',
      502,
    );
  }
});
