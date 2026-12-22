function hexFromBytes(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

/**
 * Verifies Stripe HMAC-SHA256 webhook signature header (`Stripe-Signature`).
 * Supports multiple `v1=` signatures (secret rotation) and rejects replays >5 min old.
 */
export async function verifyStripeSignature(
  rawBody: string,
  sigHeader: string,
  secret: string,
  nowEpochSeconds: number = Date.now() / 1000,
): Promise<boolean> {
  if (!sigHeader || !secret) return false;
  let timestamp = '';
  const v1Signatures: string[] = [];

  for (const part of sigHeader.split(',')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key === 't' && !timestamp) timestamp = val;
    if (key === 'v1' && val) v1Signatures.push(val);
  }

  if (!timestamp || v1Signatures.length === 0) return false;

  const tsSeconds = Number.parseInt(timestamp, 10);
  if (!Number.isFinite(tsSeconds) || Math.abs(nowEpochSeconds - tsSeconds) > 300) {
    return false;
  }

  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const signedPayload = `${timestamp}.${rawBody}`;
  const mac = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(signedPayload));
  const expected = hexFromBytes(new Uint8Array(mac));
  return v1Signatures.some((sig) => constantTimeEqual(expected, sig));
}
