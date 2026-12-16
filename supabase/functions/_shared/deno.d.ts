/**
 * Minimal ambient type declarations for the Supabase / Deno Edge Runtime
 * so `tsc -p supabase/functions/tsconfig.json --noEmit` can strictly typecheck
 * all Edge Functions without requiring Deno to be installed locally.
 */
declare namespace Deno {
  interface Env {
    get(key: string): string | undefined;
  }

  interface KvEntryMaybe<T = unknown> {
    key: readonly unknown[];
    value: T | null;
    versionstamp: string | null;
  }

  interface Kv {
    get<T = unknown>(key: readonly unknown[]): Promise<KvEntryMaybe<T>>;
    set(
      key: readonly unknown[],
      value: unknown,
      options?: { expireIn?: number },
    ): Promise<{ ok: boolean; versionstamp: string }>;
    close(): void;
  }

  const env: Env;
  function serve(handler: (req: Request) => Response | Promise<Response>): void;
  const openKv: (() => Promise<Kv>) | undefined;
}
