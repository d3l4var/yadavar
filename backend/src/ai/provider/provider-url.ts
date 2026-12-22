import { AppError } from '../../common/http/app-error';

/**
 * BYOK — what counts as a provider base URL.
 *
 * The API will make an outbound request to whatever the user types, from inside
 * the deployment's network. That is the same class of risk the webhook
 * subscriptions guard against, and the rules are the same shape:
 *
 *   * https only — a key never travels over cleartext to a public host;
 *   * no private, loopback, link-local or single-label hosts — the provider is
 *     on the internet, not on the container's network;
 *   * no embedded credentials in the URL (they would end up in logs);
 *   * the base path ends in `/v1`, the OpenAI-compatible convention every
 *     supported provider follows.
 *
 * Loopback over http is allowed only when the deployment opts in with
 * `LLM_ALLOW_LOCAL_PROVIDER=1` — the e2e suite starts a stub provider on
 * 127.0.0.1 and nothing else should.
 */

const V4_PRIVATE = [
  /^0\./,
  /^10\./,
  /^127\./,
  /^169\.254\./,
  /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./, // CGNAT 100.64.0.0/10
  /^172\.(1[6-9]|2\d|3[01])\./,
  /^192\.168\./,
  /^192\.0\.0\./,
  /^198\.1[89]\./,
  /^22[4-9]\./,
  /^2[3-5]\d\./,
];

export function localProviderAllowed(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.LLM_ALLOW_LOCAL_PROVIDER === '1';
}

export function assertProviderUrl(raw: string, options: { allowLocal?: boolean } = {}): string {
  const trimmed = (raw ?? '').trim().replace(/\/+$/, '');
  if (!trimmed) {
    throw new AppError('PROVIDER_URL_REQUIRED', 'Provider base URL is required', 400);
  }
  if (trimmed.length > 300) {
    throw new AppError('PROVIDER_URL_INVALID', 'Provider base URL is too long', 400);
  }

  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    throw new AppError('PROVIDER_URL_INVALID', 'Provider base URL is not a valid URL', 400);
  }

  if (url.username || url.password) {
    throw new AppError('PROVIDER_URL_INVALID', 'Provider base URL must not contain credentials', 400);
  }

  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  const isLoopback = host === 'localhost' || host === '::1' || host.startsWith('127.');
  const isPrivateV4 = V4_PRIVATE.some((pattern) => pattern.test(host));
  const isLocalName = host.endsWith('.local') || host.endsWith('.internal') || host.endsWith('.localhost') || !host.includes('.');

  if (isLoopback) {
    if (!(options.allowLocal && url.protocol === 'http:')) {
      throw new AppError('PROVIDER_URL_FORBIDDEN', 'Local provider addresses are not allowed', 422);
    }
  } else if (isPrivateV4 || isLocalName) {
    throw new AppError('PROVIDER_URL_FORBIDDEN', 'Private provider addresses are not allowed', 422);
  } else if (url.protocol !== 'https:') {
    throw new AppError('PROVIDER_URL_INSECURE', 'Provider base URL must use https', 422);
  }

  if (url.search || url.hash) {
    throw new AppError('PROVIDER_URL_INVALID', 'Provider base URL must not carry a query or fragment', 400);
  }
  if (!url.pathname.replace(/\/+$/, '').endsWith('/v1')) {
    throw new AppError('PROVIDER_URL_INVALID', 'Provider base URL must end in /v1', 400);
  }

  return `${url.protocol}//${url.host}${url.pathname.replace(/\/+$/, '')}`;
}
