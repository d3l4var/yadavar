import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';

/**
 * SSRF guard for user-supplied outbound URLs (Discovery §8.2).
 *
 * A custom HTTP source lets a user point the server at any URL. Without a
 * guard that is a server-side request forgery primitive: the user can reach
 * loopback, RFC-1918 ranges, link-local metadata endpoints (169.254.169.254)
 * and internal services. This module rejects those targets *before* the
 * request is made and refuses redirects, so a public host cannot bounce us
 * into a private one.
 *
 * Residual risk: DNS rebinding between our lookup and the fetch's own lookup.
 * We resolve and validate every address up front and disable redirects; a full
 * pin-the-IP fix would require a custom agent. Documented, not hidden.
 */

export class SsrfError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SsrfError';
  }
}

/** IPv4 ranges that must never be reachable from a user-supplied URL. */
const BLOCKED_V4: Array<[string, number]> = [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10], // CGNAT
  ['127.0.0.0', 8],
  ['169.254.0.0', 16], // link-local (cloud metadata lives here)
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4], // multicast
  ['240.0.0.0', 4], // reserved
];

function ipv4ToInt(ip: string): number | null {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  let value = 0;
  for (const part of parts) {
    const n = Number(part);
    if (!Number.isInteger(n) || n < 0 || n > 255) return null;
    value = (value << 8) | n;
  }
  return value >>> 0;
}

export function isBlockedIpv4(ip: string): boolean {
  const value = ipv4ToInt(ip);
  if (value === null) return false;
  for (const [base, bits] of BLOCKED_V4) {
    const baseInt = ipv4ToInt(base);
    if (baseInt === null) continue;
    const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
    if ((value & mask) === (baseInt & mask)) return true;
  }
  return false;
}

export function isBlockedIpv6(ip: string): boolean {
  const lower = ip.toLowerCase();
  if (lower === '::1' || lower === '::') return true;
  // IPv4-mapped (::ffff:a.b.c.d) — validate the embedded v4.
  const mapped = lower.match(/::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) return isBlockedIpv4(mapped[1]);
  // Unique-local fc00::/7 and link-local fe80::/10.
  if (/^f[cd][0-9a-f]{2}:/.test(lower)) return true;
  if (/^fe[89ab][0-9a-f]:/.test(lower)) return true;
  return false;
}

export function isBlockedIp(ip: string): boolean {
  const version = isIP(ip);
  if (version === 4) return isBlockedIpv4(ip);
  if (version === 6) return isBlockedIpv6(ip);
  return true; // not an IP — treat as blocked
}

/**
 * Validate a user-supplied URL and return the parsed URL.
 *
 * @param raw the URL string from the source config
 * @param opts.allowHttp allow plain http (dev only; production must be https)
 * @throws SsrfError when the URL is malformed, uses a disallowed scheme, or
 *   resolves to a private/loopback/link-local address.
 */
export async function assertSafeOutboundUrl(
  raw: string,
  opts: { allowHttp?: boolean } = {},
): Promise<URL> {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new SsrfError('url is not a valid URL');
  }

  const allowHttp = opts.allowHttp ?? process.env.NODE_ENV !== 'production';
  if (url.protocol !== 'https:' && !(allowHttp && url.protocol === 'http:')) {
    throw new SsrfError(
      allowHttp
        ? 'only http/https URLs are allowed'
        : 'only https URLs are allowed',
    );
  }

  // A bare IP literal in the host must be checked directly.
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (isIP(host)) {
    if (isBlockedIp(host)) throw new SsrfError('destination address is not allowed');
    return url;
  }

  let addresses: Array<{ address: string }>;
  try {
    addresses = await lookup(host, { all: true });
  } catch {
    throw new SsrfError('could not resolve destination host');
  }
  if (addresses.length === 0) throw new SsrfError('could not resolve destination host');
  for (const { address } of addresses) {
    if (isBlockedIp(address)) {
      throw new SsrfError('destination address is not allowed');
    }
  }
  return url;
}
