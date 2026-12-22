import { isAllowedAppOrigin } from './pricing.ts';

const DEFAULT_FALLBACK_ORIGIN = 'https://carintelligence.co.uk';

export function buildCorsHeaders(req?: Request): Record<string, string> {
  const reqOrigin = req?.headers.get('origin')?.trim() ?? '';
  const allowOrigin =
    reqOrigin && isAllowedAppOrigin(reqOrigin)
      ? reqOrigin
      : reqOrigin
        ? DEFAULT_FALLBACK_ORIGIN
        : DEFAULT_FALLBACK_ORIGIN;

  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Headers':
      'authorization, x-client-info, apikey, content-type, x-idempotency-key',
    'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
    Vary: 'Origin',
  };
}

/** Legacy constant retained for callers that do not pass `req`; defaults to production origin. */
export const CORS_HEADERS: Record<string, string> = buildCorsHeaders();

export function handleCorsPreflight(req: Request): Response | null {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: buildCorsHeaders(req) });
  }
  return null;
}

export function jsonResponse<T>(data: T, status = 200, req?: Request): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      ...buildCorsHeaders(req),
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

export function errorResponse(
  message: string,
  status = 400,
  details?: Record<string, unknown>,
  req?: Request,
): Response {
  return jsonResponse(
    {
      error: message,
      ...(details ? { details } : {}),
    },
    status,
    req,
  );
}
