/**
 * Single authoritative server-side consumer pricing & entitlement catalogue.
 * Shared across `billing-checkout`, `stripe-webhook`, `verify-play-purchase`,
 * and `entitlements.ts` so credit counts and plan tiers are NEVER trusted from
 * client input or unvalidated Stripe metadata.
 */

export type ConsumerCheckoutPlanId =
  | 'single_check'
  | 'bundle_2'
  | 'bundle_3'
  | 'buyer_pass'
  | 'bundle_5'
  | 'bundle_10'
  | 'trade_pro';

export interface ConsumerPlanSpec {
  id: ConsumerCheckoutPlanId;
  label: string;
  planTier: 'buyer_pass' | 'trade_pro';
  mode: 'payment' | 'subscription';
  credits: number;
  pricePence: number;
  priceEnvKey: string;
  fallbackPriceEnvKey?: string;
}

export const CONSUMER_PLAN_SPECS: Record<ConsumerCheckoutPlanId, ConsumerPlanSpec> = {
  single_check: {
    id: 'single_check',
    label: 'Check 1 car',
    planTier: 'buyer_pass',
    mode: 'payment',
    credits: 1,
    pricePence: 1999,
    priceEnvKey: 'STRIPE_PRICE_SINGLE_CHECK',
  },
  bundle_2: {
    id: 'bundle_2',
    label: 'Check 2 cars',
    planTier: 'buyer_pass',
    mode: 'payment',
    credits: 2,
    pricePence: 3398,
    priceEnvKey: 'STRIPE_PRICE_BUNDLE_2',
  },
  bundle_3: {
    id: 'bundle_3',
    label: 'Check 3 cars',
    planTier: 'buyer_pass',
    mode: 'payment',
    credits: 3,
    pricePence: 4497,
    priceEnvKey: 'STRIPE_PRICE_BUNDLE_3',
    fallbackPriceEnvKey: 'STRIPE_PRICE_BUYER_PASS',
  },
  // Legacy alias retained for existing Android/Web clients
  buyer_pass: {
    id: 'buyer_pass',
    label: 'Check 3 cars',
    planTier: 'buyer_pass',
    mode: 'payment',
    credits: 3,
    pricePence: 4497,
    priceEnvKey: 'STRIPE_PRICE_BUYER_PASS',
    fallbackPriceEnvKey: 'STRIPE_PRICE_BUNDLE_3',
  },
  bundle_5: {
    id: 'bundle_5',
    label: 'Check 5 cars',
    planTier: 'buyer_pass',
    mode: 'payment',
    credits: 5,
    pricePence: 6995,
    priceEnvKey: 'STRIPE_PRICE_BUNDLE_5',
  },
  bundle_10: {
    id: 'bundle_10',
    label: 'Check 10 cars',
    planTier: 'buyer_pass',
    mode: 'payment',
    credits: 10,
    pricePence: 12990,
    priceEnvKey: 'STRIPE_PRICE_BUNDLE_10',
  },
  trade_pro: {
    id: 'trade_pro',
    label: 'Trade Pro',
    planTier: 'trade_pro',
    mode: 'subscription',
    credits: 0,
    pricePence: 4999,
    priceEnvKey: 'STRIPE_PRICE_TRADE_PRO',
  },
};

export const GOOGLE_PLAY_PRODUCT_SPECS: Record<
  string,
  { planId: ConsumerCheckoutPlanId; planTier: 'buyer_pass' | 'trade_pro'; credits: number }
> = {
  car_ai_buyer_pass_single: { planId: 'single_check', planTier: 'buyer_pass', credits: 1 },
  car_ai_buyer_pass_2pack: { planId: 'bundle_2', planTier: 'buyer_pass', credits: 2 },
  car_ai_buyer_pass_3pack: { planId: 'bundle_3', planTier: 'buyer_pass', credits: 3 },
  car_ai_trade_pro_monthly: { planId: 'trade_pro', planTier: 'trade_pro', credits: 0 },
};

/**
 * Resolves authoritative server-side credits for a consumer checkout session from
 * the canonical `bundle_id` catalogue rather than trusting arbitrary numeric metadata.
 */
export function resolveAuthoritativeConsumerCredits(
  bundleId: unknown,
  planTier: string | null,
): number {
  if (typeof bundleId === 'string' && bundleId in CONSUMER_PLAN_SPECS) {
    return CONSUMER_PLAN_SPECS[bundleId as ConsumerCheckoutPlanId].credits;
  }
  if (planTier === 'trade_pro') return 0;
  // Conservative default (1 credit) if legacy session lacks bundle_id
  return planTier === 'buyer_pass' ? 1 : 0;
}

const DEFAULT_ALLOWED_APP_ORIGINS = [
  'https://carintelligence.co.uk',
  'https://www.carintelligence.co.uk',
  'https://car-ai-4nj.pages.dev',
  // Capacitor Android / iOS WebView origins
  'https://localhost',
  'http://localhost',
  'capacitor://localhost',
];

const DEV_LOOPBACK_ORIGIN_RE = /^http:\/\/(localhost|127\.0\.0\.1)(:\d{2,5})?$/i;

function readDenoEnv(name: string): string | undefined {
  const denoGlobal = (globalThis as unknown as {
    Deno?: { env?: { get: (k: string) => string | undefined } };
  }).Deno;
  return denoGlobal?.env?.get(name);
}

export function getAllowedAppOrigins(): string[] {
  const configured = readDenoEnv('ALLOWED_APP_ORIGINS')?.trim();
  const extras = configured
    ? configured
        .split(',')
        .map((o: string) => o.trim().replace(/\/+$/, ''))
        .filter(Boolean)
    : [];
  return Array.from(new Set([...DEFAULT_ALLOWED_APP_ORIGINS, ...extras]));
}

export function isAllowedAppOrigin(origin: string): boolean {
  const clean = origin.trim().replace(/\/+$/, '');
  if (!clean) return false;
  if (getAllowedAppOrigins().includes(clean)) return true;
  if (readDenoEnv('ALLOW_LOCALHOST_ORIGINS')?.trim() !== 'false' && DEV_LOOPBACK_ORIGIN_RE.test(clean)) {
    return true;
  }
  return false;
}

/**
 * Validates a redirect URL (`successUrl` / `cancelUrl`) against the strict server
 * origin allowlist, preventing open-redirect phishing via Stripe Checkout.
 */
export function resolveSafeCheckoutRedirectUrl(
  candidate: string | undefined,
  requestOrigin: string | null,
  fallbackPath: string,
): string {
  const safeBase =
    requestOrigin && isAllowedAppOrigin(requestOrigin)
      ? requestOrigin.trim().replace(/\/+$/, '')
      : 'https://carintelligence.co.uk';

  if (candidate && typeof candidate === 'string') {
    try {
      const parsed = new URL(candidate);
      if (
        (parsed.protocol === 'https:' || parsed.protocol === 'http:') &&
        isAllowedAppOrigin(parsed.origin)
      ) {
        return parsed.toString();
      }
    } catch {
      // Fall through to safe fallback
    }
  }

  return `${safeBase}${fallbackPath.startsWith('/') ? fallbackPath : `/${fallbackPath}`}`;
}
