import { SetMetadata } from '@nestjs/common';

/**
 * P3.4 — the scope an OAuth caller must hold for this route.
 *
 * Only OAuth access tokens are checked: a signed-in user is the account owner and
 * holds every scope by definition.
 *
 * **Default-deny (P0).** A route *without* this decorator is not reachable by an
 * OAuth access token at all — the guard refuses it with INSUFFICIENT_SCOPE. The
 * user only consents to scopes they see on the consent screen, and a route
 * without `@Scopes` is a route that was never shown. Every route that an OAuth
 * app may call must declare the scope it needs, read or write.
 *
 * Read and write are separate scopes on purpose: `tasks.read` must not let an
 * app delete a task, and `tasks.write` must not be granted when the app only
 * needs to display a list.
 */
export const SCOPES_KEY = 'oauth:scopes';
export const Scopes = (...scopes: string[]) => SetMetadata(SCOPES_KEY, scopes);
