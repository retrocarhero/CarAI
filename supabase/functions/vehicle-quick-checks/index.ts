import { errorResponse, handleCorsPreflight, jsonResponse } from '../_shared/cors.ts';
import {
  checkOperationalSpendCap,
  checkUserRateLimit,
  logApiUsage,
  requireAuthenticatedUser,
} from '../_shared/auth.ts';
import { resolveUserEntitlement } from '../_shared/entitlements.ts';
import { verifyInternalTradeReportCall } from '../_shared/trade.ts';
import { generateTop3Checks } from '../_shared/buyingGuide.ts';
import type { VehicleOsintRequest } from '../_shared/types.ts';
import { formatUkVrm, isValidUkVrm, normaliseVrm } from '../_shared/vrm.ts';

interface QuickChecksRequest {
  vrm: string;
  vehicleContext?: VehicleOsintRequest['vehicleContext'];
}

interface QuickChecksResponse {
  vrm: string;
  normalisedVrm: string;
  top_3_checks: string[];
  processingMs: number;
  generatedAt: string;
}

/**
 * Ultra-fast (~1.5-2.5s) standalone endpoint for Free Scan `top_3_checks`.
 * Runs immediately after DVLA/MOT returns — without waiting for Serper web crawling
 * or Gemini Vision photo OCR — so buyers see actionable mechanical priorities right away.
 */
Deno.serve(async (req: Request): Promise<Response> => {
  const preflight = handleCorsPreflight(req);
  if (preflight) return preflight;

  if (req.method !== 'POST') {
    return errorResponse('Method not allowed. Use POST.', 405);
  }

  let body: QuickChecksRequest;
  try {
    body = (await req.json()) as QuickChecksRequest;
  } catch {
    return errorResponse('Invalid JSON request body.', 400);
  }

  const normalised = normaliseVrm(body.vrm ?? '');
  if (!isValidUkVrm(normalised)) {
    return errorResponse('Provide a valid UK registration mark (vrm).', 400);
  }

  const internalTrade = await verifyInternalTradeReportCall(req, normalised);
  let effectiveUserId: string | null = null;
  if (internalTrade.ok) {
    effectiveUserId = internalTrade.userId;
  } else {
    const auth = await requireAuthenticatedUser(req);
    if (!auth.ok) {
      return errorResponse(auth.message, auth.status);
    }
    effectiveUserId = auth.user.id;

    const entitlement = await resolveUserEntitlement(auth.user);
    const hourlyLimit = entitlement.effectivePaid ? 60 : 15;
    const withinLimit = await checkUserRateLimit(
      effectiveUserId,
      'vehicle-quick-checks',
      hourlyLimit,
      { failClosed: true },
    );
    if (!withinLimit) {
      return errorResponse(
        `Hourly AI quick checks limit (${hourlyLimit}/hr) reached. Please wait or unlock a full report.`,
        429,
        undefined,
        req,
      );
    }

    const spendGuard = await checkOperationalSpendCap(1);
    if (!spendGuard.allowed) {
      return errorResponse(
        spendGuard.reason || 'AI quick checks are temporarily paused.',
        503,
        undefined,
        req,
      );
    }
  }

  const formatted = formatUkVrm(normalised);
  const startedAt = Date.now();

  const top3Checks = await generateTop3Checks({
    registration: formatted,
    normalisedRegistration: normalised,
    vehicleContext: body.vehicleContext,
    osintSummary: 'Live web & photo OSINT scan still in progress — base checks on DVLA spec, mileage, and DVSA MOT history.',
  });

  const response: QuickChecksResponse = {
    vrm: formatted,
    normalisedVrm: normalised,
    top_3_checks: top3Checks,
    processingMs: Date.now() - startedAt,
    generatedAt: new Date().toISOString(),
  };

  await logApiUsage({
    userId: effectiveUserId,
    functionName: 'vehicle-quick-checks',
    provider: 'gemini',
    vrm: normalised,
    statusCode: 200,
    latencyMs: Date.now() - startedAt,
    estCostPence: 0.1,
  });

  return jsonResponse(response);
});
