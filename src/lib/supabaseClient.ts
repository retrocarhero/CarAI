import { createClient, type SupabaseClient } from '@supabase/supabase-js';

/**
 * Normalises a pasted Supabase project URL (strips trailing slashes or accidental `/rest/v1`).
 */
export function normaliseSupabaseUrl(raw?: string): string | null {
  if (!raw) return null;
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) return null;
  return trimmed.replace(/\/rest\/v1$/i, '');
}

export function extractProjectRef(url: string | null): string | null {
  if (!url) return null;
  try {
    const hostname = new URL(url).hostname;
    const match = hostname.match(/^([a-z0-9-]+)\.supabase\.co$/i);
    return match?.[1] ?? hostname;
  } catch {
    return null;
  }
}

export const supabaseUrl = normaliseSupabaseUrl(import.meta.env.VITE_SUPABASE_URL);
export const supabasePublishableKey =
  import.meta.env.VITE_SUPABASE_ANON_KEY?.trim() || null;

export const isSupabaseConfigured = Boolean(supabaseUrl && supabasePublishableKey);
export const supabaseProjectRef = extractProjectRef(supabaseUrl);

/**
 * Singleton Supabase client using ONLY the public publishable / anon key.
 * Configured with PKCE + persistent localStorage session for React PWA & Capacitor Android.
 */
export const supabase: SupabaseClient | null =
  supabaseUrl && supabasePublishableKey
    ? createClient(supabaseUrl, supabasePublishableKey, {
        auth: {
          persistSession: true,
          autoRefreshToken: true,
          detectSessionInUrl: true,
          flowType: 'pkce',
          storageKey: 'plateintel.supabase.auth.token',
        },
      })
    : null;
