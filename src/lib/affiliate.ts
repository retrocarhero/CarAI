import { supabase } from './supabaseClient';

const STORAGE_KEY = 'carai.affiliate_attribution.v1';
const CLICK_SESSION_KEY = 'carai.affiliate_click_sent.v1';
const BIND_SESSION_KEY = 'carai.partner_attr_bound.v1';
const FUNNEL_SESSION_KEY = 'carai.partner_session_id.v1';
const ATTRIBUTION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days default

export interface AffiliateAttribution {
  code: string;
  displayName?: string | null;
  discountCode?: string | null;
  discountSummary?: string | null;
  utmSource?: string | null;
  utmMedium?: string | null;
  utmCampaign?: string | null;
  capturedAt: number;
  expiresAt: number;
}

function sanitiseCode(raw: string | null | undefined): string {
  if (!raw) return '';
  return raw.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 32);
}

function getOrCreateSessionKey(): string {
  if (typeof window === 'undefined') return '';
  try {
    let key = window.sessionStorage.getItem(FUNNEL_SESSION_KEY);
    if (!key) {
      key = `sess_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
      window.sessionStorage.setItem(FUNNEL_SESSION_KEY, key);
    }
    return key;
  } catch {
    return '';
  }
}

export function getStoredAffiliateAttribution(): AffiliateAttribution | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<AffiliateAttribution>;
    if (!parsed.code || typeof parsed.expiresAt !== 'number' || parsed.expiresAt < Date.now()) {
      window.localStorage.removeItem(STORAGE_KEY);
      return null;
    }
    return parsed as AffiliateAttribution;
  } catch {
    return null;
  }
}

/**
 * Captures an affiliate referral code from `/r/:code` or `?ref=` / `?via=` query parameters,
 * stores a 30-day attribution window (overridden by server-configured creator agreement window),
 * and records the referral visit once per session via `partner-portal` (with legacy RPC fallback).
 */
export async function captureAffiliateFromLocation(
  explicitCode?: string,
): Promise<AffiliateAttribution | null> {
  if (typeof window === 'undefined') return null;

  const params = new URLSearchParams(window.location.search);
  const code = sanitiseCode(explicitCode || params.get('ref') || params.get('via'));
  if (code.length < 2) {
    return getStoredAffiliateAttribution();
  }

  const now = Date.now();
  const base: AffiliateAttribution = {
    code,
    utmSource: params.get('utm_source'),
    utmMedium: params.get('utm_medium'),
    utmCampaign: params.get('utm_campaign'),
    capturedAt: now,
    expiresAt: now + ATTRIBUTION_TTL_MS,
  };

  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(base));
  } catch {
    // Ignore storage quota errors
  }

  // Record click once per browser session for this referral code
  const sentKey = `${CLICK_SESSION_KEY}:${code}`;
  if (supabase && !window.sessionStorage.getItem(sentKey)) {
    try {
      window.sessionStorage.setItem(sentKey, '1');

      // Primary: Retail Partner Programme funnel event & active campaign lookup
      const { data: partnerData, error: partnerErr } = await supabase.functions.invoke<{
        ok?: boolean;
        code?: string;
        displayName?: string | null;
        discountCode?: string | null;
        discountSummary?: string | null;
        attributionWindowDays?: number;
      }>('partner-portal', {
        body: {
          action: 'track_event',
          code,
          eventType: 'visit',
          sessionKey: getOrCreateSessionKey(),
          landingPath: window.location.pathname,
          utmSource: base.utmSource,
          utmMedium: base.utmMedium,
          utmCampaign: base.utmCampaign,
        },
      });

      if (!partnerErr && partnerData?.ok) {
        const windowDays =
          typeof partnerData.attributionWindowDays === 'number' &&
          partnerData.attributionWindowDays > 0
            ? partnerData.attributionWindowDays
            : 30;
        const enriched: AffiliateAttribution = {
          ...base,
          code: partnerData.code || base.code,
          displayName: partnerData.displayName ?? null,
          discountCode: partnerData.discountCode ?? null,
          discountSummary: partnerData.discountSummary ?? null,
          expiresAt: now + windowDays * 24 * 60 * 60 * 1000,
        };
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify(enriched));
        return enriched;
      }

      // Legacy fallback: affiliate_partners RPC
      const { data } = await supabase.rpc('record_affiliate_click', {
        p_code: code,
        p_landing_path: window.location.pathname,
        p_utm_source: base.utmSource,
        p_utm_medium: base.utmMedium,
        p_utm_campaign: base.utmCampaign,
        p_referrer: document.referrer || null,
      });
      if (data && typeof data === 'object' && (data as { ok?: boolean }).ok) {
        const enriched: AffiliateAttribution = {
          ...base,
          displayName: (data as { displayName?: string | null }).displayName ?? null,
          discountCode: (data as { discountCode?: string | null }).discountCode ?? null,
        };
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify(enriched));
        return enriched;
      }
    } catch {
      // Non-blocking
    }
  }

  return base;
}

/**
 * Records downstream retail funnel milestones (`free_check`, `report_delivered`)
 * when a visitor has active partner referral attribution.
 */
export async function trackPartnerFunnelEvent(
  eventType: 'free_check' | 'report_delivered',
  packageId?: string,
): Promise<void> {
  if (typeof window === 'undefined' || !supabase) return;
  const attr = getStoredAffiliateAttribution();
  if (!attr?.code) return;
  try {
    await supabase.functions.invoke('partner-portal', {
      body: {
        action: 'track_event',
        code: attr.code,
        eventType,
        packageId,
        sessionKey: getOrCreateSessionKey(),
        landingPath: window.location.pathname,
      },
    });
  } catch {
    // Non-blocking
  }
}

/**
 * Persists referral attribution server-side against the authenticated user account so
 * attribution survives sign-up, login, and cross-device checkout.
 */
export async function bindPartnerAttributionToAccount(userId: string): Promise<void> {
  if (typeof window === 'undefined' || !supabase || !userId) return;
  const attr = getStoredAffiliateAttribution();
  if (!attr?.code) return;

  const key = `${BIND_SESSION_KEY}:${userId}:${attr.code}`;
  if (window.sessionStorage.getItem(key)) return;
  window.sessionStorage.setItem(key, '1');

  try {
    await supabase.functions.invoke('partner-portal', {
      body: {
        action: 'bind_attribution',
        code: attr.code,
      },
    });
  } catch {
    // Non-blocking
  }
}
