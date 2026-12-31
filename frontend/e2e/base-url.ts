/**
 * Base URL of the deployed stack under test.
 *
 * Playwright's config defaults to http://127.0.0.1:4173 (the preview server CI
 * uses). The specs used to repeat the operator's private-network address as
 * their own fallback, which kept an internal IP in the repository; one helper
 * now holds the fallback and matches `playwright.config.ts`.
 *
 * The operator's address lives only in 11_RUNBOOK/Local_Environment_Notes_v1.0.md.
 */
export const BASE_URL = process.env.BASE_URL ?? 'http://127.0.0.1:4173';
export const API = `${BASE_URL}/api/v1`;
