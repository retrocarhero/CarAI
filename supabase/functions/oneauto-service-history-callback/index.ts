import { errorResponse, handleCorsPreflight, jsonResponse } from '../_shared/cors.ts';
import { getSupabaseServerConfig } from '../_shared/auth.ts';
import { mapServiceHistoryEvents } from '../_shared/retailOneAutoSpec.ts';

/**
 * Webhook callback receiver for One Auto API asynchronous Manufacturer Digital
 * Service History (`/ezyvin/servicehistoryfromvrm/` with `return_data_in_callback=true`).
 *
 * Security:
 * - Authenticates strictly via the high-entropy per-job `token` query parameter
 *   stored in `public.retail_service_history_jobs`.
 * - Idempotent: repeated callbacks for already-completed jobs return 200 cleanly.
 * - Updates both `retail_service_history_jobs` and any cached `retail_enhanced_cache` entry.
 */
Deno.serve(async (req: Request): Promise<Response> => {
  const preflight = handleCorsPreflight(req);
  if (preflight) return preflight;

  if (req.method !== 'POST') {
    return errorResponse('Method not allowed. Use POST.', 405, undefined, req);
  }

  const url = new URL(req.url);
  const token = (url.searchParams.get('token') ?? '').trim();
  if (!/^[a-f0-9]{32,128}$/i.test(token)) {
    return errorResponse('Invalid callback token.', 401, undefined, req);
  }

  const cfg = getSupabaseServerConfig();
  if (!cfg?.serviceKey) {
    return errorResponse('Server database configuration unavailable.', 503, undefined, req);
  }

  const dbHeaders = {
    apikey: cfg.serviceKey,
    Authorization: `Bearer ${cfg.serviceKey}`,
    'Content-Type': 'application/json',
  };

  const jobRes = await fetch(
    `${cfg.supabaseUrl}/rest/v1/retail_service_history_jobs?job_token=eq.${encodeURIComponent(token)}&limit=1`,
    { headers: dbHeaders },
  );
  if (!jobRes.ok) {
    return errorResponse('Unable to verify callback job.', 500, undefined, req);
  }
  const jobs = (await jobRes.json().catch(() => [])) as Array<{
    id: string;
    vrm: string;
    vin: string | null;
    status: string;
  }>;
  const job = jobs[0];
  if (!job) {
    return errorResponse('Callback job not found.', 404, undefined, req);
  }

  if (job.status === 'completed') {
    return jsonResponse({ ok: true, duplicate: true }, 200, req);
  }

  let payload: Record<string, unknown>;
  try {
    payload = (await req.json()) as Record<string, unknown>;
  } catch {
    return errorResponse('Invalid JSON callback payload.', 400, undefined, req);
  }

  const resultObj =
    payload.result && typeof payload.result === 'object' && !Array.isArray(payload.result)
      ? (payload.result as Record<string, unknown>)
      : payload;

  const events = mapServiceHistoryEvents(resultObj);
  const vin =
    typeof resultObj.vehicle_identification_number === 'string' &&
    resultObj.vehicle_identification_number.trim().length > 0
      ? resultObj.vehicle_identification_number.trim()
      : job.vin;

  const isExplicitFailure = payload.success === false;
  const nextStatus = isExplicitFailure
    ? 'failed'
    : events.length > 0
      ? 'completed'
      : 'unavailable';
  const nowIso = new Date().toISOString();

  await fetch(
    `${cfg.supabaseUrl}/rest/v1/retail_service_history_jobs?id=eq.${encodeURIComponent(job.id)}`,
    {
      method: 'PATCH',
      headers: { ...dbHeaders, Prefer: 'return=minimal' },
      body: JSON.stringify({
        status: nextStatus,
        vin,
        service_events: Array.isArray(resultObj.service_events) ? resultObj.service_events : [],
        raw_payload: payload,
        chargeable: nextStatus === 'completed',
        error_message:
          typeof payload.error === 'string' && payload.error.trim().length > 0
            ? payload.error.trim().slice(0, 300)
            : nextStatus === 'unavailable'
              ? 'No digital service history records held by the manufacturer for this vehicle.'
              : null,
        callback_received_at: nowIso,
        updated_at: nowIso,
      }),
    },
  );

  // Sync updated service history into retail_enhanced_cache if present for this VRM
  try {
    const cacheRes = await fetch(
      `${cfg.supabaseUrl}/rest/v1/retail_enhanced_cache?vrm=eq.${encodeURIComponent(job.vrm)}&limit=1`,
      { headers: dbHeaders },
    );
    const cacheRows = cacheRes.ok
      ? ((await cacheRes.json().catch(() => [])) as Array<{
          enhanced_payload: Record<string, unknown>;
          stream_statuses: Record<string, string>;
        }>)
      : [];
    const existing = cacheRows[0];
    if (existing?.enhanced_payload) {
      const updatedStatuses = {
        ...(existing.stream_statuses ?? {}),
        oe_service_history: nextStatus === 'completed' ? 'verified_clear' : 'unavailable',
      };
      const updatedPayload = {
        ...existing.enhanced_payload,
        serviceHistory: {
          jobId: job.id,
          status: nextStatus,
          vin,
          events,
        },
        streamStatuses: updatedStatuses,
      };
      await fetch(
        `${cfg.supabaseUrl}/rest/v1/retail_enhanced_cache?vrm=eq.${encodeURIComponent(job.vrm)}`,
        {
          method: 'PATCH',
          headers: { ...dbHeaders, Prefer: 'return=minimal' },
          body: JSON.stringify({
            enhanced_payload: updatedPayload,
            stream_statuses: updatedStatuses,
            updated_at: nowIso,
          }),
        },
      );
    }
  } catch {
    // Non-blocking cache refresh
  }

  return jsonResponse({ ok: true, status: nextStatus, eventsCount: events.length }, 200, req);
});
