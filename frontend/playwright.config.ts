import { defineConfig, devices } from '@playwright/test';

/**
 * Playwright E2E for the Yadavar web app (Testing & QA Strategy §7).
 *
 * Runs against an already-deployed stack:
 *   BASE_URL=<local-host> npx playwright test
 *   (the operator's local address lives in 11_RUNBOOK/Local_Environment_Notes_v1.0.md)
 *
 * The suite is read-mostly: it logs in with the demo account and exercises the
 * critical MVP journeys (UJ02 capture, UJ03 task start, UJ05 daily note).
 */
export default defineConfig({
  testDir: './e2e',
  // 90s, not 45s: registerAccount() waits out the /auth/* rate limit (10/min per
  // IP) for 61s, and a beforeAll hook that registers a throwaway account has to
  // survive that wait — at 45s the hook timed out and the failure looked like a
  // product bug. Test bodies still fail fast through expect's 10s timeout.
  timeout: 90_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI
    ? [['list'], ['html', { open: 'never' }], ['json', { outputFile: 'playwright-report/results.json' }]]
    : [['list']],
  use: {
    baseURL: process.env.BASE_URL ?? 'http://127.0.0.1:4173',
    locale: 'fa-IR',
    timezoneId: 'Asia/Tehran',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    viewport: { width: 1440, height: 900 },
  },
  projects: [
    { name: 'setup', testMatch: /auth\.setup\.ts/ },
    {
      name: 'chromium',
      dependencies: ['setup'],
      use: { ...devices['Desktop Chrome'], storageState: 'e2e/.auth/user.json' },
    },
  ],
});
