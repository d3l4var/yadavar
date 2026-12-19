  test('proactive is its own consent: off here by default, works without master consent, survives a reload', async ({ page, request }) => {
    await page.goto('/ai');
    await expect(page.getByTestId('ai-proactive')).toBeVisible();

    // Its own switch. Nothing earlier in this file touches it, and the master
    // consent is irrelevant to it: the sweep reads preferences.ai.proactive, so
    // a switch gated on `enabled` here would lie about what the server does.
    const sw = page.getByTestId('ai-proactive-switch');
    await expect(sw).toHaveAttribute('aria-checked', 'false');
    await expect(sw).toBeEnabled();

    await sw.click();
    await expect(sw).toHaveAttribute('aria-checked', 'true');

    // Persisted server-side, not just in the component's state.
    const settings = await request.get(`${API}/ai/settings`, { headers: { authorization: `Bearer ${current.token}` } });
    expect(settings.ok()).toBeTruthy();
    expect((await settings.json()).data.proactive).toBe(true);

    await page.reload();
    await expect(page.getByTestId('ai-proactive-switch')).toHaveAttribute('aria-checked', 'true');

    // The promise is on the page, not in a comment: nothing is changed on the
    // user's behalf, and the limits (rules, quiet hours, cap) are spelled out.
    await expect(page.getByTestId('ai-proactive-promise')).not.toBeEmpty();
    await expect(page.getByTestId('ai-proactive')).toContainText('۱۳');
  });
});
