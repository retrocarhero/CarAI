/// <reference types="vite/client" />

/**
 * SECURITY BOUNDARY (SPEC.md):
 * Only public Supabase / proxy routing variables may be exposed via VITE_*.
 * Third-party API keys (DVLA, DVSA, Gemini, Serper) MUST remain strictly
 * server-side inside Supabase Edge Function secrets.
 */
interface ImportMetaEnv {
  readonly VITE_SUPABASE_URL?: string;
  readonly VITE_SUPABASE_ANON_KEY?: string;
  readonly VITE_API_BASE_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
