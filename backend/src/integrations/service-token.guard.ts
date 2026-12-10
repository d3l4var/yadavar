import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
  SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ServiceTokenService, TOKEN_PREFIX } from './service-token.service';

/**
 * Metadata key for the required scope on a handler.
 */
export const SCOPES_KEY = 'scopes';

/**
 * Service Token Guard — External Integration §3.2.
 *
 * BUG 7 FIX: the original @Scopes decorator stored the scope on
 * `descriptor.value.__scope__` which is fragile — it breaks with AOT
 * compilation, minification, and any middleware that wraps the handler.
 * Now uses NestJS's standard SetMetadata + Reflector pattern, which is
 * the idiomatic way to attach metadata to handlers in NestJS.
 *
 * Extracts the bearer token, validates it via ServiceTokenService, checks
 * the required scope (if @Scopes metadata is present), and checks the
 * IP allow-list. On success, attaches the validation result to the request.
 */
@Injectable()
export class ServiceTokenGuard implements CanActivate {
  constructor(
    private tokenService: ServiceTokenService,
    private reflector: Reflector,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest();
    const auth = request.headers.authorization as string | undefined;
    if (!auth || !auth.startsWith('Bearer ')) {
      throw new UnauthorizedException({ code: 'AUTH_REQUIRED' });
    }
    const token = auth.substring(7);
    if (!token.startsWith(TOKEN_PREFIX)) {
      throw new UnauthorizedException({ code: 'AUTH_REQUIRED' });
    }

    const result = await this.tokenService.validate(token);
    if (!result.valid) {
      throw new UnauthorizedException({ code: 'AUTH_INVALID_TOKEN' });
    }

    // Scope check — uses Reflector (the NestJS-standard way)
    const requiredScope = this.reflector.get<string>(
      SCOPES_KEY,
      context.getHandler(),
    );
    if (requiredScope && !result.scopes?.includes(requiredScope)) {
      throw new ForbiddenException({
        code: 'INSUFFICIENT_SCOPE',
        required: requiredScope,
      });
    }

    // IP allow-list
    if (result.allowed_ips && result.allowed_ips.length > 0) {
      const clientIp = getClientIp(request);
      if (!result.allowed_ips.includes(clientIp)) {
        throw new ForbiddenException({ code: 'IP_NOT_ALLOWED' });
      }
    }

    request.serviceToken = result;
    return true;
  }
}

function getClientIp(req: any): string {
  // Behind nginx, the real IP is in x-forwarded-for
  const xff = req.headers['x-forwarded-for'];
  if (xff) {
    return (xff as string).split(',')[0].trim();
  }
  return req.ip || req.connection?.remoteAddress || '';
}

/**
 * Decorator to mark the required scope on a handler.
 * Usage: @Scopes('events.suggested.ingest')
 *
 * Uses NestJS SetMetadata — the standard, AOT-safe way to attach
 * metadata that survives compilation and minification.
 */
export const Scopes = (scope: string) => SetMetadata(SCOPES_KEY, scope);
