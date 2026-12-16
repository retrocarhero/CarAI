import { Capacitor } from '@capacitor/core';
import { supabase } from './supabaseClient';
import type { PlanTier } from '../types/plateIntel';

export interface UserBillingProfile {
  planTier: PlanTier;
  buyerPassCredits: number;
  billingProvider: string | null;
}

export async function fetchUserBillingProfile(userId: string): Promise<UserBillingProfile> {
  if (!supabase || !userId) {
    return { planTier: 'free', buyerPassCredits: 0, billingProvider: null };
  }

  try {
    const { data, error } = await supabase
      .from('profiles')
      .select('plan_tier, buyer_pass_credits, billing_provider')
      .eq('id', userId)
      .maybeSingle();

    if (error || !data) {
      return { planTier: 'free', buyerPassCredits: 0, billingProvider: null };
    }

    const tier =
      data.plan_tier === 'trade_pro' || data.plan_tier === 'buyer_pass'
        ? data.plan_tier
        : 'free';

    return {
      planTier: tier,
      buyerPassCredits: typeof data.buyer_pass_credits === 'number' ? data.buyer_pass_credits : 0,
      billingProvider: typeof data.billing_provider === 'string' ? data.billing_provider : null,
    };
  } catch {
    return { planTier: 'free', buyerPassCredits: 0, billingProvider: null };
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
 * - On Web: invokes `billing-checkout` Edge Function -> Stripe Checkout redirect
 * - On Android (Capacitor): invokes Google Play Billing bridge -> `verify-play-purchase` Edge Function
 */
export async function startPlanUpgrade(
  plan: 'buyer_pass' | 'trade_pro',
): Promise<StartUpgradeResult> {
  if (!supabase) {
    throw new Error('Supabase client is not configured.');
  }

  const isNativeAndroid = Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';

  if (isNativeAndroid) {
    const productId =
      plan === 'trade_pro' ? 'car_ai_trade_pro_monthly' : 'car_ai_buyer_pass_3pack';
    const playBridge = (
      window as unknown as {
        CarAiPlayBilling?: {
          purchase: (id: string) => Promise<{ purchaseToken: string }>;
        };
      }
    ).CarAiPlayBilling;

    if (!playBridge?.purchase) {
      return {
        started: false,
        provider: 'google_play',
        message: `Google Play Billing SKU "${productId}" is ready on the server (verify-play-purchase). Upload your signed .aab to Play Console Internal Testing to trigger live Play purchase sheets.`,
      };
    }

    const { purchaseToken } = await playBridge.purchase(productId);
    const { data, error } = await supabase.functions.invoke<{
      success: boolean;
      error?: string;
    }>('verify-play-purchase', {
      body: {
        productId,
        purchaseToken,
        purchaseType: plan === 'trade_pro' ? 'subscription' : 'inapp',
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

  // Web -> Stripe Checkout Session
  const { data, error } = await supabase.functions.invoke<{
    success?: boolean;
    url?: string;
    error?: string;
  }>('billing-checkout', {
    body: {
      plan,
      successUrl: `${window.location.origin}/?checkout=success&plan=${plan}`,
      cancelUrl: `${window.location.origin}/?checkout=cancelled`,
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
