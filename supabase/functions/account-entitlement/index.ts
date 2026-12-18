import { errorResponse, handleCorsPreflight, jsonResponse } from '../_shared/cors.ts';
import { getSupabaseServerConfig, requireAuthenticatedUser } from '../_shared/auth.ts';
import { resolveUserEntitlement } from '../_shared/entitlements.ts';

interface RawBillingEventRow {
  event_id: string;
  provider: string;
  event_type: string;
  plan_tier: string | null;
  processed_at: string;
}

/**
 * Returns the authenticated user's single authoritative entitlement state
 * plus a sanitised summary of their own billing/purchase history so the consumer
 * website account portal and Android app share one source of truth.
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

  let billingHistory: Array<{
    eventId: string;
    provider: string;
    eventType: string;
    planTier: string | null;
    processedAt: string;
  }> = [];

  const cfg = getSupabaseServerConfig();
  if (cfg?.serviceKey) {
    try {
      const res = await fetch(
        `${cfg.supabaseUrl}/rest/v1/billing_events?select=event_id,provider,event_type,plan_tier,processed_at&user_id=eq.${encodeURIComponent(
          auth.user.id,
        )}&order=processed_at.desc&limit=25`,
        {
          headers: {
            apikey: cfg.serviceKey,
            Authorization: `Bearer ${cfg.serviceKey}`,
          },
        },
      );
      if (res.ok) {
        const rows = (await res.json().catch(() => [])) as RawBillingEventRow[];
        billingHistory = rows.map((r) => ({
          eventId: r.event_id,
          provider: r.provider,
          eventType: r.event_type,
          planTier: r.plan_tier,
          processedAt: r.processed_at,
        }));
      }
    } catch {
      // Non-blocking: return entitlement even if billing history cannot load
    }
  }

  return jsonResponse({
    success: true,
    entitlement,
    billingHistory,
  });
});
