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
    const required = this.reflector.getAllAndOverride<string[]>(SCOPES_KEY, [ctx.getHandler(), ctx.getClass()]) ?? [];

    if (raw.startsWith('ydv_at_')) {
      const token = await this.prisma.oauth_tokens.findUnique({
        where: { access_token_hash: createHash('sha256').update(raw).digest('hex') },
        select: { user_id: true, scopes: true, revoked_at: true, access_expires_at: true },
      });
      if (!token || token.revoked_at || token.access_expires_at.getTime() < Date.now()) {
        throw new UnauthorizedException('Invalid or expired access token');
      }
      const missing = required.filter((scope) => !token.scopes.includes(scope));
      if (missing.length) {
        throw new UnauthorizedException(`Access token is missing scope: ${missing.join(', ')}`);
      }
      req.user = { userId: token.user_id, scopes: token.scopes, via: 'oauth' };
      return true;
    }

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
