import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { assertNotRedirect, collectCapped, resolveSafeOutbound, SsrfError } from './ssrf-guard';

/**
 * The only way a user-supplied URL is fetched.
 *
 * `fetch` resolves the hostname itself, which left a window between the guard's
 * validation and the connection — a DNS server could answer "public" for the
 * check and "127.0.0.1" for the request. This helper resolves once, validates
 * every address, and hands the chosen address to the socket layer through a
 * custom `lookup`, so the address that was checked is the address that is
 * dialled. TLS still verifies the certificate against the *hostname* (Node sets
 * SNI from the URL), so pinning does not weaken transport security.
 *
 * Two more properties the previous `fetch`-based code did not have:
 *   * the body is counted as it streams, so a chunked response with no
 *     `content-length` cannot exhaust memory before the cap is applied;
 *   * a 3xx is an error, never followed.
 */

export interface SafeFetchOptions {
  method?: 'GET' | 'HEAD' | 'POST';
  headers?: Record<string, string>;
  /** Request body for POST (webhook delivery). Sent as-is, UTF-8. */
  body?: string;
  timeoutMs?: number;
  maxBytes?: number;
  allowHttp?: boolean;
}

export interface SafeFetchResult {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  body: string;
  bytes: number;
  /** The address that was actually dialled — evidence for the audit trail. */
  address: string;
}

const DEFAULT_TIMEOUT_MS = 15_000;
const DEFAULT_MAX_BYTES = 5 * 1024 * 1024;

export async function safeFetchText(rawUrl: string, options: SafeFetchOptions = {}): Promise<SafeFetchResult> {
  const {
    method = 'GET',
    headers = {},
    body,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    maxBytes = DEFAULT_MAX_BYTES,
    allowHttp,
  } = options;

  const target = await resolveSafeOutbound(rawUrl, { allowHttp });
  const isHttps = target.url.protocol === 'https:';

  return new Promise<SafeFetchResult>((resolve, reject) => {
    let settled = false;
    const fail = (error: Error) => {
      if (settled) return;
      settled = true;
      reject(error);
    };

    const requestFn = isHttps ? httpsRequest : httpRequest;
    const req = requestFn(
      target.url,
      {
        method,
        headers: {
          // The Host header keeps the virtual-host routing the user asked for;
          // the socket goes to the pinned address regardless.
          Host: target.url.host,
          ...(body !== undefined ? { 'Content-Length': String(Buffer.byteLength(body)) } : {}),
          ...headers,
        },
        // The pin: every address the request could dial is already validated.
        lookup: (_hostname, _options, callback) => {
          callback(null, target.address, target.family);
        },
        timeout: timeoutMs,
      },
      (res) => {
        try {
          assertNotRedirect(res.statusCode ?? 0, res.headers.location as string | undefined);
        } catch (error) {
          res.destroy();
          req.destroy();
          fail(error as Error);
          return;
        }

        const declared = Number(res.headers['content-length'] ?? '0');
        if (declared > maxBytes) {
          res.destroy();
          req.destroy();
          fail(new SsrfError(`response exceeds ${maxBytes} bytes`));
          return;
        }

        collectCapped(res, maxBytes)
          .then((buffer) => {
            if (settled) return;
            settled = true;
            resolve({
              status: res.statusCode ?? 0,
              headers: res.headers,
              body: buffer.toString('utf8'),
              bytes: buffer.length,
              address: target.address,
            });
          })
          .catch((error: Error) => {
            res.destroy();
            req.destroy();
            fail(error);
          });
      },
    );

    req.on('timeout', () => {
      req.destroy();
      fail(new SsrfError(`request timed out after ${timeoutMs}ms`));
    });
    req.on('error', (error) => fail(error instanceof SsrfError ? error : new SsrfError(error.message)));
    req.end(body);
  });
}