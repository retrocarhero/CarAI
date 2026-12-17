import { errorResponse, handleCorsPreflight, jsonResponse } from '../_shared/cors.ts';
import { getSupabaseServerConfig, requireAuthenticatedUser } from '../_shared/auth.ts';

/**
 * UK GDPR / Google Play Store compliant in-app account deletion endpoint.
 * Verifies the caller's live JWT and permanently deletes their Supabase Auth account
 * (cascading to `profiles`, `user_reports`, `user_unlocked_vehicles`, and `user_watchlist`).
 */
Deno.serve(async (req: Request): Promise<Response> => {
  const preflight = handleCorsPreflight(req);
  if (preflight) return preflight;

  if (req.method !== 'POST' && req.method !== 'DELETE') {
    return errorResponse('Method not allowed.', 405);
  }

  const auth = await requireAuthenticatedUser(req);
  if (!auth.ok) {
    return errorResponse(auth.message, auth.status);
  }

  const cfg = getSupabaseServerConfig();
  if (!cfg?.serviceKey) {
    return errorResponse('Server misconfiguration: SUPABASE_SERVICE_ROLE_KEY unavailable.', 500);
  }

  const res = await fetch(
    `${cfg.supabaseUrl}/auth/v1/admin/users/${encodeURIComponent(auth.user.id)}`,
    {
      method: 'DELETE',
      headers: {
        apikey: cfg.serviceKey,
        Authorization: `Bearer ${cfg.serviceKey}`,
      },
    },
  );

  if (!res.ok) {
    const errTxt = await res.text().catch(() => '');
    return errorResponse(
      `Failed to delete account (HTTP ${res.status}): ${errTxt.slice(0, 160)}`,
      502,
    );
  }

  return jsonResponse({
    success: true,
    deletedUserId: auth.user.id,
  });
});

