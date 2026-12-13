import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { createHash } from 'node:crypto';
import { IS_PUBLIC_KEY } from './public.decorator';
import { SCOPES_KEY } from './scopes.decorator';
import { jwtSecret } from '../config/security';
import { PrismaService } from '../prisma/prisma.service';

/**
 * Two kinds of caller, one guard.
 *
 * A signed-in user arrives with a JWT. A third-party app arrives with an OAuth
 * access token (`ydv_at_…`) issued by `OAuthService`; the guard verifies it
 * against the hash in `oauth_tokens` and attaches the scopes the *user* approved.
 * Routes that declare `@Scopes('tasks.read')` then require that scope from an
 * OAuth caller — a JWT session is the user in person and needs no scope.
 *
 * **Default-deny for OAuth.** An OAuth access token is a grant of authority the
 * user approved for a *specific* set of routes. A route without `@Scopes` is a
 * route the user never had the chance to approve for third-party access, so an
 * OAuth token must not reach it. Before P0 this guard treated a missing
 * `@Scopes` as "no scope required", which meant a `tasks.read`-only app could
 * `POST /tasks` or `DELETE /tasks/:id` — operations the user never consented to.
 * The only safe default for a delegated credential is deny.
 *
 * The token lookup lives here rather than in a service injected from
 * `integrations/` because this guard is registered as a global APP_GUARD:
 * importing that module would create a cycle (integrations → audit → ai → … →
 * auth).
 */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [ctx.getHandler(), ctx.getClass()]);
    if (isPublic) return true;

    const req = ctx.switchToHttp().getRequest();
    const header: string | undefined = req.headers?.authorization;
    if (!header?.startsWith('Bearer ')) throw new UnauthorizedException('Missing bearer token');

    const raw = header.slice(7);

    if (raw.startsWith('ydv_at_')) {
      // --- OAuth access token: a delegated credential, default-deny. ---
      const token = await this.prisma.oauth_tokens.findUnique({
        where: { access_token_hash: createHash('sha256').update(raw).digest('hex') },
        select: { user_id: true, scopes: true, revoked_at: true, access_expires_at: true },
      });
      if (!token || token.revoked_at || token.access_expires_at.getTime() < Date.now()) {
        throw new UnauthorizedException('Invalid or expired access token');
      }

      // A route without @Scopes is not approved for OAuth access. The user never
      // saw it on the consent screen, so a third-party app has no business here.
      // `undefined` (decorator absent) and `[]` (decorator with no args) are both
      // treated as "no scope declared" and denied; only an explicit, non-empty
      // scope list admits an OAuth caller.
      const required = this.reflector.getAllAndOverride<string[] | undefined>(SCOPES_KEY, [ctx.getHandler(), ctx.getClass()]);
      if (!required || required.length === 0) {
        throw new UnauthorizedException({
          message: 'Route is not available to OAuth access tokens',
          error: 'INSUFFICIENT_SCOPE',
          statusCode: 403,
          code: 'INSUFFICIENT_SCOPE',
          required: [],
          held: token.scopes,
        });
      }

      const missing = required.filter((scope) => !token.scopes.includes(scope));
      if (missing.length) {
        throw new UnauthorizedException({
          message: `Access token is missing scope: ${missing.join(', ')}`,
          error: 'INSUFFICIENT_SCOPE',
          statusCode: 403,
          code: 'INSUFFICIENT_SCOPE',
          required,
          held: token.scopes,
          missing,
        });
      }

      req.user = { userId: token.user_id, scopes: token.scopes, via: 'oauth' };
      return true;
    }

    // --- JWT session: the user in person, holds every scope. ---
    try {
      const payload = await this.jwt.verifyAsync(raw, { secret: jwtSecret(this.config) });
      if (payload.type !== 'access') throw new Error('wrong token type');
      req.user = { userId: payload.sub, email: payload.email, via: 'session' };
      return true;
    } catch {
      throw new UnauthorizedException('Invalid or expired token');
    }
  }
}
