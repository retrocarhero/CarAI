import { Capacitor, registerPlugin } from '@capacitor/core';
import { supabase } from './supabaseClient';
import { getStoredAffiliateAttribution } from './affiliate';
import type { CheckoutPlanId } from './pricingCatalog';
import type { PlanTier } from '../types/plateIntel';

export interface BillingHistoryItem {
  eventId: string;
  provider: string;
  eventType: string;
  planTier: string | null;
  processedAt: string;
}

export interface UserBillingProfile {
  planTier: PlanTier;
  effectivePaid: boolean;
  buyerPassCredits: number;
  tradeProUsed: number;
  tradeProLimit: number;
  planExpiresAt: string | null;
  unlockedVrms: string[];
  billingProvider: string | null;
  billingHistory?: BillingHistoryItem[];
}

interface PlayBillingPluginInterface {
  purchase(options: { productId: string; purchaseType: 'inapp' | 'subscription' }): Promise<{
    purchaseToken: string;
    productId: string;
  }>;
  restorePurchases(): Promise<{
    purchases: Array<{ productId: string; purchaseToken: string; purchaseType: 'inapp' | 'subscription' }>;
  }>;
  manageSubscriptions(): Promise<void>;
}

const PlayBilling = registerPlugin<PlayBillingPluginInterface>('PlayBilling');

const DEFAULT_PROFILE: UserBillingProfile = {
  planTier: 'free',
  effectivePaid: false,
  buyerPassCredits: 0,
  tradeProUsed: 0,
  tradeProLimit: 40,
  planExpiresAt: null,
  unlockedVrms: [],
  billingProvider: null,
};

/**
 * Fetches the authoritative user entitlement from `account-entitlement` Edge Function
 * (falling back to `public.profiles` if the Edge Function isn't deployed yet) so UI
 * and backend entitlement checks always stay 100% consistent (#5, #18).
 */
export async function fetchUserBillingProfile(userId: string): Promise<UserBillingProfile> {
  if (!supabase || !userId) return DEFAULT_PROFILE;

  try {
    const { data, error } = await supabase.functions.invoke<{
      success?: boolean;
      entitlement?: {
        planTier: PlanTier;
        effectivePaid: boolean;
        buyerPassCredits: number;
        tradeProUsed: number;
        tradeProLimit: number;
        planExpiresAt: string | null;
        unlockedVrms: string[];
      };
      billingHistory?: BillingHistoryItem[];
    }>('account-entitlement', { method: 'POST', body: {} });

    if (!error && data?.success && data.entitlement) {
      return {
        ...data.entitlement,
        billingProvider: null,
        billingHistory: Array.isArray(data.billingHistory) ? data.billingHistory : [],
      };
    }
  } catch {
    // Fallback to direct profiles read
  }

  try {
    const { data, error } = await supabase
      .from('profiles')
      .select('plan_tier, buyer_pass_credits, billing_provider, plan_expires_at')
      .eq('id', userId)
      .maybeSingle();

    if (error || !data) return DEFAULT_PROFILE;

    const expiresAt = typeof data.plan_expires_at === 'string' ? data.plan_expires_at : null;
    const isExpired = expiresAt ? Date.parse(expiresAt) < Date.now() : false;
    const tier: PlanTier =
      !isExpired && (data.plan_tier === 'trade_pro' || data.plan_tier === 'buyer_pass')
        ? data.plan_tier
        : 'free';
    const credits = typeof data.buyer_pass_credits === 'number' ? data.buyer_pass_credits : 0;

    return {
      planTier: tier,
      effectivePaid: tier === 'trade_pro' || (tier === 'buyer_pass' && credits > 0),
      buyerPassCredits: credits,
      tradeProUsed: 0,
      tradeProLimit: 40,
      planExpiresAt: expiresAt,
      unlockedVrms: [],
      billingProvider: typeof data.billing_provider === 'string' ? data.billing_provider : null,
    };
  } catch {
    return DEFAULT_PROFILE;
  }
}

export interface StartUpgradeResult {
  started: boolean;
  provider: 'stripe' | 'google_play';
  redirectUrl?: string;
  message: string;
}

/**
 * Starts the platform-appropriate upgrade flow:
 * - On Android (Capacitor): invokes native Google Play Billing plugin -> `verify-play-purchase`
 * - On Web: invokes `billing-checkout` -> Stripe Checkout redirect
 */
export async function startPlanUpgrade(
  plan: CheckoutPlanId,
  options?: { returnPath?: string; promoCode?: string },
): Promise<StartUpgradeResult> {
  if (!supabase) {
    throw new Error('Supabase client is not configured.');
  }

  const isNativeAndroid = Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';

  if (isNativeAndroid) {
    const productId =
      plan === 'trade_pro'
        ? 'car_ai_trade_pro_monthly'
        : plan === 'single_check'
          ? 'car_ai_buyer_pass_single'
          : plan === 'bundle_2'
            ? 'car_ai_buyer_pass_2pack'
            : 'car_ai_buyer_pass_3pack';
    const purchaseType = plan === 'trade_pro' ? 'subscription' : 'inapp';

    const purchase = await PlayBilling.purchase({ productId, purchaseType });
    const { data, error } = await supabase.functions.invoke<{
      success: boolean;
      error?: string;
    }>('verify-play-purchase', {
      body: {
        productId: purchase.productId || productId,
        purchaseToken: purchase.purchaseToken,
        purchaseType,
      },
    });

    if (error || !data?.success) {
      throw new Error(data?.error || error?.message || 'Google Play receipt verification failed.');
    }

    return {
      started: true,
      provider: 'google_play',
      message: 'Google Play purchase verified and plan unlocked!',
    };
  }

  const baseReturn = options?.returnPath
    ? `${window.location.origin}${options.returnPath}`
    : `${window.location.origin}/account`;
  const sep = baseReturn.includes('?') ? '&' : '?';
  const affiliate = getStoredAffiliateAttribution();

  const cleanPromo = options?.promoCode?.trim().toUpperCase();
  const { data, error } = await supabase.functions.invoke<{
    success?: boolean;
    url?: string;
    error?: string;
  }>('billing-checkout', {
    body: {
      plan,
      successUrl: `${baseReturn}${sep}checkout=success&plan=${plan}`,
      cancelUrl: `${baseReturn}${sep}checkout=cancelled`,
      ...(affiliate?.code ? { affiliateCode: affiliate.code } : {}),
      ...(cleanPromo ? { promoCode: cleanPromo } : {}),
    },
  });

  if (error) {
    let msg = error.message || 'Could not start Stripe Checkout.';
    const ctx = (error as { context?: { text?: () => Promise<string> } }).context;
    if (ctx?.text) {
      try {
        const raw = await ctx.text();
        const parsed = JSON.parse(raw) as { error?: string };
        if (parsed.error) msg = parsed.error;
      } catch {
        // ignore
      }
    }
    throw new Error(msg);
  }

  if (!data?.url) {
    throw new Error(data?.error || 'Stripe Checkout did not return a payment URL.');
  }

  window.location.href = data.url;
  return {
    started: true,
    provider: 'stripe',
    redirectUrl: data.url,
    message: 'Redirecting to secure Stripe Checkout…',
  };
}

export async function restoreAndroidPurchases(): Promise<number> {
  if (!supabase || !Capacitor.isNativePlatform() || Capacitor.getPlatform() !== 'android') {
    return 0;
  }
  const { purchases } = await PlayBilling.restorePurchases();
  let restored = 0;
  for (const p of purchases ?? []) {
    const { data } = await supabase.functions.invoke<{ success?: boolean }>(
      'verify-play-purchase',
      { body: p },
    );
    if (data?.success) restored += 1;
  }
  return restored;
}

export async function openAndroidSubscriptionManager(): Promise<void> {
  if (Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android') {
    await PlayBilling.manageSubscriptions();
  }
}

export async function deleteCurrentAccount(): Promise<void> {
  if (!supabase) throw new Error('Supabase client is not configured.');
  const { data, error } = await supabase.functions.invoke<{
    success?: boolean;
    error?: string;
  }>('delete-account', { method: 'POST', body: {} });
  if (error || !data?.success) {
    throw new Error(data?.error || error?.message || 'Unable to delete account right now.');
  }
  await supabase.auth.signOut({ scope: 'local' });
}
