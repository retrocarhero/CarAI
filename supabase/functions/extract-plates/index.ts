import { errorResponse, handleCorsPreflight, jsonResponse } from '../_shared/cors.ts';
import {
  checkOperationalSpendCap,
  checkUserRateLimit,
  logApiUsage,
  requireAuthenticatedUser,
  sanitizeClientError,
} from '../_shared/auth.ts';
import type {
  ExtractedPlate,
  ExtractPlatesRequest,
  ExtractPlatesResponse,
  GeminiGenerateContentResponse,
} from '../_shared/types.ts';
import { formatUkVrm, hasAmbiguousChars, isValidUkVrm, normaliseVrm } from '../_shared/vrm.ts';

const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite';
const MAX_BASE64_LENGTH = 8 * 1024 * 1024; // ~6MB image limit after client 1600px compression

const EXTRACTION_PROMPT = `You are a specialist UK ANPR / vehicle registration mark (VRM) vision extractor.
Inspect the image carefully and locate EVERY UK vehicle registration plate visible anywhere in the frame, including:
- Front and rear plates (white or yellow)
- Partial or steeply angled vehicles
- Dealer / forecourt / show plates with valid UK registrations
- Dateless / cherished / private plates (e.g. "100 BMW", "M3 XXX", "A1")
- Northern Ireland plates (e.g. "IGZ 1234", "AZ 999")
- Background or parked cars where characters are still legible

For each detected plate return:
- rawText: the exact text visible on the plate
- normalised: uppercase alphanumeric only, no spaces or punctuation
- formatted: properly spaced UK format (e.g. "AB12 CDE")
- confidence: float between 0 and 1
- vehicleHint: concise description of the vehicle and frame position (e.g. "Silver BMW 3 Series (front bumper, left bay)")
- ambiguousChars: true if glare, angle, dirt, or font makes characters like 0/O, 1/I, 5/S, 8/B, or 2/Z uncertain

Do NOT invent plates that are completely illegible. If no UK registration plates are visible, return {"plates": []}.`;

const RESPONSE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    plates: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          rawText: { type: 'STRING' },
          normalised: { type: 'STRING' },
          formatted: { type: 'STRING' },
          confidence: { type: 'NUMBER' },
          vehicleHint: { type: 'STRING' },
          ambiguousChars: { type: 'BOOLEAN' },
        },
        required: [
          'rawText',
          'normalised',
          'formatted',
          'confidence',
          'vehicleHint',
          'ambiguousChars',
        ],
      },
    },
  },
  required: ['plates'],
} as const;

interface RawGeminiPlatePayload {
  plates?: Array<Partial<ExtractedPlate>>;
}

Deno.serve(async (req: Request): Promise<Response> => {
  const preflight = handleCorsPreflight(req);
  if (preflight) return preflight;

  if (req.method !== 'POST') {
    return errorResponse('Method not allowed. Use POST.', 405);
  }

  const auth = await requireAuthenticatedUser(req);
  if (!auth.ok) {
    return errorResponse(auth.message, auth.status);
  }

  const withinLimit = await checkUserRateLimit(auth.user.id, 'extract-plates', 60, {
    failClosed: true,
  });
  if (!withinLimit) {
    return errorResponse(
      'Hourly camera OCR scan limit exceeded. Please try again shortly.',
      429,
      undefined,
      req,
    );
  }

  const spendGuard = await checkOperationalSpendCap(1);
  if (!spendGuard.allowed) {
    return errorResponse(
      spendGuard.reason || 'Camera OCR scanning is temporarily paused.',
      503,
      undefined,
      req,
    );
  }

  const geminiApiKey = Deno.env.get('GEMINI_API_KEY');
  if (!geminiApiKey) {
    return errorResponse('Server misconfiguration: OCR service is not configured.', 503, undefined, req);
  }

  let body: ExtractPlatesRequest;
  try {
    body = (await req.json()) as ExtractPlatesRequest;
  } catch {
    return errorResponse('Invalid JSON request body.', 400);
  }

  const rawBase64 = body.imageBase64?.replace(/^data:image\/[a-z+]+;base64,/i, '').trim() ?? '';
  if (!rawBase64) {
    return errorResponse('Missing required field: imageBase64.', 400);
  }

  if (rawBase64.length > MAX_BASE64_LENGTH) {
    return errorResponse(
      'Image payload exceeds server limit. Resize to max 1600px JPEG 0.82 before upload.',
      413,
    );
  }

  const mimeType =
    body.mimeType === 'image/png' || body.mimeType === 'image/webp'
      ? body.mimeType
      : 'image/jpeg';

  const startedAt = performance.now();

  const geminiModel = Deno.env.get('GEMINI_MODEL')?.trim() || DEFAULT_GEMINI_MODEL;

  try {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${geminiModel}:generateContent?key=${encodeURIComponent(geminiApiKey)}`;

    const geminiRes = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [
          {
            role: 'user',
            parts: [
              { text: EXTRACTION_PROMPT },
              {
                inlineData: {
                  mimeType,
                  data: rawBase64,
                },
              },
            ],
          },
        ],
        generationConfig: {
          temperature: 0.1,
          responseMimeType: 'application/json',
          responseSchema: RESPONSE_SCHEMA,
        },
      }),
    });

    const geminiPayload = (await geminiRes
      .json()
      .catch(() => ({}))) as GeminiGenerateContentResponse;

    if (!geminiRes.ok) {
      return errorResponse(
        geminiPayload.error?.message ?? `Gemini API failed with HTTP ${geminiRes.status}`,
        geminiRes.status === 429 ? 429 : 502,
      );
    }

    const rawJsonText = geminiPayload.candidates?.[0]?.content?.parts?.[0]?.text ?? '{"plates":[]}';
    const parsed = JSON.parse(rawJsonText) as RawGeminiPlatePayload;

    const deduped = new Map<string, ExtractedPlate>();
    for (const candidate of parsed.plates ?? []) {
      const normalised = normaliseVrm(candidate.normalised ?? candidate.rawText ?? '');
      if (!isValidUkVrm(normalised)) continue;

      const confidence =
        typeof candidate.confidence === 'number' && Number.isFinite(candidate.confidence)
          ? Math.max(0, Math.min(1, Number(candidate.confidence.toFixed(2))))
          : 0.75;

      const plate: ExtractedPlate = {
        rawText: (candidate.rawText ?? normalised).trim().toUpperCase(),
        normalised,
        formatted: formatUkVrm(normalised),
        confidence,
        vehicleHint: candidate.vehicleHint?.trim() || 'Vehicle in frame',
        ambiguousChars:
          Boolean(candidate.ambiguousChars) ||
          (confidence < 0.9 && hasAmbiguousChars(normalised)),
      };

      const existing = deduped.get(normalised);
      if (!existing || plate.confidence > existing.confidence) {
        deduped.set(normalised, plate);
      }
    }

    const plates = Array.from(deduped.values()).sort((a, b) => b.confidence - a.confidence);

    const processingMs = Math.round(performance.now() - startedAt);
    const response: ExtractPlatesResponse = {
      plates,
      model: geminiModel,
      processingMs,
    };

    await logApiUsage({
      userId: auth.user.id,
      functionName: 'extract-plates',
      provider: 'gemini_vision',
      statusCode: 200,
      latencyMs: processingMs,
      estCostPence: 0.2,
    });

    return jsonResponse(response);
  } catch (err) {
    const message = sanitizeClientError(
      err instanceof Error ? err.message : null,
      'Unexpected OCR extraction error',
    );
    return errorResponse(message, 502, undefined, req);
  }
});
