import { SetMetadata } from '@nestjs/common';

/**
 * P3.4 — the scope an OAuth caller must hold for this route.
 *
 * Only OAuth access tokens are checked: a signed-in user is the account owner and
 * holds every scope by definition. Routes without this decorator are reachable by
 * any valid OAuth token, so the decorator belongs on anything that reads the
 * user's data.
 */
export const SCOPES_KEY = 'oauth:scopes';
export const Scopes = (...scopes: string[]) => SetMetadata(SCOPES_KEY, scopes);
