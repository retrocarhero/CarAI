import { errorResponse, handleCorsPreflight, jsonResponse } from '../_shared/cors.ts';
import { getSupabaseServerConfig } from '../_shared/auth.ts';
import {
  effectiveEndpointCostGbpPence,
  fetchPricingConfig,
  isVerifiedInternalServiceKey,
  requireApprovedDealerMember,
} from '../_shared/trade.ts';
import { formatUkVrm, isValidUkVrm, normaliseVrm } from '../_shared/vrm.ts';

interface TradeReportRequest {
  action?: 'generate' | 'get';
  vrm?: string;
  requestId?: string;
  reportId?: string;
  /** Internal server-to-server delegation from `partner-api` (verified via x-internal-trade-key). */
  internalOrganisationId?: string;
  internalActorUserId?: string | null;
}

interface ProviderError {
  source: string;
  message: string;
}

function extractLatestMotMileage(dvsa: Record<string, unknown> | null): number | undefined {
  if (!dvsa) return undefined;
  const tests = Array.isArray(dvsa.motTests)
    ? (dvsa.motTests as Array<Record<string, unknown>>)
    : [];
  const parsed = tests
    .map((t) => {
      const rawVal = t.odometerValue;
      const num =
        typeof rawVal === 'number'
          ? rawVal
          : typeof rawVal === 'string'
            ? Number.parseInt(rawVal.replace(/[^0-9]/g, ''), 10)
            : Number.NaN;
      if (!Number.isFinite(num) || num <= 0) return null;
      const unit = typeof t.odometerUnit === 'string' ? t.odometerUnit.toLowerCase() : 'mi';
      const miles = unit.startsWith('km') ? Math.round(num * 0.621371) : num;
      const dateMs = Date.parse(String(t.completedDate ?? ''));
      return { miles, dateMs: Number.isFinite(dateMs) ? dateMs : 0 };
    })
    .filter((item): item is { miles: number; dateMs: number } => item !== null)
    .sort((a, b) => b.dateMs - a.dateMs);
  return parsed[0]?.miles;
}

function asString(v: unknown): string | undefined {
  return typeof v === 'string' && v.trim() ? v.trim() : undefined;
}

function asNumber(v: unknown): number | undefined {
  return typeof v === 'number' && Number.isFinite(v) ? v : undefined;
}

/**
 * Authorised server-side B2B trade report generator.
 * Flow:
 *  1. Verify approved dealer organisation (owner/manager/buyer for generate; any role for get).
 *  2. Atomically reserve 1 FIFO credit (idempotent on `requestId`).
 *  3. Call DVLA/DVSA (`vehicle-lookup`). If core identification completely fails, refund credit.
 *  4. Call enabled `current_comprehensive` baseline endpoints from `report_endpoint_costs`
 *     in parallel using verified internal trade-report headers (never deducts consumer credits):
 *       - `vehicle-provenance` (Experian AutoCheck v3 + Brego valuation direct)
 *       - `vehicle-salvage` (SalvageGuide auction history)
 *       - `vehicle-quick-checks` + `vehicle-osint` (AI buying checks, full guide & web adverts)
 *  5. Persist full structured snapshot, partial-failure disclosures, and cost estimate;
 *     commit the reserved dealer credit.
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
    const rows = res.ok
      ? ((await res.json().catch(() => [])) as Array<Record<string, unknown>>)
      : [];
    if (!rows[0]) return errorResponse('Report not found.', 404);
    return jsonResponse({ success: true, report: rows[0] });
  }

  // Generate report: authorise either an approved dealer JWT OR a verified internal partner-api call
  let organisationId: string;
  let actorUserId: string | null;

  if (body.internalOrganisationId && isVerifiedInternalServiceKey(req)) {
    const orgRes = await fetch(
      `${cfg.supabaseUrl}/rest/v1/dealer_organisations?id=eq.${encodeURIComponent(body.internalOrganisationId)}&verification_status=eq.approved&select=id,applicant_user_id&limit=1`,
      { headers },
    );
    const orgRows = orgRes.ok
      ? ((await orgRes.json().catch(() => [])) as Array<{ id: string; applicant_user_id: string }>)
      : [];
    if (!orgRows[0]) {
      return errorResponse('Linked dealership account is not approved.', 403);
    }
    organisationId = orgRows[0].id;
    actorUserId = body.internalActorUserId ?? orgRows[0].applicant_user_id ?? null;
  } else {
    const dealer = await requireApprovedDealerMember(req, ['owner', 'manager', 'buyer']);
    if (!dealer.ok) return errorResponse(dealer.message, dealer.status);
    organisationId = dealer.organisation.id;
    actorUserId = dealer.user.id;
  }

  const normalised = normaliseVrm(body.vrm ?? '');
  if (!isValidUkVrm(normalised)) {
    return errorResponse('Enter a valid UK vehicle registration mark.', 400);
  }
  const formatted = formatUkVrm(normalised);
  const requestId = (body.requestId ?? `${organisationId}:${normalised}:${Date.now()}`).slice(
    0,
    120,
  );

  // 1. Atomically reserve 1 FIFO credit
  const reserveRes = await fetch(`${cfg.supabaseUrl}/rest/v1/rpc/reserve_dealer_credit`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      p_organisation_id: organisationId,
      p_actor_user_id: actorUserId,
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
        reportId: existingRows[0].id,
        report: existingRows[0],
        balanceAfter: reserve.balanceAfter,
      });
    }
  }

  // 2. Create pending dealer_reports row (also anchors internal sub-call verification)
  const createRes = await fetch(`${cfg.supabaseUrl}/rest/v1/dealer_reports`, {
    method: 'POST',
    headers: { ...headers, Prefer: 'return=representation' },
    body: JSON.stringify({
      organisation_id: organisationId,
      created_by_user_id: actorUserId,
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

  const callerAuth = req.headers.get('Authorization') ?? '';
  const internalFnHeaders = {
    'Content-Type': 'application/json',
    apikey: cfg.anonKey || cfg.serviceKey,
    Authorization: callerAuth,
    'x-internal-trade-key': cfg.serviceKey,
    'x-trade-report-id': reportId,
  };

  const callFn = async (
    slug: string,
    payload: Record<string, unknown>,
    timeoutMs = 25_000,
  ): Promise<Record<string, unknown>> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const r = await fetch(`${cfg.supabaseUrl}/functions/v1/${slug}`, {
        method: 'POST',
        headers: internalFnHeaders,
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
      const data = await r.json().catch(() => null);
      if (!r.ok) {
        const msg =
          (data as { error?: string } | null)?.error || `${slug} returned HTTP ${r.status}`;
        throw new Error(msg);
      }
      return (data ?? {}) as Record<string, unknown>;
    } finally {
      clearTimeout(timer);
    }
  };

  const providerErrors: ProviderError[] = [];
  const sandboxNotices: string[] = [];
  let vehicleData: Record<string, unknown> | null = null;

  // 3. Core DVLA + DVSA vehicle lookup (mandatory before paid supplier feeds)
  try {
    vehicleData = await callFn('vehicle-lookup', { vrm: normalised }, 20_000);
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

  // 4. Determine active baseline endpoints from central `report_endpoint_costs` config
  const { settings, endpoints } = await fetchPricingConfig();
  const activeCurrentEndpoints = endpoints.filter(
    (ep) => ep.is_active && ep.included_in_current_report,
  );
  const activeIds =
    activeCurrentEndpoints.length > 0
      ? new Set(activeCurrentEndpoints.map((ep) => ep.id))
      : new Set(['autocheck', 'salvageguide', 'brego_valuation', 'ai_web_services', 'payment_processing']);

  const runProvenance = activeIds.has('autocheck') || activeIds.has('brego_valuation');
  const runSalvage = activeIds.has('salvageguide');
  const runAiWeb = activeIds.has('ai_web_services');

  const make = asString(dvla?.make) ?? asString(dvsa?.make);
  const model = asString(dvsa?.model);
  const yearOfManufacture = asNumber(dvla?.yearOfManufacture);
  const fuelType = asString(dvla?.fuelType) ?? asString(dvsa?.fuelType);
  const engineCapacity = asNumber(dvla?.engineCapacity);
  const colour = asString(dvla?.colour) ?? asString(dvsa?.primaryColour);
  const latestMileage = extractLatestMotMileage(dvsa);

  const vehicleContext = {
    make,
    model,
    yearOfManufacture,
    fuelType,
    engineCapacity,
    colour,
    latestMileage,
  };

  const endpointsCalled: string[] = ['dvla_dvsa'];

  const [provSettled, salvageSettled, quickSettled, osintSettled] = await Promise.allSettled([
    runProvenance
      ? (() => {
          if (activeIds.has('autocheck')) endpointsCalled.push('autocheck');
          if (activeIds.has('brego_valuation')) endpointsCalled.push('brego_valuation');
          return callFn(
            'vehicle-provenance',
            {
              vrm: normalised,
              currentMileage: latestMileage,
              make,
              yearOfManufacture,
              valuationProvider: 'brego',
            },
            25_000,
          );
        })()
      : Promise.resolve(null),
    runSalvage
      ? (() => {
          endpointsCalled.push('salvageguide');
          return callFn(
            'vehicle-salvage',
            {
              vrm: normalised,
              make,
              yearOfManufacture,
            },
            25_000,
          );
        })()
      : Promise.resolve(null),
    runAiWeb
      ? (() => {
          endpointsCalled.push('ai_quick_checks');
          return callFn('vehicle-quick-checks', { vrm: normalised, vehicleContext }, 25_000);
        })()
      : Promise.resolve(null),
    runAiWeb
      ? (() => {
          endpointsCalled.push('ai_web_services');
          return callFn(
            'vehicle-osint',
            { vrm: normalised, vehicleContext, includeFullGuide: true },
            35_000,
          );
        })()
      : Promise.resolve(null),
  ]);

  let provenanceResult: Record<string, unknown> | null = null;
  let valuationResult: Record<string, unknown> | null = null;
  let provenanceMeta: Record<string, unknown> | null = null;

  if (runProvenance) {
    if (provSettled.status === 'fulfilled' && provSettled.value) {
      const p = provSettled.value;
      if (p.success === false) {
        const errs = Array.isArray(p.errors) ? (p.errors as string[]) : [];
        providerErrors.push({
          source: 'provenance_valuation',
          message: errs.join('; ') || asString(p.error) || 'Provenance & valuation lookup failed',
        });
      } else {
        provenanceResult = (p.provenance as Record<string, unknown> | null) ?? null;
        valuationResult = (p.valuation as Record<string, unknown> | null) ?? null;
        provenanceMeta = {
          cached: Boolean(p.cached),
          checkedAt: asString(p.checkedAt) ?? null,
          sandboxMode: Boolean(p.sandboxMode),
          sandboxBlockedRealPlate: Boolean(p.sandboxBlockedRealPlate),
        };
        if (p.sandboxBlockedRealPlate) {
          sandboxNotices.push(
            'One Auto API is currently in sandbox mode: live Experian AutoCheck & Brego valuation are withheld on real UK plates to prevent fictional data. Test with AB21ABC or switch ONE_AUTO_API_BASE_URL to production.',
          );
        } else if (p.sandboxMode) {
          sandboxNotices.push(
            'One Auto API sandbox test data returned (not live commercial supplier data).',
          );
        }
        const errs = Array.isArray(p.errors) ? (p.errors as string[]) : [];
        for (const msg of errs) {
          providerErrors.push({ source: 'provenance_valuation', message: String(msg) });
        }
      }
    } else if (provSettled.status === 'rejected') {
      providerErrors.push({
        source: 'provenance_valuation',
        message:
          provSettled.reason instanceof Error
            ? provSettled.reason.message
            : 'Provenance & valuation unavailable',
      });
    }
  }

  let salvageResult: Record<string, unknown> | null = null;
  if (runSalvage) {
    if (salvageSettled.status === 'fulfilled' && salvageSettled.value) {
      const s = salvageSettled.value;
      if (s.success === false) {
        providerErrors.push({
          source: 'salvageguide',
          message: asString(s.error) || 'SalvageGuide lookup failed',
        });
      } else {
        salvageResult = {
          salvageFound: Boolean(s.salvageFound),
          records: Array.isArray(s.records) ? s.records : [],
          cached: Boolean(s.cached),
          checkedAt: asString(s.checkedAt) ?? null,
          sandboxMode: Boolean(s.sandboxMode),
        };
        if (s.sandboxMode && !sandboxNotices.length) {
          sandboxNotices.push('SalvageGuide is currently running in One Auto API sandbox mode.');
        }
      }
    } else if (salvageSettled.status === 'rejected') {
      providerErrors.push({
        source: 'salvageguide',
        message:
          salvageSettled.reason instanceof Error
            ? salvageSettled.reason.message
            : 'SalvageGuide unavailable',
      });
    }
  }

  let quickChecks: string[] = [];
  if (runAiWeb) {
    if (quickSettled.status === 'fulfilled' && quickSettled.value) {
      const qc = quickSettled.value;
      if (Array.isArray(qc.top_3_checks)) {
        quickChecks = qc.top_3_checks.filter((s): s is string => typeof s === 'string');
      }
    } else if (quickSettled.status === 'rejected') {
      providerErrors.push({
        source: 'ai_quick_checks',
        message:
          quickSettled.reason instanceof Error
            ? quickSettled.reason.message
            : 'AI quick checks unavailable',
      });
    }
  }

  let osintSummary: Record<string, unknown> | null = null;
  let aiBuyingGuide: unknown = null;
  if (runAiWeb) {
    if (osintSettled.status === 'fulfilled' && osintSettled.value) {
      const o = osintSettled.value;
      aiBuyingGuide = o.premiumFullGuide ?? null;
      osintSummary = {
        executiveSummary: o.executiveSummary ?? null,
        adverts: Array.isArray(o.adverts) ? o.adverts.slice(0, 10) : [],
        sightings: Array.isArray(o.sightings) ? o.sightings.slice(0, 10) : [],
        verifiedPhotos: Array.isArray(o.verifiedPhotos) ? o.verifiedPhotos.slice(0, 12) : [],
        rawCounts: o.rawCounts ?? null,
        cached: Boolean(o.cached),
        fetchedAt: asString(o.fetchedAt) ?? null,
      };
    } else if (osintSettled.status === 'rejected') {
      providerErrors.push({
        source: 'ai_web_osint',
        message:
          osintSettled.reason instanceof Error
            ? osintSettled.reason.message
            : 'AI web search unavailable',
      });
    }
  }

  // Calculate estimated variable cost for endpoints actually triggered (+ payment allocation)
  const calledSet = new Set(endpointsCalled);
  const computedCostPence =
    activeCurrentEndpoints.length > 0
      ? activeCurrentEndpoints.reduce((sum, ep) => {
          const shouldCount = ep.id === 'payment_processing' || calledSet.has(ep.id);
          return shouldCount
            ? sum + effectiveEndpointCostGbpPence(ep, settings.default_vat_rate_bps)
            : sum;
        }, 0)
      : (reserve.unitEstimatedCostPence ?? 295);

  const finalStatus =
    providerErrors.length > 0 || sandboxNotices.length > 0 ? 'partial' : 'completed';

  const snapshot = {
    vehicleData,
    provenance: provenanceResult,
    provenanceMeta,
    valuation: valuationResult,
    salvage: salvageResult,
    quickTop3Checks: quickChecks,
    aiBuyingGuide,
    osint: osintSummary,
    sandboxNotices,
    endpointsCalled,
    mileageUsed: latestMileage ?? 45_000,
    mileageAssumed: latestMileage === undefined,
    generatedAt: new Date().toISOString(),
  };

  await fetch(`${cfg.supabaseUrl}/rest/v1/dealer_reports?id=eq.${encodeURIComponent(reportId)}`, {
    method: 'PATCH',
    headers: { ...headers, Prefer: 'return=minimal' },
    body: JSON.stringify({
      make: make ?? '',
      model: model ?? '',
      year_of_manufacture: yearOfManufacture ?? null,
      status: finalStatus,
      estimated_cost_pence: computedCostPence,
      provider_errors: providerErrors,
      report_snapshot: snapshot,
      completed_at: new Date().toISOString(),
    }),
  });

  // 5. Commit reservation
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
    estimatedCostPence: computedCostPence,
    providerErrors,
    sandboxNotices,
    snapshot,
  });
});
