import { errorResponse, handleCorsPreflight, jsonResponse } from '../_shared/cors.ts';
import { requireAuthenticatedUser } from '../_shared/auth.ts';
import { resolveUserEntitlement } from '../_shared/entitlements.ts';

/**
 * Returns the authenticated user's single authoritative entitlement state
 * (including `plan_expires_at`, Buyer Pass remaining credits, Trade Pro fair-use usage,
 * unlocked VRMs, and admin/allowlist status) so the frontend and backend always agree.
 */
Deno.serve(async (req: Request): Promise<Response> => {
  const preflight = handleCorsPreflight(req);
  if (preflight) return preflight;

  if (req.method !== 'GET' && req.method !== 'POST') {
    return errorResponse('Method not allowed.', 405);
  }

  const auth = await requireAuthenticatedUser(req);
  if (!auth.ok) {
    return errorResponse(auth.message, auth.status);
  }

  const entitlement = await resolveUserEntitlement(auth.user);
  return jsonResponse({
    success: true,
    entitlement,
  });
});

