import { expect, type APIRequestContext } from '@playwright/test';

/**
 * Register a throwaway account, waiting out the auth rate limit.
 *
 * `/auth/*` allows 10 requests per minute per IP (API Spec §17). A suite that
 * registers an account per test — recovery does eight — reaches that ceiling on
 * its own, and any other spec registering in the same minute pushes it over. The
 * failure then looks like a product bug ("the disruption card never rendered")
 * while the real answer is a 429 on registration.
 *
 * So: retry once after the window resets instead of failing the test.
 */
export async function registerAccount(
  request: APIRequestContext,
  options: { api: string; prefix: string; password: string; timezone?: string; displayName?: string },
): Promise<{ token: string; refreshToken: string; user: unknown }> {
  const email = `${options.prefix}-${Date.now()}-${Math.floor(Math.random() * 1e4)}@yadavar.test`;
  const body = {
    email,
    password: options.password,
    display_name: options.displayName ?? 'E2E',
    ...(options.timezone ? { timezone: options.timezone } : {}),
  };

  let response = await request.post(`${options.api}/auth/register`, { data: body });
  // Up to three attempts: the window is a minute wide, and a busy suite can
  // still be inside the previous one. Wait for Retry-After when the API sends
  // it, otherwise the full window.
  for (let attempt = 0; response.status() === 429 && attempt < 2; attempt += 1) {
    const header = Number(response.headers()['retry-after']);
    const waitMs = Number.isFinite(header) && header > 0 ? Math.min(header, 65) * 1000 : 61_000;
    await new Promise((resolve) => setTimeout(resolve, waitMs));
    response = await request.post(`${options.api}/auth/register`, { data: body });
  }
  expect(response.ok(), await response.text()).toBeTruthy();

  const payload = (await response.json()).data;
  const tokens = payload.tokens ?? payload;
  return { token: tokens.access_token, refreshToken: tokens.refresh_token, user: payload.user ?? null };
}
