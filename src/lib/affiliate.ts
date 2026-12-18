import { supabase } from './supabaseClient';

const STORAGE_KEY = 'carai.affiliate_attribution.v1';
const CLICK_SESSION_KEY = 'carai.affiliate_click_sent.v1';
const ATTRIBUTION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

export interface AffiliateAttribution {
  code: string;
  displayName?: string | null;
  discountCode?: string | null;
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
 * stores a 30-day attribution window, and records the click once per session via Supabase RPC.
 */
export async function captureAffiliateFromLocation(explicitCode?: string): Promise<AffiliateAttribution | null> {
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

  // Record click once per browser session for this affiliate code
  const sentKey = `${CLICK_SESSION_KEY}:${code}`;
  if (supabase && !window.sessionStorage.getItem(sentKey)) {
    try {
      window.sessionStorage.setItem(sentKey, '1');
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
