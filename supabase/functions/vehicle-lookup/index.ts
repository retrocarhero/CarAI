import { errorResponse, handleCorsPreflight, jsonResponse } from '../_shared/cors.ts';
import {
  checkPublicRateLimit,
  checkUserRateLimit,
  hashClientIp,
  logApiUsage,
  requireAuthenticatedUser,
  sanitizeClientError,
} from '../_shared/auth.ts';
import { getDvsaAccessToken } from '../_shared/dvsaAuth.ts';
import { resolveUserEntitlement } from '../_shared/entitlements.ts';
import { isVerifiedInternalServiceKey } from '../_shared/trade.ts';
import { evaluateRedFlags } from '../_shared/redFlags.ts';
import type {
  DvlaVehicleRecord,
  DvsaMotHistoryRecord,
  MotDefect,
  MotDefectType,
  MotTestRecord,
  SourceError,
  SupplierCheckStatus,
  VehicleLookupBatchResponse,
  VehicleLookupRequest,
  VehicleLookupResponse,
} from '../_shared/types.ts';
import { formatUkVrm, isValidUkVrm, normaliseVrm } from '../_shared/vrm.ts';

const DEFAULT_DVLA_VES_URL =
  'https://driver-vehicle-licensing.api.gov.uk/vehicle-enquiry/v1/vehicles';
const DVSA_MOT_BASE_URL =
  'https://history.mot.api.gov.uk/v1/trade/vehicles/registration';

const MAX_BATCH_SIZE = 20;
const UPSTREAM_TIMEOUT_MS = 12_000;

interface RawDvlaResponse {
  registrationNumber?: string;
  make?: string;
  colour?: string;
  fuelType?: string;
  engineCapacity?: number;
  yearOfManufacture?: number;
  monthOfFirstRegistration?: string;
  taxStatus?: string;
  taxDueDate?: string;
  motStatus?: string;
  motExpiryDate?: string;
  dateOfLastV5CIssued?: string;
  markedForExport?: boolean;
  wheelplan?: string;
  co2Emissions?: number;
  euroStatus?: string;
  typeApproval?: string;
  revenueWeight?: number;
  errors?: Array<{ title?: string; detail?: string }>;
}

interface RawDvsaDefect {
  text?: string;
  type?: string;
  dangerous?: boolean;
}

interface RawDvsaMotTest {
  completedDate?: string;
  testResult?: string;
  expiryDate?: string;
  odometerValue?: string | number;
  odometerUnit?: string;
  odometerResultType?: string;
  motTestNumber?: string;
  defects?: RawDvsaDefect[];
  rfrAndComments?: RawDvsaDefect[];
}

interface RawDvsaResponse {
  registration?: string;
  make?: string;
  model?: string;
  firstUsedDate?: string;
  fuelType?: string;
  primaryColour?: string;
  motTests?: RawDvsaMotTest[];
  errorMessage?: string;
}

function normaliseDefectType(raw?: string): MotDefectType {
  const upper = (raw ?? 'ADVISORY').toUpperCase();
  if (
    upper === 'DANGEROUS' ||
    upper === 'MAJOR' ||
    upper === 'MINOR' ||
    upper === 'ADVISORY' ||
    upper === 'PRS' ||
    upper === 'USER ENTERED'
  ) {
    return upper;
  }
  if (upper === 'FAIL') return 'MAJOR';
  return 'ADVISORY';
}

function mapDvlaRecord(raw: RawDvlaResponse, fallbackVrm: string): DvlaVehicleRecord {
  return {
    registrationNumber: raw.registrationNumber ?? fallbackVrm,
    make: raw.make ?? 'UNKNOWN',
    colour: raw.colour ?? 'UNKNOWN',
    fuelType: raw.fuelType ?? 'UNKNOWN',
    engineCapacity: raw.engineCapacity,
    yearOfManufacture: raw.yearOfManufacture ?? 0,
    monthOfFirstRegistration: raw.monthOfFirstRegistration,
    taxStatus: raw.taxStatus ?? 'Unknown',
    taxDueDate: raw.taxDueDate,
    motStatus: raw.motStatus ?? 'Unknown',
    motExpiryDate: raw.motExpiryDate,
    dateOfLastV5CIssued: raw.dateOfLastV5CIssued,
    markedForExport: Boolean(raw.markedForExport),
    wheelplan: raw.wheelplan,
    co2Emissions: raw.co2Emissions,
    euroStatus: raw.euroStatus,
    typeApproval: raw.typeApproval,
    revenueWeight: raw.revenueWeight,
  };
}

function mapDvsaRecord(raw: RawDvsaResponse, fallbackVrm: string): DvsaMotHistoryRecord {
  const motTests: MotTestRecord[] = (raw.motTests ?? []).map((test) => {
    const rawDefects = test.defects ?? test.rfrAndComments ?? [];
    const defects: MotDefect[] = rawDefects.map((d) => ({
      text: d.text?.trim() ?? '',
      type: normaliseDefectType(d.type),
      dangerous: Boolean(d.dangerous) || d.type?.toUpperCase() === 'DANGEROUS',
    }));

    const parsedOdo =
      typeof test.odometerValue === 'number'
        ? test.odometerValue
        : typeof test.odometerValue === 'string' && test.odometerValue.trim() !== ''
          ? Number.parseInt(test.odometerValue, 10)
          : undefined;

    const unit = test.odometerUnit?.toUpperCase() === 'KM' ? 'KM' : 'MI';

    return {
      completedDate: test.completedDate ?? '',
      testResult: test.testResult?.toUpperCase() === 'FAILED' ? 'FAILED' : 'PASSED',
      expiryDate: test.expiryDate,
      odometerValue:
        typeof parsedOdo === 'number' && Number.isFinite(parsedOdo) ? parsedOdo : undefined,
      odometerUnit: unit,
      odometerResultType:
        test.odometerResultType === 'UNREADABLE' || test.odometerResultType === 'NO_ODOMETER'
          ? test.odometerResultType
          : 'READ',
      motTestNumber: test.motTestNumber,
      defects,
    };
  });

  return {
    registration: raw.registration ?? fallbackVrm,
    make: raw.make ?? 'UNKNOWN',
    model: raw.model ?? 'UNKNOWN',
    firstUsedDate: raw.firstUsedDate,
    fuelType: raw.fuelType,
    primaryColour: raw.primaryColour,
    motTests,
  };
}

async function fetchDvlaVes(vrm: string): Promise<DvlaVehicleRecord> {
  const apiKey = Deno.env.get('DVLA_API_KEY');
  if (!apiKey) {
    throw Object.assign(new Error('DVLA VES credentials are not configured.'), {
      statusCode: 503,
      checkStatus: 'unavailable' as SupplierCheckStatus,
    });
  }

  const dvlaUrl = Deno.env.get('DVLA_API_URL')?.trim() || DEFAULT_DVLA_VES_URL;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS);

  try {
    const res = await fetch(dvlaUrl, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'x-api-key': apiKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ registrationNumber: vrm }),
    });

    const payload = (await res.json().catch(() => null)) as RawDvlaResponse | null;
    if (!res.ok) {
      const detail =
        res.status === 403
          ? 'DVLA VES returned HTTP 403 (verify DVLA production credentials).'
          : sanitizeClientError(
              payload?.errors?.[0]?.detail ?? payload?.errors?.[0]?.title,
              `DVLA VES returned HTTP ${res.status}`,
            );
      throw Object.assign(new Error(detail), {
        statusCode: res.status,
        checkStatus: 'unavailable' as SupplierCheckStatus,
      });
    }

    if (!payload || typeof payload !== 'object' || (!payload.registrationNumber && !payload.make)) {
      throw Object.assign(new Error('DVLA VES returned an invalid or empty vehicle payload.'), {
        statusCode: 502,
        checkStatus: 'invalid_response' as SupplierCheckStatus,
      });
    }

    return mapDvlaRecord(payload, vrm);
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw Object.assign(new Error('DVLA VES request timed out.'), {
        statusCode: 504,
        checkStatus: 'supplier_timeout' as SupplierCheckStatus,
      });
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchDvsaMot(vrm: string, retryOn401 = true): Promise<DvsaMotHistoryRecord> {
  const apiKey = Deno.env.get('DVSA_API_KEY');
  if (!apiKey) {
    throw Object.assign(new Error('DVSA MOT credentials are not configured.'), {
      statusCode: 503,
      checkStatus: 'unavailable' as SupplierCheckStatus,
    });
  }

  const accessToken = await getDvsaAccessToken(!retryOn401);
  const url = `${DVSA_MOT_BASE_URL}/${encodeURIComponent(vrm)}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS);

  try {
    const res = await fetch(url, {
      method: 'GET',
      signal: controller.signal,
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'X-API-Key': apiKey,
        Accept: 'application/json',
      },
    });

    if (res.status === 401 && retryOn401) {
      clearTimeout(timer);
      return fetchDvsaMot(vrm, false);
    }

    const payload = (await res.json().catch(() => null)) as RawDvsaResponse | null;
    if (!res.ok) {
      const detail = sanitizeClientError(
        payload?.errorMessage,
        `DVSA MOT API returned HTTP ${res.status}`,
      );
      throw Object.assign(new Error(detail), {
        statusCode: res.status,
        checkStatus: 'unavailable' as SupplierCheckStatus,
      });
    }

    if (!payload || typeof payload !== 'object' || (!payload.registration && !payload.make && !Array.isArray(payload.motTests))) {
      throw Object.assign(new Error('DVSA MOT API returned an invalid or empty payload.'), {
        statusCode: 502,
        checkStatus: 'invalid_response' as SupplierCheckStatus,
      });
    }

    return mapDvsaRecord(payload, vrm);
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw Object.assign(new Error('DVSA MOT API request timed out.'), {
        statusCode: 504,
        checkStatus: 'supplier_timeout' as SupplierCheckStatus,
      });
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

async function lookupSingleVehicle(rawVrm: string): Promise<VehicleLookupResponse> {
  const normalised = normaliseVrm(rawVrm);
  const errors: SourceError[] = [];

  const [dvlaResult, dvsaResult] = await Promise.allSettled([
    fetchDvlaVes(normalised),
    fetchDvsaMot(normalised),
  ]);

  let dvla: DvlaVehicleRecord | null = null;
  let dvsa: DvsaMotHistoryRecord | null = null;
  let dvlaStatus: SupplierCheckStatus = 'unavailable';
  let dvsaStatus: SupplierCheckStatus = 'unavailable';

  if (dvlaResult.status === 'fulfilled') {
    dvla = dvlaResult.value;
    dvlaStatus = dvla.markedForExport ? 'verified_adverse' : 'verified_clear';
  } else {
    const err = dvlaResult.reason as Error & { statusCode?: number; checkStatus?: SupplierCheckStatus };
    dvlaStatus = err?.checkStatus ?? 'unavailable';
    errors.push({
      source: 'dvla',
      message: err?.message ?? 'DVLA VES lookup failed',
      statusCode: err?.statusCode,
    });
  }

  if (dvsaResult.status === 'fulfilled') {
    dvsa = dvsaResult.value;
    dvsaStatus = 'verified_clear';
  } else {
    const err = dvsaResult.reason as Error & { statusCode?: number; checkStatus?: SupplierCheckStatus };
    dvsaStatus = err?.checkStatus ?? 'unavailable';
    errors.push({
      source: 'dvsa',
      message: err?.message ?? 'DVSA MOT history lookup failed',
      statusCode: err?.statusCode,
    });
  }

  const redFlags = evaluateRedFlags(dvla, dvsa);
  if (dvsa && redFlags.some((f) => f.severity === 'critical' && (f.code === 'MILEAGE_DISCREPANCY' || f.code === 'EXPIRED_MOT'))) {
    dvsaStatus = 'verified_adverse';
  }

  return {
    vrm: formatUkVrm(normalised),
    normalisedVrm: normalised,
    dvla,
    dvsa,
    redFlags,
    errors,
    checkStatuses: {
      dvla: dvlaStatus,
      dvsa: dvsaStatus,
    },
    fetchedAt: new Date().toISOString(),
  };
}

Deno.serve(async (req: Request): Promise<Response> => {
  const preflight = handleCorsPreflight(req);
  if (preflight) return preflight;

  if (req.method !== 'POST') {
    return errorResponse('Method not allowed. Use POST.', 405, undefined, req);
  }

  let body: VehicleLookupRequest;
  const startedAt = Date.now();

  try {
    body = (await req.json()) as VehicleLookupRequest;
  } catch {
    return errorResponse('Invalid JSON request body.', 400, undefined, req);
  }

  const internalService = isVerifiedInternalServiceKey(req);
  const auth = internalService
    ? ({ ok: false, status: 401, message: 'Internal call' } as const)
    : await requireAuthenticatedUser(req);
  let publicIpHash: string | null = null;

  // Batch mode: { vrms: string[] } — always requires authentication + fail-closed rate limit
  if ('vrms' in body && Array.isArray(body.vrms)) {
    if (!auth.ok) {
      return errorResponse(auth.message, auth.status, undefined, req);
    }

    const withinLimit = await checkUserRateLimit(auth.user.id, 'vehicle-lookup', 120, {
      failClosed: true,
    });
    if (!withinLimit) {
      return errorResponse(
        'Hourly DVLA/DVSA lookup rate limit exceeded. Please wait before retrying.',
        429,
        undefined,
        req,
      );
    }
    const cleaned = Array.from(new Set(body.vrms.map(normaliseVrm).filter(isValidUkVrm))).slice(
      0,
      MAX_BATCH_SIZE,
    );

    if (cleaned.length === 0) {
      return errorResponse('Provide at least one valid UK VRM in vrms[].', 400, undefined, req);
    }

    const settled = await Promise.allSettled(cleaned.map((v) => lookupSingleVehicle(v)));
    const results: VehicleLookupResponse[] = settled.map((item, idx) => {
      if (item.status === 'fulfilled') return item.value;
      const vrm = cleaned[idx] ?? '';
      return {
        vrm: formatUkVrm(vrm),
        normalisedVrm: vrm,
        dvla: null,
        dvsa: null,
        redFlags: [],
        errors: [
          {
            source: 'dvla',
            message:
              item.reason instanceof Error ? item.reason.message : 'Unexpected lookup error',
          },
        ],
        checkStatuses: {
          dvla: 'unavailable',
          dvsa: 'unavailable',
        },
        fetchedAt: new Date().toISOString(),
      };
    });

    await logApiUsage({
      userId: auth.user.id,
      functionName: 'vehicle-lookup',
      provider: 'dvla_dvsa',
      vrm: cleaned[0] ?? null,
      statusCode: 200,
      latencyMs: Date.now() - startedAt,
      estCostPence: 0,
    });

    const response: VehicleLookupBatchResponse = {
      results,
      fetchedAt: new Date().toISOString(),
    };
    return jsonResponse(response, 200, req);
  }

  // Single mode: { vrm: string }
  // Allows unauthenticated free consumer preview (DVLA VES + DVSA MOT only, £0 upstream cost)
  // guarded by a strict fail-closed IP-hashed hourly rate limit.
  if ('vrm' in body && typeof body.vrm === 'string') {
    const clean = normaliseVrm(body.vrm);
    if (!isValidUkVrm(clean)) {
      return errorResponse('Invalid UK vehicle registration mark.', 400, undefined, req);
    }

    if (internalService) {
      // Authorised internal call from trade-report or partner-api (rate-limited upstream)
    } else if (auth.ok) {
      const entitlement = await resolveUserEntitlement(auth.user);
      const userHourlyLimit = entitlement.planTier === 'trade_pro' ? 120 : 60;
      const withinLimit = await checkUserRateLimit(auth.user.id, 'vehicle-lookup', userHourlyLimit, {
        failClosed: true,
      });
      if (!withinLimit) {
        return errorResponse(
          'Hourly DVLA/DVSA lookup rate limit exceeded. Please wait before retrying.',
          429,
          undefined,
          req,
        );
      }
    } else {
      publicIpHash = await hashClientIp(req);
      const withinPublicLimit = await checkPublicRateLimit(
        publicIpHash,
        'vehicle-lookup-public',
        15,
        { failClosed: true },
      );
      if (!withinPublicLimit) {
        return errorResponse(
          'You have reached the hourly guest lookup limit (15 checks). Sign in for higher limits.',
          429,
          undefined,
          req,
        );
      }
    }

    const result = await lookupSingleVehicle(clean);
    await logApiUsage({
      userId: auth.ok ? auth.user.id : null,
      clientIpHash: publicIpHash,
      functionName: auth.ok ? 'vehicle-lookup' : 'vehicle-lookup-public',
      provider: 'dvla_dvsa',
      vrm: clean,
      statusCode: 200,
      latencyMs: Date.now() - startedAt,
      estCostPence: 0,
    });
    return jsonResponse(result, 200, req);
  }

  return errorResponse('Request body must contain either "vrm" or "vrms".', 400, undefined, req);
});
