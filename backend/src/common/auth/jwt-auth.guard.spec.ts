import { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { JwtAuthGuard } from './jwt-auth.guard';
import { IS_PUBLIC_KEY } from './public.decorator';
import { SCOPES_KEY } from './scopes.decorator';

/**
 * P0 — the guard is the choke point for OAuth scope enforcement. These tests pin
 * the default-deny policy: an OAuth access token without an explicit @Scopes on
 * the route is refused, and an OAuth token with the wrong scope is refused with
 * the missing scope named.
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

function guard(reflector: Reflector, prisma: any): JwtAuthGuard {
  const jwt = { verifyAsync: jest.fn() } as unknown as JwtService;
  const config = { get: jest.fn(() => 'test-secret-32-bytes-ok-for-tests-only') } as unknown as ConfigService;
  return new JwtAuthGuard(reflector, jwt, config, prisma);
}

describe('JwtAuthGuard — P0 OAuth scope enforcement', () => {
  describe('default-deny', () => {
    it('refuses an OAuth token when the route has no @Scopes', async () => {
      const reflector = reflectorWith(undefined);
      const prisma = prismaWithToken(['tasks.read']);
      const ctx = makeContext(function noScope() {}, { authorization: 'Bearer ydv_at_abc' });

      await expect(guard(reflector, prisma).canActivate(ctx)).rejects.toThrow(
        /Route is not available to OAuth access tokens/,
      );
    });

    it('refuses an OAuth token when @Scopes is an empty array', async () => {
      const reflector = reflectorWith([]);
      const prisma = prismaWithToken(['tasks.read']);
      const ctx = makeContext(function emptyScope() {}, { authorization: 'Bearer ydv_at_abc' });

      await expect(guard(reflector, prisma).canActivate(ctx)).rejects.toThrow(
        /Route is not available to OAuth access tokens/,
      );
    });

    it('refuses a revoked OAuth token even on a route with the right scope', async () => {
      const reflector = reflectorWith(['tasks.read']);
      const prisma = prismaWithToken(['tasks.read'], true);
      const ctx = makeContext(function read() {}, { authorization: 'Bearer ydv_at_abc' });

      await expect(guard(reflector, prisma).canActivate(ctx)).rejects.toThrow(
        /Invalid or expired access token/,
      );
    });

    it('refuses an expired OAuth token even on a route with the right scope', async () => {
      const reflector = reflectorWith(['tasks.read']);
      const prisma = prismaWithToken(['tasks.read'], false, true);
      const ctx = makeContext(function read() {}, { authorization: 'Bearer ydv_at_abc' });

      await expect(guard(reflector, prisma).canActivate(ctx)).rejects.toThrow(
        /Invalid or expired access token/,
      );
    });
  });

  describe('scope enforcement', () => {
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

    it('refuses an OAuth token missing the required write scope', async () => {
      const reflector = reflectorWith(['tasks.write']);
      const prisma = prismaWithToken(['tasks.read']);
      const ctx = makeContext(function write() {}, { authorization: 'Bearer ydv_at_abc' });

      // A tasks.read-only app must not reach POST /tasks.
      await expect(guard(reflector, prisma).canActivate(ctx)).rejects.toThrow(
        /Access token is missing scope: tasks\.write/,
      );
    });

    it('refuses a planning.read-only token on planning.write routes', async () => {
      const reflector = reflectorWith(['planning.write']);
      const prisma = prismaWithToken(['planning.read']);
      const ctx = makeContext(function approve() {}, { authorization: 'Bearer ydv_at_abc' });

      // The most consequential route in the app: approving a change set the AI
      // proposed. A read-only app must not reach it.
      await expect(guard(reflector, prisma).canActivate(ctx)).rejects.toThrow(
        /Access token is missing scope: planning\.write/,
      );
    });
  });

  describe('JWT session is the user in person', () => {
    it('admits a JWT session token regardless of @Scopes', async () => {
      const reflector = reflectorWith(['tasks.write']);
      const prisma = prismaWithToken([]);
      const jwt = {
        verifyAsync: jest.fn(async () => ({ sub: USER, email: 'u@e.x', type: 'access' })),
      } as unknown as JwtService;
      const config = { get: jest.fn(() => 'test-secret') } as unknown as ConfigService;
      const g = new JwtAuthGuard(reflector, jwt, config, prisma);
      const ctx = makeContext(function write() {}, { authorization: 'Bearer eyJhbGc...' });

      await expect(g.canActivate(ctx)).resolves.toBe(true);
    });

    it('admits a JWT session token on a route with no @Scopes', async () => {
      const reflector = reflectorWith(undefined);
      const prisma = prismaWithToken([]);
      const jwt = {
        verifyAsync: jest.fn(async () => ({ sub: USER, email: 'u@e.x', type: 'access' })),
      } as unknown as JwtService;
      const config = { get: jest.fn(() => 'test-secret') } as unknown as ConfigService;
      const g = new JwtAuthGuard(reflector, jwt, config, prisma);
      const ctx = makeContext(function noScope() {}, { authorization: 'Bearer eyJhbGc...' });

      await expect(g.canActivate(ctx)).resolves.toBe(true);
    });
  });

  describe('public routes', () => {
    it('admits any request on a @Public route', async () => {
      const reflector = reflectorWith(undefined, true);
      const prisma = prismaWithToken([]);
      const ctx = makeContext(function publicRoute() {}, { authorization: 'Bearer anything' });

      await expect(guard(reflector, prisma).canActivate(ctx)).resolves.toBe(true);
    });
  });
});
