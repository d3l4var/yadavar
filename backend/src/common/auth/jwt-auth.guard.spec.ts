import { ExecutionContext, ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { JwtAuthGuard } from './jwt-auth.guard';
import { IS_PUBLIC_KEY } from './public.decorator';
import { SCOPES_KEY } from './scopes.decorator';

/**
 * P0 — the guard is the choke point for OAuth scope enforcement. These tests pin
 * the default-deny policy and the HTTP status code split:
 *
 *  - 401 Unauthorized: the token itself is bad (missing, invalid, revoked,
 *    expired). The client should get a new token.
 *  - 403 Forbidden: the token is valid but lacks the scope for this route, or the
 *    route has no @Scopes and is therefore not approved for OAuth at all. The
 *    client should request more scopes (re-consent), not retry with the same
 *    token.
 *
 * A JWT session (the user in person) is never checked against scopes: the user
 * holds every scope by definition.
 */

const USER = '11111111-1111-1111-1111-111111111111';

function makeContext(handler: object, headers: Record<string, string>): ExecutionContext {
  const req: Record<string, unknown> = { headers };
  return {
    switchToHttp: () => ({ getRequest: () => req }),
    getHandler: () => handler,
    getClass: () => class {},
  } as unknown as ExecutionContext;
}

function reflectorWith(scopes: string[] | undefined, isPublic = false): Reflector {
  const map = new Map<string, unknown>();
  if (isPublic) map.set(IS_PUBLIC_KEY, true);
  if (scopes !== undefined) map.set(SCOPES_KEY, scopes);
  return {
    getAllAndOverride: jest.fn((key: string) => map.get(key)),
  } as unknown as Reflector;
}

function prismaWithToken(scopes: string[], revoked = false, expired = false) {
  const token = {
    user_id: USER,
    scopes,
    revoked_at: revoked ? new Date() : null,
    access_expires_at: expired ? new Date(0) : new Date(Date.now() + 3600_000),
  };
  return {
    oauth_tokens: {
      findUnique: jest.fn(async () => token),
    },
  } as any;
}

function guard(reflector: Reflector, prisma: any, jwt?: Partial<JwtService>): JwtAuthGuard {
  const jwtService = jwt ?? ({ verifyAsync: jest.fn() } as unknown as JwtService);
  const config = { get: jest.fn(() => 'test-secret-32-bytes-ok-for-tests-only') } as unknown as ConfigService;
  return new JwtAuthGuard(reflector, jwtService, config, prisma);
}

/**
 * P0 — the status code split. A bad token is 401; a good token without the right
 * scope is 403. OAuth client libraries depend on this distinction: 401 means
 * "refresh and retry", 403 means "re-consent for more scopes".
 */
describe('JwtAuthGuard — P0 HTTP status code split', () => {
  describe('401 Unauthorized — token itself is bad', () => {
    it('throws UnauthorizedException (401) for a revoked token', async () => {
      const reflector = reflectorWith(['tasks.read']);
      const prisma = prismaWithToken(['tasks.read'], true);
      const ctx = makeContext(function read() {}, { authorization: 'Bearer ydv_at_abc' });

      await expect(guard(reflector, prisma).canActivate(ctx)).rejects.toBeInstanceOf(UnauthorizedException);
    });

    it('throws UnauthorizedException (401) for an expired token', async () => {
      const reflector = reflectorWith(['tasks.read']);
      const prisma = prismaWithToken(['tasks.read'], false, true);
      const ctx = makeContext(function read() {}, { authorization: 'Bearer ydv_at_abc' });

      await expect(guard(reflector, prisma).canActivate(ctx)).rejects.toBeInstanceOf(UnauthorizedException);
    });

    it('throws UnauthorizedException (401) for a missing bearer token', async () => {
      const reflector = reflectorWith(['tasks.read']);
      const prisma = prismaWithToken(['tasks.read']);
      const ctx = makeContext(function read() {}, {});

      await expect(guard(reflector, prisma).canActivate(ctx)).rejects.toBeInstanceOf(UnauthorizedException);
    });
  });

  describe('403 Forbidden — token is valid but scope is wrong', () => {
    it('throws ForbiddenException (403) when the route has no @Scopes', async () => {
      const reflector = reflectorWith(undefined);
      const prisma = prismaWithToken(['tasks.read']);
      const ctx = makeContext(function noScope() {}, { authorization: 'Bearer ydv_at_abc' });

      await expect(guard(reflector, prisma).canActivate(ctx)).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('throws ForbiddenException (403) when @Scopes is an empty array', async () => {
      const reflector = reflectorWith([]);
      const prisma = prismaWithToken(['tasks.read']);
      const ctx = makeContext(function emptyScope() {}, { authorization: 'Bearer ydv_at_abc' });

      await expect(guard(reflector, prisma).canActivate(ctx)).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('throws ForbiddenException (403) when the token is missing the required scope', async () => {
      const reflector = reflectorWith(['tasks.write']);
      const prisma = prismaWithToken(['tasks.read']);
      const ctx = makeContext(function write() {}, { authorization: 'Bearer ydv_at_abc' });

      await expect(guard(reflector, prisma).canActivate(ctx)).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('throws ForbiddenException (403) for a planning.read token on a planning.write route', async () => {
      const reflector = reflectorWith(['planning.write']);
      const prisma = prismaWithToken(['planning.read']);
      const ctx = makeContext(function approve() {}, { authorization: 'Bearer ydv_at_abc' });

      await expect(guard(reflector, prisma).canActivate(ctx)).rejects.toBeInstanceOf(ForbiddenException);
    });
  });
});

/**
 * P0 — the response payload. The 403 carries INSUFFICIENT_SCOPE with the
 * required, held and missing scopes so the client library can prompt for the
 * right re-consent instead of guessing.
 */
describe('JwtAuthGuard — P0 scope enforcement payload', () => {
  it('names the missing scope in the error payload', async () => {
    const reflector = reflectorWith(['tasks.write']);
    const prisma = prismaWithToken(['tasks.read']);
    const ctx = makeContext(function write() {}, { authorization: 'Bearer ydv_at_abc' });

    let caught: unknown;
    try {
      await guard(reflector, prisma).canActivate(ctx);
    } catch (e) {
      caught = e;
    }

    expect(caught).toBeInstanceOf(ForbiddenException);
    const response = (caught as ForbiddenException).getResponse() as Record<string, unknown>;
    expect(response.code).toBe('INSUFFICIENT_SCOPE');
    expect(response.missing).toEqual(['tasks.write']);
    expect(response.required).toEqual(['tasks.write']);
    expect(response.held).toEqual(['tasks.read']);
  });

  it('carries the INSUFFICIENT_SCOPE code when the route has no @Scopes', async () => {
    const reflector = reflectorWith(undefined);
    const prisma = prismaWithToken(['tasks.read']);
    const ctx = makeContext(function noScope() {}, { authorization: 'Bearer ydv_at_abc' });

    let caught: unknown;
    try {
      await guard(reflector, prisma).canActivate(ctx);
    } catch (e) {
      caught = e;
    }

    expect(caught).toBeInstanceOf(ForbiddenException);
    const response = (caught as ForbiddenException).getResponse() as Record<string, unknown>;
    expect(response.code).toBe('INSUFFICIENT_SCOPE');
    expect(response.required).toEqual([]);
  });
});

/**
 * P0 — the happy paths. An OAuth token with the right scope passes; a JWT
 * session (the user in person) passes regardless of scopes.
 */
describe('JwtAuthGuard — P0 happy paths', () => {
  it('admits an OAuth token that holds the required scope', async () => {
    const reflector = reflectorWith(['tasks.read']);
    const prisma = prismaWithToken(['tasks.read']);
    const ctx = makeContext(function read() {}, { authorization: 'Bearer ydv_at_abc' });

    await expect(guard(reflector, prisma).canActivate(ctx)).resolves.toBe(true);
  });

  it('admits an OAuth token that holds more scopes than required', async () => {
    const reflector = reflectorWith(['tasks.read']);
    const prisma = prismaWithToken(['tasks.read', 'tasks.write']);
    const ctx = makeContext(function read() {}, { authorization: 'Bearer ydv_at_abc' });

    await expect(guard(reflector, prisma).canActivate(ctx)).resolves.toBe(true);
  });

  it('admits a JWT session token regardless of @Scopes', async () => {
    const reflector = reflectorWith(['tasks.write']);
    const prisma = prismaWithToken([]);
    const jwt = {
      verifyAsync: jest.fn(async () => ({ sub: USER, email: 'u@e.x', type: 'access' })),
    } as unknown as JwtService;
    const ctx = makeContext(function write() {}, { authorization: 'Bearer eyJhbGc...' });

    await expect(guard(reflector, prisma, jwt).canActivate(ctx)).resolves.toBe(true);
  });

  it('admits a JWT session token on a route with no @Scopes', async () => {
    const reflector = reflectorWith(undefined);
    const prisma = prismaWithToken([]);
    const jwt = {
      verifyAsync: jest.fn(async () => ({ sub: USER, email: 'u@e.x', type: 'access' })),
    } as unknown as JwtService;
    const ctx = makeContext(function noScope() {}, { authorization: 'Bearer eyJhbGc...' });

    await expect(guard(reflector, prisma, jwt).canActivate(ctx)).resolves.toBe(true);
  });

  it('admits any request on a @Public route', async () => {
    const reflector = reflectorWith(undefined, true);
    const prisma = prismaWithToken([]);
    const ctx = makeContext(function publicRoute() {}, { authorization: 'Bearer anything' });

    await expect(guard(reflector, prisma).canActivate(ctx)).resolves.toBe(true);
  });
});
