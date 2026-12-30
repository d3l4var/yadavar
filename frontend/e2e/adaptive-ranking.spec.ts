import { expect, test, type APIRequestContext } from '@playwright/test';

/**
 * P2.2 — the adaptive ranking surface on Today.
 *
 * These tests assert the product promises, not the markup: one clear action,
 * reasons in plain language, a confidence label that is not a verdict on the
 * task, and declining a suggestion that never looks like a failure.
 *
 * Every test that needs a ranked action seeds one. The demo account is shared and its
 * tasks get completed, rejected and deleted by other specs, so relying on whatever is
 * left makes these tests pass or fail with the suite's history rather than the product
 * — which is exactly how the whole surface went blank once the account ran dry.
 */

const API = `${process.env.BASE_URL ?? 'http://10.39.99.209'}/api/v1`;

async function demoToken(request: APIRequestContext): Promise<string> {
  // `/auth/*` allows 10 requests a minute per IP; a full suite logs in many times, and a
  // 429 here surfaces as `undefined (reading 'access_token')` rather than as a rate limit.
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const res = await request.post(`${API}/auth/login`, {
      data: { email: process.env.E2E_EMAIL ?? 'demo@yadavar.app', password: process.env.E2E_PASSWORD ?? 'Demo12345!' },
    });
    if (res.status() === 429) {
      await new Promise((resolve) => setTimeout(resolve, 61_000));
      continue;
    }
    expect(res.ok(), await res.text()).toBeTruthy();
    return (await res.json()).data.access_token;
  }
  throw new Error('login still rate-limited after waiting for the window to reset');
}

/** A fresh READY task, so the ranking surface always has a candidate to rank. */
async function seedCandidate(request: APIRequestContext): Promise<void> {
  const token = await demoToken(request);
  const created = await request.post(`${API}/tasks`, {
    headers: { authorization: `Bearer ${token}` },
    data: {
      title: `کاندید ${Date.now()}-${Math.floor(Math.random() * 1e4)}`,
      user_priority: 'HIGH',
      status: 'READY',
    },
  });
  expect(created.ok(), await created.text()).toBeTruthy();
}

test('the check-in card records how the day feels and then collapses', async ({ page }) => {
  await page.goto('/');

  const card = page.getByTestId('checkin-card');
  const summary = page.getByTestId('checkin-summary');

  // A previous run may have left a check-in; open the editor in that case.
  //
  // The wait comes first, and it waits for *either* state. Checking `summary` straight
  // after `goto` raced the query: when a check-in existed but had not rendered yet, the
  // editor was never opened and the card never appeared. That is why this test passed
  // alone and failed in a full run, where the account already had a check-in.
  await expect(page.locator('[data-testid="checkin-card"], [data-testid="checkin-summary"]').first()).toBeVisible({
    timeout: 15_000,
  });
  if (await summary.isVisible()) {
    await summary.getByRole('button', { name: /ویرایش/ }).click();
  }

  await expect(card).toBeVisible({ timeout: 15_000 });

  // Selecting is a toggle, so a previously saved value would be cleared by a
  // single click. Click until the option is actually pressed.
  const pick = async (testId: string) => {
    const button = page.getByTestId(testId);
    await button.click();
    if ((await button.getAttribute('aria-pressed')) !== 'true') await button.click();
    await expect(button).toHaveAttribute('aria-pressed', 'true');
  };

  await pick('checkin-energy-HIGH');
  await pick('checkin-focus-OK');
  await pick('checkin-minutes-60');
  await page.getByTestId('checkin-save').click();

  await expect(summary).toBeVisible({ timeout: 15_000 });
  await expect(summary).toContainText('زیاد');
  await expect(summary).toContainText('60'); // times stay in Latin digits
});

test('Today puts the next action before secondary summaries', async ({ page, request }) => {
  await seedCandidate(request);
  await page.goto('/');

  const action = page.getByTestId('today-next-action');
  await expect(page.getByTestId('next-action-card')).toBeVisible({ timeout: 20_000 });
  await expect(action).toBeVisible();
  const actionBox = await action.boundingBox();
  const summaryBox = await page.getByTestId('today-summary-stats').boundingBox();

  expect(actionBox, 'the next action section should have a layout box').not.toBeNull();
  expect(summaryBox, 'the summary section should have a layout box').not.toBeNull();
  expect(actionBox!.y).toBeLessThan(summaryBox!.y);
});

test('Today keeps the next action usable in fa, en and ar on a phone', async ({ page, request }) => {
  await seedCandidate(request);
  await page.setViewportSize({ width: 375, height: 800 });

  for (const lang of ['fa', 'en', 'ar'] as const) {
    // The language switcher lives in the Appearance tab, not the default Account tab.
    await page.goto('/settings?tab=appearance');
    await page.getByTestId(`lang-${lang}`).click();

    const html = page.locator('html');
    await expect(html).toHaveAttribute('lang', lang);
    await expect(html).toHaveAttribute('dir', lang === 'en' ? 'ltr' : 'rtl');

    await page.goto('/');
    await expect(page.getByTestId('next-action-card')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('today-next-action')).toBeVisible();
    await expect(page.getByTestId('today-summary-stats')).toBeVisible();

    const actionBox = await page.getByTestId('today-next-action').boundingBox();
    const summaryBox = await page.getByTestId('today-summary-stats').boundingBox();
    expect(actionBox, `next action layout exists in ${lang}`).not.toBeNull();
    expect(summaryBox, `summary layout exists in ${lang}`).not.toBeNull();
    expect(actionBox!.y, `next action precedes summaries in ${lang}`).toBeLessThan(summaryBox!.y);

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow, `horizontal overflow in ${lang}`).toBeLessThanOrEqual(2);
  }
});

test('the next action card shows one action with reasons and a confidence label', async ({ page, request }) => {
  await seedCandidate(request);
  await page.goto('/');

  const card = page.getByTestId('next-action-card');
  await expect(card).toBeVisible({ timeout: 20_000 });

  // exactly one primary action is offered
  await expect(page.getByTestId('next-action-title')).toHaveCount(1);

  // reasons are human sentences, never raw codes
  const reasons = page.getByTestId('next-action-reasons');
  await expect(reasons).toBeVisible();
  const text = (await reasons.innerText()).trim();
  expect(text.length).toBeGreaterThan(0);
  expect(text).not.toMatch(/[a-z]+_[a-z]+/); // no snake_case leakage
  expect(text).not.toContain('importance_unset');

  // confidence is about evidence, not about the task being "suitable"
  const confidence = await page.getByTestId('next-action-confidence').innerText();
  expect(['اطمینان بالا', 'اطمینان متوسط', 'داده کافی نیست']).toContain(confidence.trim());
  expect(confidence).not.toContain('تناسب');

  // capacity is either measured or explicitly labelled as an assumption
  await expect(page.getByTestId('next-action-capacity')).toBeVisible();
});

test('declining a suggestion is neutral and moves to the next action', async ({ page, request }) => {
  await seedCandidate(request);
  await page.goto('/');
  await expect(page.getByTestId('next-action-card')).toBeVisible({ timeout: 20_000 });

  const before = await page.getByTestId('next-action-title').innerText();
  await page.getByTestId('next-action-later').click();

  // a neutral toast, not an error
  await expect(page.getByText('باشه، بعداً.')).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('[role="alert"]')).toHaveCount(0);

  // the card either moves on or reports there is nothing left — never a red state
  await expect
    .poll(async () => {
      const title = page.getByTestId('next-action-title');
      if (!(await title.isVisible().catch(() => false))) return 'empty';
      return (await title.innerText()) !== before ? 'moved' : 'same';
    }, { timeout: 15_000 })
    .not.toBe('same');
});

test('technical details expose the weights version, but only on demand', async ({ page, request }) => {
  await seedCandidate(request);
  await page.goto('/');
  await expect(page.getByTestId('next-action-card')).toBeVisible({ timeout: 20_000 });

  // not on the surface
  await expect(page.getByText(/نسخهٔ وزن‌ها/)).toHaveCount(0);

  await page.getByTestId('next-action-details').click();
  await expect(page.getByText('نسخهٔ وزن‌ها')).toBeVisible();
  await expect(page.getByText('p2.1.0')).toBeVisible();
});

test('starting an action records an attempt and opens the task', async ({ page, request }) => {
  await seedCandidate(request);
  await page.goto('/');
  await expect(page.getByTestId('next-action-card')).toBeVisible({ timeout: 20_000 });

  await page.getByTestId('next-action-start').click();
  await expect(page).toHaveURL(/\/tasks\?task=/, { timeout: 15_000 });
});

test('the ranking surface fits a phone and a desktop without horizontal scroll', async ({ page, request }) => {
  await seedCandidate(request);
  for (const viewport of [
    { width: 375, height: 800 },
    { width: 1280, height: 900 },
  ]) {
    await page.setViewportSize(viewport);
    await page.goto('/');
    await expect(page.getByTestId('next-action-card')).toBeVisible({ timeout: 20_000 });
    // let the layout settle (fonts, toasts) before measuring
    await page.waitForTimeout(600);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow, `horizontal overflow at ${viewport.width}px`).toBeLessThanOrEqual(2);
  }
});

/**
 * KAP-6 — "why this one?" in prose.
 *
 * The card must never invent an explanation: either the assistant answered and the
 * panel carries a sentence, or it did not and the panel says so plainly. Both are
 * acceptable outcomes here because whether a provider is configured belongs to the
 * deployment, not to the product — asserting one of them would break on the next
 * `export LLM_API_KEY`.
 */
test('the explanation panel says something true, whichever engine answered', async ({ page, request }) => {
  await seedCandidate(request);
  await page.goto('/');

  const button = page.getByTestId('next-action-explain');
  await expect(button).toBeVisible({ timeout: 20_000 });
  await button.click();

  const panel = page.getByTestId('next-action-explanation');
  // The provider budget is 8.5s, so this is slower than a normal assertion — and it is
  // the one place in the suite where waiting is the feature.
  await expect(panel).toBeVisible({ timeout: 30_000 });
  const text = (await panel.innerText()).trim();
  expect(text.length, 'an empty explanation panel is worse than no button').toBeGreaterThan(0);
});
