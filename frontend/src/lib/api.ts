import { useAuth } from '../store/auth';
import i18n from '../i18n';
import type { ApiErrorBody, PaginationMeta, TokenPair } from './types';

/**
 * Same-origin by default: in development Vite proxies /api to the API server,
 * and in production nginx proxies /api on the same host. Set VITE_API_BASE_URL
 * only when the API lives on a different origin (e.g. http://10.39.99.209:3000).
 */
const RAW_BASE = (import.meta.env.VITE_API_BASE_URL ?? '').replace(/\/+$/, '');
export const API_BASE = `${RAW_BASE}/api/v1`;

interface SuccessEnvelope<T> {
  success: true;
  data: T;
  meta?: PaginationMeta;
}

interface ErrorEnvelope {
  success: false;
  error: ApiErrorBody;
}

export class ApiError extends Error {
  readonly code: string;
  readonly status: number;
  readonly details?: unknown;

  constructor(code: string, message: string, status: number, details?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

function isErrorEnvelope(value: unknown): value is ErrorEnvelope {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as { success?: unknown; error?: unknown };
  return candidate.success === false && typeof candidate.error === 'object' && candidate.error !== null;
}

function isSuccessEnvelope<T>(value: unknown): value is SuccessEnvelope<T> {
  return typeof value === 'object' && value !== null && (value as { success?: unknown }).success === true;
}

let refreshInFlight: Promise<boolean> | null = null;

async function refreshSession(): Promise<boolean> {
  const { refreshToken, setSession, clear, user } = useAuth.getState();
  if (!refreshToken) return false;
  try {
    const res = await fetch(`${API_BASE}/auth/refresh`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ refresh_token: refreshToken }),
    });
    const body: unknown = await res.json().catch(() => null);
    if (!res.ok || !isSuccessEnvelope<TokenPair>(body)) {
      clear();
      return false;
    }
    setSession(body.data.access_token, body.data.refresh_token, user);
    return true;
  } catch {
    clear();
    return false;
  }
}

/**
 * Sign out, and tell the server.
 *
 * Both logout buttons used to call `clear()` alone, which leaves the refresh token
 * valid for its full 30 days: "sign out" on a shared machine would end the session in
 * this browser and nowhere else. The access token is a stateless JWT and stays valid
 * until it expires (one hour) -- that is a design choice -- but the refresh token is
 * revocable and must be revoked.
 *
 * The local state is cleared whatever the request does: a user who clicks "sign out"
 * while offline must still be signed out here.
 */
export async function signOut(): Promise<void> {
  const { token, refreshToken, clear } = useAuth.getState();
  try {
    if (token) {
      await fetch(`${API_BASE}/auth/logout`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(refreshToken ? { refresh_token: refreshToken } : {}),
      });
    }
  } catch {
    /* the session ends locally either way */
  } finally {
    clear();
  }
}

function ensureRefresh(): Promise<boolean> {
  if (!refreshInFlight) {
    refreshInFlight = refreshSession().finally(() => {
      refreshInFlight = null;
    });
  }
  return refreshInFlight;
}

async function requestEnvelope<T>(path: string, init: RequestInit, allowRetry = true): Promise<{ data: T; meta?: PaginationMeta }> {
  const token = useAuth.getState().token;
  const headers = new Headers(init.headers);
  if (!(init.body instanceof FormData) && init.body !== undefined && !headers.has('content-type')) {
    headers.set('content-type', 'application/json');
  }
  if (token) headers.set('authorization', `Bearer ${token}`);

  let res: Response;
  try {
    res = await fetch(`${API_BASE}${path}`, { ...init, headers });
  } catch {
    throw new ApiError('NETWORK_ERROR', i18n.t('errors.network'), 0);
  }

  if (res.status === 401 && allowRetry && useAuth.getState().refreshToken) {
    const refreshed = await ensureRefresh();
    if (refreshed) return requestEnvelope<T>(path, init, false);
  }

  if (res.status === 204) return { data: undefined as T };

  const body: unknown = await res.json().catch(() => null);

  if (!res.ok) {
    if (isErrorEnvelope(body)) {
      throw new ApiError(body.error.code, body.error.message, res.status, body.error.details);
    }
    throw new ApiError('HTTP_ERROR', i18n.t('errors.server', { status: res.status }), res.status);
  }

  if (isSuccessEnvelope<T>(body)) return { data: body.data, meta: body.meta };
  // A few legacy endpoints return the payload without an envelope.
  return { data: body as T };
}

async function request<T>(path: string, init: RequestInit, allowRetry = true): Promise<T> {
  return (await requestEnvelope<T>(path, init, allowRetry)).data;
}

export interface Page<T> {
  data: T[];
  cursor: string | null;
  has_more: boolean;
}

/**
 * GET that keeps the pagination meta (#123 P2).
 *
 * `get` returns only `data`, so a list endpoint capped at 100 rows looked like
 * "there are only 100 tasks". Lists that can grow past one page use this and
 * follow `meta.pagination.cursor` with `useInfiniteQuery`.
 */
export async function getPage<T>(path: string): Promise<Page<T>> {
  const { data, meta } = await requestEnvelope<T[]>(path, { method: 'GET' });
  const pagination = meta?.pagination;
  return {
    data: Array.isArray(data) ? data : [],
    cursor: pagination?.cursor ?? null,
    has_more: pagination?.has_more ?? false,
  };
}

export function apiGet<T>(path: string): Promise<T> {
  return request<T>(path, { method: 'GET' });
}

export function apiPost<T>(path: string, body?: unknown): Promise<T> {
  return request<T>(path, {
    method: 'POST',
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

export function apiPatch<T>(path: string, body?: unknown): Promise<T> {
  return request<T>(path, { method: 'PATCH', body: JSON.stringify(body ?? {}) });
}

export function apiDelete<T = void>(path: string): Promise<T> {
  return request<T>(path, { method: 'DELETE' });
}

// BYOK — PUT replaces the caller's provider row (idempotent by nature).
export function apiPut<T>(path: string, body?: unknown): Promise<T> {
  return request<T>(path, { method: 'PUT', body: JSON.stringify(body ?? {}) });
}

export function apiUpload<T>(path: string, form: FormData): Promise<T> {
  return request<T>(path, { method: 'POST', body: form });
}

export function qs(params: Record<string, string | number | boolean | undefined | null>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '') search.set(key, String(value));
  }
  const serialised = search.toString();
  return serialised ? `?${serialised}` : '';
}

// Short aliases used across the app.
export const get = apiGet;
export const post = apiPost;
export const patch = apiPatch;
export const put = apiPut;
export const del = apiDelete;

export function errorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    // Rate limiting is the API protecting itself, not a failure the user can
    // debug. Showing the raw Nest message ("ThrottlerException: Too Many
    // Requests") in a Persian UI is worse than saying what to do next.
    if (error.status === 429 || error.code === 'RATE_LIMIT_EXCEEDED') return i18n.t('errors.rateLimited');
    return error.message;
  }
  if (error instanceof Error) return error.message;
  return i18n.t('errors.unknown');
}

/**
 * RFC-4122 v4 UUID.
 *
 * `crypto.randomUUID` only exists in a secure context, and this app is served
 * over plain HTTP on a LAN address, where it is undefined. Falling back to
 * `getRandomValues` (available everywhere) keeps idempotency keys working.
 */
export function uuid(): string {
  const cryptoApi = globalThis.crypto;
  if (typeof cryptoApi?.randomUUID === 'function') return cryptoApi.randomUUID();

  const bytes = new Uint8Array(16);
  if (typeof cryptoApi?.getRandomValues === 'function') {
    cryptoApi.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = [...bytes].map((b) => b.toString(16).padStart(2, '0'));
  return `${hex.slice(0, 4).join('')}-${hex.slice(4, 6).join('')}-${hex.slice(6, 8).join('')}-${hex.slice(8, 10).join('')}-${hex.slice(10, 16).join('')}`;
}
