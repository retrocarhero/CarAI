import { errorResponse, handleCorsPreflight, jsonResponse } from '../_shared/cors.ts';
import { getSupabaseServerConfig } from '../_shared/auth.ts';
import { requireApprovedDealerMember } from '../_shared/trade.ts';
import { formatUkVrm, isValidUkVrm, normaliseVrm } from '../_shared/vrm.ts';

interface TradeReportRequest {
  action?: 'generate' | 'get';
  vrm?: string;
  requestId?: string;
  reportId?: string;
}

/**
 * Authorised server-side B2B trade report generator.
 * Flow: Verify approved dealer -> Reserve 1 FIFO credit -> Generate report ->
 *       Commit reservation on success OR automatically refund-release on failure.
 */
Deno.serve(async (req: Request): Promise<Response> => {
  const preflight = handleCorsPreflight(req);
  if (preflight) return preflight;

  if (req.method !== 'POST') {
    return errorResponse('Method not allowed. Use POST.', 405);
  }

  const cfg = getSupabaseServerConfig();
  if (!cfg?.serviceKey) return errorResponse('Database configuration unavailable.', 500);

  let body: TradeReportRequest;
  try {
    body = (await req.json()) as TradeReportRequest;
  } catch {
    return errorResponse('Invalid JSON request body.', 400);
  }

  const headers = {
    apikey: cfg.serviceKey,
    Authorization: `Bearer ${cfg.serviceKey}`,
    'Content-Type': 'application/json',
  };

  if (body.action === 'get') {
    const viewer = await requireApprovedDealerMember(req, ['owner', 'manager', 'buyer', 'viewer']);
    if (!viewer.ok) return errorResponse(viewer.message, viewer.status);
    const reportId = (body.reportId ?? '').trim();
    if (!reportId) return errorResponse('reportId is required.', 400);
    const res = await fetch(
      `${cfg.supabaseUrl}/rest/v1/dealer_reports?id=eq.${encodeURIComponent(reportId)}&organisation_id=eq.${encodeURIComponent(viewer.organisation.id)}&limit=1`,
      { headers },
    );
    const rows = res.ok ? ((await res.json().catch(() => [])) as Array<Record<string, unknown>>) : [];
    if (!rows[0]) return errorResponse('Report not found.', 404);
    return jsonResponse({ success: true, report: rows[0] });
  }

  // Generate report requires owner, manager, or buyer role
  const dealer = await requireApprovedDealerMember(req, ['owner', 'manager', 'buyer']);
  if (!dealer.ok) return errorResponse(dealer.message, dealer.status);

  const normalised = normaliseVrm(body.vrm ?? '');
  if (!isValidUkVrm(normalised)) {
    return errorResponse('Enter a valid UK vehicle registration mark.', 400);
  }
  const formatted = formatUkVrm(normalised);
  const requestId = (body.requestId ?? `${dealer.organisation.id}:${normalised}:${Date.now()}`).slice(0, 120);

  // 1. Atomically reserve 1 FIFO credit
  const reserveRes = await fetch(`${cfg.supabaseUrl}/rest/v1/rpc/reserve_dealer_credit`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      p_organisation_id: dealer.organisation.id,
      p_actor_user_id: dealer.user.id,
      p_vrm: normalised,
      p_request_id: requestId,
    }),
  });
  const reserve = (await reserveRes.json().catch(() => ({ ok: false }))) as {
    ok?: boolean;
    duplicate?: boolean;
    reservationId?: number;
    packageId?: string | null;
    unitRevenueExVatPence?: number;
    unitEstimatedCostPence?: number;
    balanceAfter?: number;
    error?: string;
  };

  if (!reserveRes.ok || !reserve.ok || !reserve.reservationId) {
    return errorResponse(reserve.error || 'Insufficient active report credits.', 402);
  }

  // If duplicate idempotent request, return existing report row if created
  if (reserve.duplicate) {
    const existingRes = await fetch(
      `${cfg.supabaseUrl}/rest/v1/dealer_reports?credit_reservation_id=eq.${reserve.reservationId}&limit=1`,
      { headers },
    );
    const existingRows = existingRes.ok
      ? ((await existingRes.json().catch(() => [])) as Array<Record<string, unknown>>)
      : [];
    if (existingRows[0]) {
      return jsonResponse({
        success: true,
        duplicate: true,
        report: existingRows[0],
        balanceAfter: reserve.balanceAfter,
      });
    }
  }

  // 2. Create pending dealer_reports row
  const createRes = await fetch(`${cfg.supabaseUrl}/rest/v1/dealer_reports`, {
    method: 'POST',
    headers: { ...headers, Prefer: 'return=representation' },
    body: JSON.stringify({
      organisation_id: dealer.organisation.id,
      created_by_user_id: dealer.user.id,
      vrm: formatted,
      normalised_vrm: normalised,
      package_id: reserve.packageId ?? null,
      status: 'pending',
      credit_reservation_id: reserve.reservationId,
      revenue_ex_vat_pence: reserve.unitRevenueExVatPence ?? 0,
      estimated_cost_pence: reserve.unitEstimatedCostPence ?? 295,
    }),
  });
  const createdRows = createRes.ok
    ? ((await createRes.json().catch(() => [])) as Array<{ id: string }>)
    : [];
  const reportId = createdRows[0]?.id;

  const refundCredit = async (reason: string) => {
    await fetch(`${cfg.supabaseUrl}/rest/v1/rpc/release_dealer_credit_reservation`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ p_reservation_id: reserve.reservationId, p_reason: reason }),
    }).catch(() => {});
  };

  if (!reportId) {
    await refundCredit('Failed to initialise dealer report record');
    return errorResponse('Could not create report record; your credit was refunded.', 500);
  }

  // 3. Call existing internal Edge Functions (DVLA/DVSA always; paid suppliers reuse existing guards)
  const callerAuth = req.headers.get('Authorization') ?? '';
  const fnHeaders = {
    'Content-Type': 'application/json',
    apikey: cfg.anonKey || cfg.serviceKey,
    Authorization: callerAuth,
  };

  const callFn = async (slug: string, payload: Record<string, unknown>) => {
    const r = await fetch(`${cfg.supabaseUrl}/functions/v1/${slug}`, {
      method: 'POST',
      headers: fnHeaders,
      body: JSON.stringify(payload),
    });
    const data = await r.json().catch(() => null);
    if (!r.ok) {
      const msg = (data as { error?: string } | null)?.error || `${slug} returned HTTP ${r.status}`;
      throw new Error(msg);
    }
    return data as Record<string, unknown>;
  };

  const providerErrors: Array<{ source: string; message: string }> = [];
  let vehicleData: Record<string, unknown> | null = null;
  let quickChecks: string[] = [];

  try {
    vehicleData = await callFn('vehicle-lookup', { vrm: normalised });
  } catch (err) {
    providerErrors.push({
      source: 'dvla_dvsa',
      message: err instanceof Error ? err.message : 'Vehicle lookup failed',
    });
  }

  const dvla = (vehicleData?.dvla as Record<string, unknown> | null) ?? null;
  const dvsa = (vehicleData?.dvsa as Record<string, unknown> | null) ?? null;

  // If core vehicle identification completely failed, mark failed and REFUND the reserved credit
  if (!dvla && !dvsa) {
    const reason = providerErrors[0]?.message || 'Vehicle not found in DVLA/DVSA records.';
    await fetch(`${cfg.supabaseUrl}/rest/v1/dealer_reports?id=eq.${encodeURIComponent(reportId)}`, {
      method: 'PATCH',
      headers: { ...headers, Prefer: 'return=minimal' },
      body: JSON.stringify({
        status: 'failed',
        provider_errors: providerErrors,
        estimated_cost_pence: 0,
        completed_at: new Date().toISOString(),
      }),
    });
    await refundCredit(`Refunded: ${reason}`);
    return errorResponse(`${reason} Your reserved credit has been refunded automatically.`, 502);
  }

  try {
    const qc = await callFn('vehicle-quick-checks', {
      vrm: normalised,
      vehicleContext: {
        make: dvla?.make ?? dvsa?.make,
        model: dvsa?.model,
        yearOfManufacture: dvla?.yearOfManufacture,
        fuelType: dvla?.fuelType ?? dvsa?.fuelType,
        engineCapacity: dvla?.engineCapacity,
      },
    });
    if (Array.isArray(qc.top_3_checks)) {
      quickChecks = qc.top_3_checks.filter((s): s is string => typeof s === 'string');
    }
  } catch (err) {
    providerErrors.push({
      source: 'ai_quick_checks',
      message: err instanceof Error ? err.message : 'AI quick checks unavailable',
    });
  }

  const finalStatus = providerErrors.length > 0 ? 'partial' : 'completed';
  const snapshot = {
    vehicleData,
    quickTop3Checks: quickChecks,
    generatedAt: new Date().toISOString(),
    sourceNote:
      'Additional commercial supplier feeds (AutoCheck, SalvageGuide, Brego) attach once live B2B trade billing & supplier licensing are activated by the founder.',
  };

  await fetch(`${cfg.supabaseUrl}/rest/v1/dealer_reports?id=eq.${encodeURIComponent(reportId)}`, {
    method: 'PATCH',
    headers: { ...headers, Prefer: 'return=minimal' },
    body: JSON.stringify({
      make: String(dvla?.make ?? dvsa?.make ?? ''),
      model: String(dvsa?.model ?? ''),
      year_of_manufacture: typeof dvla?.yearOfManufacture === 'number' ? dvla.yearOfManufacture : null,
      status: finalStatus,
      provider_errors: providerErrors,
      report_snapshot: snapshot,
      completed_at: new Date().toISOString(),
    }),
  });

  // 4. Commit reservation
  await fetch(`${cfg.supabaseUrl}/rest/v1/rpc/commit_dealer_credit_reservation`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ p_reservation_id: reserve.reservationId, p_report_id: reportId }),
  });

  return jsonResponse({
    success: true,
    reportId,
    vrm: formatted,
    status: finalStatus,
    balanceAfter: reserve.balanceAfter,
    providerErrors,
    snapshot,
  });
});
