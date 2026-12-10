import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ServiceTokenService, TOKEN_PREFIX } from './service-token.service';

/**
 * Service Token Guard — External Integration §3.2.
 *
 * Extracts the bearer token, validates it via ServiceTokenService, checks
 * the required scope (if @Scopes metadata is present), and checks the
 * IP allow-list. On success, attaches the validation result to the request.
 */
@Injectable()
export class ServiceTokenGuard implements CanActivate {
  constructor(private tokenService: ServiceTokenService) {}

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

    // Scope check
    const requiredScope = this.getRequiredScope(context);
    if (requiredScope && !result.scopes?.includes(requiredScope)) {
      throw new ForbiddenException({ code: 'INSUFFICIENT_SCOPE', required: requiredScope });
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

  private getRequiredScope(context: ExecutionContext): string | undefined {
    const handler = context.getHandler();
    const metadata = (handler as any).__scope__;
    return metadata;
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
 */
export const Scopes = (scope: string): MethodDecorator =>
  (target, propertyKey, descriptor) => {
    (descriptor.value as any).__scope__ = scope;
    return descriptor;
  };
