import { errorResponse, handleCorsPreflight, jsonResponse } from '../_shared/cors.ts';
import { checkUserRateLimit, logApiUsage, requireAuthenticatedUser } from '../_shared/auth.ts';
import { checkVehiclePaidAccess } from '../_shared/entitlements.ts';
import { verifyInternalTradeReportCall } from '../_shared/trade.ts';
import type { GeminiGenerateContentResponse } from '../_shared/types.ts';

const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite';
const GEMINI_TIMEOUT_MS = 22_000;

interface AdvertCrossCheckRequest {
  mode: 'advert_crosscheck';
  vrm: string;
  advertText?: string;
  advertUrl?: string;
  imageBase64?: string;
  mimeType?: 'image/jpeg' | 'image/png' | 'image/webp';
  officialFacts: {
    vehicleDesc?: string;
    colour?: string;
    fuelType?: string;
    engineCapacity?: number;
    yearOfManufacture?: number;
    taxStatus?: string;
    motStatus?: string;
    motExpiryDate?: string;
    latestMileage?: number;
    dateOfLastV5C?: string;
    previousKeepers?: number | null;
    motSummary?: string;
    salvageSummary?: string;
    provenanceSummary?: string;
  };
}

interface PhotoDiagnoseRequest {
  mode: 'photo_diagnose';
  vrm: string;
  vehicleDesc?: string;
  userNote?: string;
  imageBase64: string;
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
}

type CopilotRequest = AdvertCrossCheckRequest | PhotoDiagnoseRequest;

const ADVERT_CROSSCHECK_SCHEMA = {
  type: 'OBJECT',
  properties: {
    trustScore: { type: 'INTEGER' },
    verdict: { type: 'STRING' },
    contradictions: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          severity: { type: 'STRING', enum: ['High', 'Medium', 'Low'] },
          sellerClaim: { type: 'STRING' },
          officialRecord: { type: 'STRING' },
          buyerAdvice: { type: 'STRING' },
        },
        required: ['severity', 'sellerClaim', 'officialRecord', 'buyerAdvice'],
      },
    },
    verifiedClaims: {
      type: 'ARRAY',
      items: { type: 'STRING' },
    },
    questionsToAskSeller: {
      type: 'ARRAY',
      items: { type: 'STRING' },
    },
  },
  required: ['trustScore', 'verdict', 'contradictions', 'verifiedClaims', 'questionsToAskSeller'],
} as const;

const PHOTO_DIAGNOSE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    subjectIdentified: { type: 'STRING' },
    severity: { type: 'STRING', enum: ['High', 'Medium', 'Low', 'OK'] },
    safeToDrive: { type: 'BOOLEAN' },
    diagnosis: { type: 'STRING' },
    estUkRepairCostGbp: { type: 'STRING' },
    recommendedAction: { type: 'STRING' },
  },
  required: [
    'subjectIdentified',
    'severity',
    'safeToDrive',
    'diagnosis',
    'estUkRepairCostGbp',
    'recommendedAction',
  ],
} as const;

async function callGemini(
  parts: Array<
    | { text: string }
    | { inlineData: { mimeType: 'image/jpeg' | 'image/png' | 'image/webp'; data: string } }
  >,
  responseSchema: Record<string, unknown>,
): Promise<unknown> {
  const apiKey = Deno.env.get('GEMINI_API_KEY')?.trim();
  if (!apiKey) {
    throw new Error('Server misconfiguration: GEMINI_API_KEY is not set.');
  }

  const model = Deno.env.get('GEMINI_MODEL')?.trim() || DEFAULT_GEMINI_MODEL;
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), GEMINI_TIMEOUT_MS);

  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      signal: controller.signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ role: 'user', parts }],
        generationConfig: {
          temperature: 0.2,
          responseMimeType: 'application/json',
          responseSchema,
        },
      }),
    });

    if (!res.ok) {
      const errTxt = await res.text().catch(() => '');
      throw new Error(`Gemini returned HTTP ${res.status}: ${errTxt.slice(0, 200)}`);
    }

    const payload = (await res.json()) as GeminiGenerateContentResponse;
    const rawText = payload.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!rawText) {
      throw new Error('Gemini returned an empty response.');
    }

    return JSON.parse(rawText);
  } finally {
    clearTimeout(timer);
  }
}

Deno.serve(async (req: Request): Promise<Response> => {
  const preflight = handleCorsPreflight(req);
  if (preflight) return preflight;

  if (req.method !== 'POST') {
    return errorResponse('Method not allowed. Use POST.', 405);
  }

  const startedAt = Date.now();
  let body: CopilotRequest;
  try {
    body = (await req.json()) as CopilotRequest;
  } catch {
    return errorResponse('Invalid JSON request body.', 400);
  }

  const normalisedVrm = (body.vrm ?? '').trim().toUpperCase().replace(/\s+/g, '');
  const internalTrade = await verifyInternalTradeReportCall(req, normalisedVrm);
  let effectiveUserId: string;
  if (internalTrade.ok) {
    effectiveUserId = internalTrade.userId;
  } else {
    const auth = await requireAuthenticatedUser(req);
    if (!auth.ok) {
      return errorResponse(auth.message, auth.status);
    }
    effectiveUserId = auth.user.id;

    const withinLimit = await checkUserRateLimit(effectiveUserId, 'viewing-copilot', 40);
    if (!withinLimit) {
      return errorResponse('Hourly Viewing Co-Pilot rate limit exceeded.', 429);
    }

    const access = await checkVehiclePaidAccess(auth.user, normalisedVrm);
    if (!access.allowed) {
      return errorResponse(
        access.reason || 'On-Site Viewing Co-Pilot requires Buyer Pass or Trade Pro.',
        403,
      );
    }
  }

  try {
    if (body.mode === 'advert_crosscheck') {
      const advertText = (body.advertText ?? '').trim().slice(0, 8_000);
      const advertUrl = (body.advertUrl ?? '').trim().slice(0, 500);
      if (!advertText && !body.imageBase64) {
        return errorResponse('Paste advert text or attach a screenshot of the listing.', 400);
      }

      const f = body.officialFacts ?? {};
      const prompt = `You are a sharp UK motor-trade vehicle auditor checking a car sales advert against official DVLA, DVSA MOT, V5C, and provenance records.

OFFICIAL RECORDS FOR ${body.vrm}:
- Vehicle: ${f.vehicleDesc ?? 'Unknown'} (${f.yearOfManufacture ?? 'Unknown year'}, ${f.colour ?? 'Unknown colour'}, ${f.engineCapacity ? `${f.engineCapacity}cc` : ''} ${f.fuelType ?? ''})
- Road Tax: ${f.taxStatus ?? 'Unknown'} | MOT: ${f.motStatus ?? 'Unknown'} (Expires: ${f.motExpiryDate ?? 'Unknown'})
- Latest Recorded MOT Mileage: ${typeof f.latestMileage === 'number' ? `${f.latestMileage.toLocaleString('en-GB')} miles` : 'Unknown'}
- Latest V5C Issued: ${f.dateOfLastV5C ?? 'Unknown'}
- Recorded Previous Keepers: ${f.previousKeepers ?? 'Unknown'}
- MOT Advisories & Gaps: ${f.motSummary ?? 'None provided'}
- Salvage History: ${f.salvageSummary ?? 'None recorded'}
- Provenance (Finance/Stolen/Write-Off): ${f.provenanceSummary ?? 'Not available'}

SELLER ADVERT ${advertUrl ? `(${advertUrl})` : ''}:
${advertText || '(See attached advert screenshot)'}

RULES:
- Flag EVERY contradiction or omission between the seller's claims (mileage, owners, FSH, HPI clear, immaculate/no advisories, MOT length, colour, spec) and the official records above.
- Never invent official records not supplied above.
- Give a trustScore from 0 to 100 (100 = fully consistent with records; <50 = major discrepancies).
- Return 3-5 sharp, specific questions the buyer should ask the seller before handing over money.`;

      const parts: Array<
        | { text: string }
        | { inlineData: { mimeType: 'image/jpeg' | 'image/png' | 'image/webp'; data: string } }
      > = [{ text: prompt }];

      if (body.imageBase64 && body.mimeType) {
        parts.push({
          inlineData: {
            mimeType: body.mimeType,
            data: body.imageBase64,
          },
        });
      }

      const result = await callGemini(
        parts,
        ADVERT_CROSSCHECK_SCHEMA as unknown as Record<string, unknown>,
      );
      await logApiUsage({
        userId: effectiveUserId,
        functionName: 'viewing-copilot',
        provider: 'gemini',
        vrm: normalisedVrm,
        statusCode: 200,
        latencyMs: Date.now() - startedAt,
        estCostPence: 0.2,
      });
      return jsonResponse({ success: true, mode: 'advert_crosscheck', result });
    }

    if (body.mode === 'photo_diagnose') {
      if (!body.imageBase64 || !body.mimeType) {
        return errorResponse('Attach a photo of the dashboard light, tyre, brake, or fault.', 400);
      }

      const prompt = `You are a UK master automotive technician inspecting an on-site viewing photo taken by a buyer looking at ${body.vehicleDesc || 'a UK used car'} (${body.vrm}).
Buyer note: ${body.userNote?.trim() || 'Inspect this photo for mechanical faults, wear, dashboard warning lights, tyre DOT age/tread, brake lip/corrosion, fluid leaks, paint/panel mismatch, or service history gaps.'}

RULES:
- Identify exactly what is shown (e.g., "Amber Engine Management Light (EML) + DPF Warning", "Front Tyre Sidewall — DOT 2418 (8 yrs old) with cracking", "Corroded Rear Brake Disc & Lip").
- Be direct, practical, and honest. If the photo looks healthy/normal, set severity to "OK" and estUkRepairCostGbp to "£0".
- Give realistic UK independent garage repair cost ranges in GBP (£) when a fault or wear item is visible.
- State clearly whether it is safeToDrive and what the buyer should do or deduct from their offer.`;

      const result = await callGemini(
        [
          { text: prompt },
          { inlineData: { mimeType: body.mimeType, data: body.imageBase64 } },
        ],
        PHOTO_DIAGNOSE_SCHEMA as unknown as Record<string, unknown>,
      );

      return jsonResponse({ success: true, mode: 'photo_diagnose', result });
    }

    return errorResponse('Unsupported co-pilot mode.', 400);
  } catch (err) {
    return errorResponse(
      err instanceof Error ? err.message : 'Viewing Co-Pilot request failed.',
      502,
    );
  }
});
