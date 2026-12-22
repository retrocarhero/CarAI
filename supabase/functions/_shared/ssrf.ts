/**
 * Server-Side Request Forgery (SSRF) protection for external URL & image fetching.
 * Protects Edge Functions (`vehicle-osint`, etc.) against:
 * - Private, loopback, link-local, CGNAT, multicast, reserved, and cloud metadata IPs
 * - Obfuscated numeric/hex/octal IPs and IPv4-mapped IPv6 addresses
 * - Non-standard internal ports and URL credential injection
 * - Malicious 3xx redirects to internal infrastructure (manual redirect loop + revalidation)
 * - DNS rebinding / split-horizon internal DNS answers (validates EVERY A/AAAA record)
 */

export type DnsResolverFn = (
  hostname: string,
  recordType: 'A' | 'AAAA',
) => Promise<string[]>;

export interface SafeFetchOptions {
  timeoutMs: number;
  maxRedirects?: number;
  headers?: Record<string, string>;
  allowedContentTypes?: string[];
  maxBytes?: number;
  rejectOnExceed?: boolean;
  dnsResolver?: DnsResolverFn;
  fetchImpl?: typeof fetch;
}

export interface SafeFetchResult {
  ok: true;
  finalUrl: string;
  status: number;
  contentType: string;
  headers: Headers;
  bytes: Uint8Array;
}

export interface SafeFetchFailure {
  ok: false;
  reason: string;
  blockedBySsrf: boolean;
  status?: number;
}

const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  'localhost.localdomain',
  'ip6-localhost',
  'ip6-loopback',
  'metadata.google.internal',
  'metadata.goog',
  'metadata',
  'instance-data',
  'instance-data.ec2.internal',
]);

const BLOCKED_HOST_SUFFIXES = [
  '.localhost',
  '.local',
  '.internal',
  '.home.arpa',
  '.localdomain',
  '.corp',
  '.lan',
  '.intranet',
];

function parseIpv4ToUint32(ip: string): number | null {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  let value = 0;
  for (const part of parts) {
    // Reject leading zeros (octal ambiguity) and non-decimal characters
    if (!/^(0|[1-9]\d{0,2})$/.test(part)) return null;
    const octet = Number.parseInt(part, 10);
    if (octet < 0 || octet > 255) return null;
    value = ((value << 8) | octet) >>> 0;
  }
  return value;
}

function isBlockedIpv4Uint32(n: number): boolean {
  const a = (n >>> 24) & 0xff;
  const b = (n >>> 16) & 0xff;
  const c = (n >>> 8) & 0xff;

  // 0.0.0.0/8 (unspecified / "this network")
  if (a === 0) return true;
  // 10.0.0.0/8 (RFC 1918 private)
  if (a === 10) return true;
  // 100.64.0.0/10 (RFC 6598 CGNAT / Tailscale / internal cloud)
  if (a === 100 && b >= 64 && b <= 127) return true;
  // 127.0.0.0/8 (loopback)
  if (a === 127) return true;
  // 169.254.0.0/16 (link-local + AWS/GCP/Azure/OCI IMDS 169.254.169.254)
  if (a === 169 && b === 254) return true;
  // 172.16.0.0/12 (RFC 1918 private)
  if (a === 172 && b >= 16 && b <= 31) return true;
  // 192.0.0.0/24 (IETF protocol assignments)
  if (a === 192 && b === 0 && c === 0) return true;
  // 192.0.2.0/24 (TEST-NET-1)
  if (a === 192 && b === 0 && c === 2) return true;
  // 192.88.99.0/24 (6to4 relay)
  if (a === 192 && b === 88 && c === 99) return true;
  // 192.168.0.0/16 (RFC 1918 private)
  if (a === 192 && b === 168) return true;
  // 198.18.0.0/15 (benchmarking)
  if (a === 198 && (b === 18 || b === 19)) return true;
  // 198.51.100.0/24 (TEST-NET-2)
  if (a === 198 && b === 51 && c === 100) return true;
  // 203.0.113.0/24 (TEST-NET-3)
  if (a === 203 && b === 0 && c === 113) return true;
  // 224.0.0.0/4 (multicast) & 240.0.0.0/4 (reserved/broadcast)
  if (a >= 224) return true;

  return false;
}

function expandIpv6Groups(raw: string): number[] | null {
  let addr = raw.trim().toLowerCase();
  if (addr.startsWith('[') && addr.endsWith(']')) {
    addr = addr.slice(1, -1);
  }
  // Strip IPv6 zone identifier (e.g. fe80::1%eth0)
  const zoneIdx = addr.indexOf('%');
  if (zoneIdx !== -1) addr = addr.slice(0, zoneIdx);

  if (!addr || addr.includes(':::')) return null;

  // Handle embedded IPv4 suffix (e.g. ::ffff:127.0.0.1 or 64:ff9b::169.254.169.254)
  const lastColon = addr.lastIndexOf(':');
  if (lastColon !== -1 && addr.slice(lastColon + 1).includes('.')) {
    const ipv4 = parseIpv4ToUint32(addr.slice(lastColon + 1));
    if (ipv4 === null) return null;
    const hi = ((ipv4 >>> 16) & 0xffff).toString(16);
    const lo = (ipv4 & 0xffff).toString(16);
    addr = `${addr.slice(0, lastColon)}:${hi}:${lo}`;
  }

  const doubleParts = addr.split('::');
  if (doubleParts.length > 2) return null;

  const parseSide = (side: string): number[] | null => {
    if (!side) return [];
    const tokens = side.split(':');
    const out: number[] = [];
    for (const tok of tokens) {
      if (!/^[0-9a-f]{1,4}$/.test(tok)) return null;
      out.push(Number.parseInt(tok, 16));
    }
    return out;
  };

  if (doubleParts.length === 1) {
    const groups = parseSide(doubleParts[0]!);
    return groups && groups.length === 8 ? groups : null;
  }

  const left = parseSide(doubleParts[0]!);
  const right = parseSide(doubleParts[1]!);
  if (!left || !right) return null;
  const missing = 8 - (left.length + right.length);
  if (missing < 1) return null;

  return [...left, ...Array<number>(missing).fill(0), ...right];
}

export function isBlockedIpAddress(rawIp: string): boolean {
  const clean = rawIp.trim().replace(/^\[|\]$/g, '');
  if (!clean) return true;

  const ipv4 = parseIpv4ToUint32(clean);
  if (ipv4 !== null) {
    return isBlockedIpv4Uint32(ipv4);
  }

  const groups = expandIpv6Groups(clean);
  if (groups) {
    const allZeroExceptLast =
      groups[0] === 0 &&
      groups[1] === 0 &&
      groups[2] === 0 &&
      groups[3] === 0 &&
      groups[4] === 0 &&
      groups[5] === 0;

    // :: (unspecified) and ::1 (loopback)
    if (allZeroExceptLast && groups[6] === 0 && (groups[7] === 0 || groups[7] === 1)) {
      return true;
    }

    // ::ffff:0:0/96 (IPv4-mapped IPv6) or ::/96 (IPv4-compatible IPv6)
    if (
      groups[0] === 0 &&
      groups[1] === 0 &&
      groups[2] === 0 &&
      groups[3] === 0 &&
      groups[4] === 0 &&
      (groups[5] === 0xffff || groups[5] === 0)
    ) {
      const embeddedV4 = (((groups[6]! << 16) | groups[7]!) >>> 0);
      return isBlockedIpv4Uint32(embeddedV4);
    }

    // 64:ff9b::/96 (NAT64)
    if (
      groups[0] === 0x0064 &&
      groups[1] === 0xff9b &&
      groups[2] === 0 &&
      groups[3] === 0 &&
      groups[4] === 0 &&
      groups[5] === 0
    ) {
      const embeddedV4 = (((groups[6]! << 16) | groups[7]!) >>> 0);
      return isBlockedIpv4Uint32(embeddedV4);
    }

    // fc00::/7 (Unique Local Addresses)
    if ((groups[0]! & 0xfe00) === 0xfc00) return true;
    // fe80::/10 (Link-Local) & fec0::/10 (Deprecated Site-Local)
    if ((groups[0]! & 0xffc0) === 0xfe80 || (groups[0]! & 0xffc0) === 0xfec0) return true;
    // ff00::/8 (Multicast)
    if ((groups[0]! & 0xff00) === 0xff00) return true;
    // 2001:db8::/32 (Documentation)
    if (groups[0] === 0x2001 && groups[1] === 0x0db8) return true;
    // 100::/64 (Discard-Only)
    if (groups[0] === 0x0100 && groups[1] === 0 && groups[2] === 0 && groups[3] === 0) return true;

    return false;
  }

  // Unrecognised IP format -> fail closed
  return true;
}

/**
 * Rejects obfuscated IP notations such as single decimal integers (`2130706433`),
 * hex IPs (`0x7f000001`), octal octets (`0177.0.0.1`), or short dotted forms (`127.1`).
 */
function looksLikeObfuscatedIpHostname(hostname: string): boolean {
  const h = hostname.toLowerCase();
  // Pure numeric / hex single-label host (e.g. 2130706433, 0x7f000001)
  if (/^(0x[0-9a-f]+|0[0-7]+|\d+)$/.test(h)) return true;
  // All labels are numeric/hex/octal (e.g. 127.1, 0177.0.0.1, 0x7f.0.0.1)
  const labels = h.split('.');
  if (labels.length >= 2 && labels.every((lbl) => /^(0x[0-9a-f]+|\d+)$/.test(lbl))) {
    // Allow only canonical decimal IPv4 (validated separately by parseIpv4ToUint32)
    return parseIpv4ToUint32(h) === null;
  }
  return false;
}

export function validateExternalUrlSyntax(
  rawUrl: string,
): { ok: true; url: URL; hostname: string; isIpLiteral: boolean } | { ok: false; reason: string } {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { ok: false, reason: 'Invalid URL syntax.' };
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { ok: false, reason: `Blocked protocol "${parsed.protocol}".` };
  }

  if (parsed.username || parsed.password) {
    return { ok: false, reason: 'URL credentials (userinfo) are not allowed.' };
  }

  // Only standard web ports (80, 443) are permitted
  if (parsed.port && parsed.port !== '80' && parsed.port !== '443') {
    return { ok: false, reason: `Blocked non-standard port ":${parsed.port}".` };
  }

  const hostname = parsed.hostname.replace(/\.$/, '').toLowerCase();
  if (!hostname) {
    return { ok: false, reason: 'Missing hostname.' };
  }

  if (BLOCKED_HOSTNAMES.has(hostname)) {
    return { ok: false, reason: `Blocked internal hostname "${hostname}".` };
  }

  for (const suffix of BLOCKED_HOST_SUFFIXES) {
    if (hostname.endsWith(suffix)) {
      return { ok: false, reason: `Blocked internal domain suffix "${suffix}".` };
    }
  }

  if (looksLikeObfuscatedIpHostname(hostname)) {
    return { ok: false, reason: 'Blocked obfuscated numeric/hex/octal IP hostname.' };
  }

  const unbracketed = hostname.replace(/^\[|\]$/g, '');
  const isIpLiteral =
    parseIpv4ToUint32(unbracketed) !== null || expandIpv6Groups(unbracketed) !== null;

  if (isIpLiteral) {
    if (isBlockedIpAddress(unbracketed)) {
      return { ok: false, reason: `Blocked non-public IP address "${unbracketed}".` };
    }
    return { ok: true, url: parsed, hostname: unbracketed, isIpLiteral: true };
  }

  // Must be a public multi-label domain (rejects single-label internal hostnames like "redis", "postgres", "metadata")
  if (!hostname.includes('.')) {
    return { ok: false, reason: `Blocked single-label internal hostname "${hostname}".` };
  }

  return { ok: true, url: parsed, hostname, isIpLiteral: false };
}

async function defaultDenoDnsResolver(
  hostname: string,
  recordType: 'A' | 'AAAA',
): Promise<string[]> {
  const denoRuntime = (globalThis as unknown as {
    Deno?: { resolveDns?: (query: string, type: 'A' | 'AAAA') => Promise<string[]> };
  }).Deno;
  if (!denoRuntime?.resolveDns) {
    throw new Error('DNS resolver unavailable in current runtime.');
  }
  try {
    return await denoRuntime.resolveDns(hostname, recordType);
  } catch {
    return [];
  }
}

/**
 * Resolves all A and AAAA DNS records for a hostname and fails CLOSED if:
 * - Zero valid public IP addresses resolve
 * - ANY resolved IP address belongs to a private, loopback, link-local, metadata, or reserved range
 */
export async function validateHostnameDnsPublic(
  hostname: string,
  dnsResolver: DnsResolverFn = defaultDenoDnsResolver,
): Promise<{ ok: true; ips: string[] } | { ok: false; reason: string }> {
  const [aSettled, aaaaSettled] = await Promise.allSettled([
    dnsResolver(hostname, 'A'),
    dnsResolver(hostname, 'AAAA'),
  ]);

  const resolvedIps: string[] = [];
  if (aSettled.status === 'fulfilled' && Array.isArray(aSettled.value)) {
    resolvedIps.push(...aSettled.value);
  }
  if (aaaaSettled.status === 'fulfilled' && Array.isArray(aaaaSettled.value)) {
    resolvedIps.push(...aaaaSettled.value);
  }

  if (resolvedIps.length === 0) {
    return { ok: false, reason: `DNS resolution returned no public addresses for "${hostname}".` };
  }

  for (const ip of resolvedIps) {
    if (isBlockedIpAddress(ip)) {
      return {
        ok: false,
        reason: `DNS resolved "${hostname}" to blocked non-public address "${ip}".`,
      };
    }
  }

  return { ok: true, ips: resolvedIps };
}

async function readStreamBounded(
  res: Response,
  maxBytes: number,
  rejectOnExceed: boolean,
): Promise<Uint8Array | null> {
  if (!res.body) return null;
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;

      if (total + value.byteLength > maxBytes) {
        if (rejectOnExceed) {
          await reader.cancel().catch(() => {});
          return null;
        }
        const remaining = maxBytes - total;
        if (remaining > 0) {
          chunks.push(value.subarray(0, remaining));
          total += remaining;
        }
        await reader.cancel().catch(() => {});
        break;
      }

      chunks.push(value);
      total += value.byteLength;
    }
  } catch {
    await reader.cancel().catch(() => {});
    return null;
  }

  if (total === 0) return null;
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return merged;
}

/**
 * SSRF-hardened external HTTP fetch with manual redirect revalidation, DNS verification,
 * content-type enforcement, strict timeout, and bounded streaming body read.
 */
export async function safeExternalFetch(
  initialUrl: string,
  options: SafeFetchOptions,
): Promise<SafeFetchResult | SafeFetchFailure> {
  const maxRedirects = options.maxRedirects ?? 3;
  const maxBytes = options.maxBytes ?? 512 * 1024;
  const rejectOnExceed = options.rejectOnExceed ?? true;
  const fetchImpl = options.fetchImpl ?? fetch;
  const dnsResolver = options.dnsResolver ?? defaultDenoDnsResolver;

  let currentUrl = initialUrl;

  for (let hop = 0; hop <= maxRedirects; hop += 1) {
    const syntax = validateExternalUrlSyntax(currentUrl);
    if (!syntax.ok) {
      return { ok: false, reason: syntax.reason, blockedBySsrf: true };
    }

    if (!syntax.isIpLiteral) {
      const dnsCheck = await validateHostnameDnsPublic(syntax.hostname, dnsResolver);
      if (!dnsCheck.ok) {
        return { ok: false, reason: dnsCheck.reason, blockedBySsrf: true };
      }
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), options.timeoutMs);

    try {
      const res = await fetchImpl(syntax.url.toString(), {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers: options.headers,
      });

      // Handle 3xx redirects explicitly so EVERY hop is re-validated against SSRF & DNS
      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get('location');
        await res.body?.cancel().catch(() => {});
        if (!location) {
          return { ok: false, reason: 'Redirect missing Location header.', blockedBySsrf: false, status: res.status };
        }
        if (hop >= maxRedirects) {
          return { ok: false, reason: 'Exceeded maximum allowed redirects.', blockedBySsrf: true, status: res.status };
        }
        try {
          currentUrl = new URL(location, syntax.url).toString();
        } catch {
          return { ok: false, reason: 'Malformed redirect Location URL.', blockedBySsrf: true, status: res.status };
        }
        continue;
      }

      if (!res.ok) {
        await res.body?.cancel().catch(() => {});
        return { ok: false, reason: `Upstream returned HTTP ${res.status}.`, blockedBySsrf: false, status: res.status };
      }

      const contentType = (res.headers.get('content-type') ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
      if (options.allowedContentTypes && options.allowedContentTypes.length > 0) {
        const matched = options.allowedContentTypes.some((allowed) =>
          allowed.endsWith('/') ? contentType.startsWith(allowed) : contentType === allowed,
        );
        if (!matched) {
          await res.body?.cancel().catch(() => {});
          return {
            ok: false,
            reason: `Disallowed content-type "${contentType || 'unknown'}".`,
            blockedBySsrf: false,
            status: res.status,
          };
        }
      }

      const declaredLength = Number.parseInt(res.headers.get('content-length') ?? '', 10);
      if (rejectOnExceed && Number.isFinite(declaredLength) && declaredLength > maxBytes) {
        await res.body?.cancel().catch(() => {});
        return {
          ok: false,
          reason: `Response Content-Length (${declaredLength}) exceeds ${maxBytes} bytes limit.`,
          blockedBySsrf: false,
          status: res.status,
        };
      }

      const bytes = await readStreamBounded(res, maxBytes, rejectOnExceed);
      if (!bytes || bytes.byteLength === 0) {
        return {
          ok: false,
          reason: 'Empty response or body exceeded maximum byte limit.',
          blockedBySsrf: false,
          status: res.status,
        };
      }

      return {
        ok: true,
        finalUrl: syntax.url.toString(),
        status: res.status,
        contentType,
        headers: res.headers,
        bytes,
      };
    } catch (err) {
      const isAbort = err instanceof DOMException && err.name === 'AbortError';
      return {
        ok: false,
        reason: isAbort ? 'External request timed out.' : 'External fetch failed.',
        blockedBySsrf: false,
      };
    } finally {
      clearTimeout(timer);
    }
  }

  return { ok: false, reason: 'Redirect loop terminated.', blockedBySsrf: true };
}
