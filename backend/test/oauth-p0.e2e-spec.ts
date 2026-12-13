import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { ResponseInterceptor } from '../src/common/http/response.interceptor';
import { AllExceptionsFilter } from '../src/common/http/all-exceptions.filter';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { OAuthService } from '../src/integrations/oauth/oauth.service';

/**
 * P0 — OAuth scope enforcement and atomic concurrency, on a real PostgreSQL.
 *
 * The unit tests in oauth.service.spec.ts pin the logic with a fake Prisma;
 * these tests pin the same properties against a real database, because the
 * atomic compare-and-swap is a row-level guarantee that a mock cannot prove.
 *
 * Scope enforcement: an OAuth token with tasks.read cannot reach POST /tasks
 * (403 INSUFFICIENT_SCOPE), and a route with no @Scopes is not reachable by an
 * OAuth token at all (403, not 401).
 *
 * Concurrency: two simultaneous exchanges of the same authorization code, and
 * two simultaneous refreshes of the same refresh token, must produce exactly
 * one success and one failure — not two successes.
 */

const TEST_DB = process.env.TEST_DATABASE_URL ?? 'postgresql://yadavar:yadavar_dev_pw@127.0.0.1:5432/yadavar_test';

describe('OAuth P0 — scope enforcement and concurrency (e2e)', () => {
  let app: INestApplication;
  let http: any;
  let prisma: PrismaService;
  let oauth: OAuthService;
  let userToken: string;
  let userId: string;
  const userEmail = `oauth-e2e-${Date.now()}@yadavar.test`;

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB;
    process.env.JWT_SECRET = 'e2e-secret-0123456789abcdef0123456789';
    process.env.REDIS_URL = process.env.REDIS_URL ?? 'redis://127.0.0.1:6379';

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api/v1', { exclude: ['health'] });
    app.useGlobalInterceptors(new ResponseInterceptor());
    app.useGlobalFilters(new AllExceptionsFilter());
    await app.init();
    http = app.getHttpServer();
    prisma = app.get(PrismaService);
    oauth = app.get(OAuthService);

    // Register a user and get a JWT session token (the user in person).
    const res = await request(http)
      .post('/api/v1/auth/register')
      .send({ email: userEmail, password: 'Passw0rd!123', display_name: 'OAuth E2E' })
      .expect(201);
    userToken = res.body.data.access_token;
    userId = res.body.data.user.id;
  });

  afterAll(async () => {
    await app?.close();
  });

  // ---------- helpers ----------

  /**
   * Register an OAuth client and exchange a code for an access token, all in one
   * step. Returns the access token and its scopes.
   */
  async function getAccessToken(scopes: string[]): Promise<{ accessToken: string; refreshToken: string; clientId: string }> {
    const client = await oauth.registerClient(userId, {
      name: `E2E ${scopes.join(',')} ${Date.now()}`,
      redirect_uris: ['https://app.example/cb'],
      scopes: scopes as any,
    });

    const auth = await oauth.authorize(userId, {
      client_id: client.client_id,
      redirect_uri: 'https://app.example/cb',
      approve: true,
    });

    const token = await oauth.token({
      grant_type: 'authorization_code',
      client_id: client.client_id,
      client_secret: client.client_secret,
      code: auth.code!,
    });

    return {
      accessToken: token.access_token,
      refreshToken: token.refresh_token,
      clientId: client.id,
    };
  }

  const oauthAuth = (token: string) => ({ Authorization: `Bearer ${token}` });

  // ---------- scope enforcement ----------

  describe('scope enforcement on real routes', () => {
    it('admits a tasks.read token to GET /tasks', async () => {
      const { accessToken } = await getAccessToken(['tasks.read']);
      await request(http).get('/api/v1/tasks').set(oauthAuth(accessToken)).expect(200);
    });

    it('refuses a tasks.read token on POST /tasks with 403 INSUFFICIENT_SCOPE', async () => {
      const { accessToken } = await getAccessToken(['tasks.read']);
      const res = await request(http)
        .post('/api/v1/tasks')
        .set(oauthAuth(accessToken))
        .send({ title: 'نباید ساخته شود' })
        .expect(403);

      expect(res.body.error.code).toBe('INSUFFICIENT_SCOPE');
      expect(res.body.error.details.missing).toContain('tasks.write');
    });

    it('admits a tasks.write token to POST /tasks', async () => {
      const { accessToken } = await getAccessToken(['tasks.read', 'tasks.write']);
      const res = await request(http)
        .post('/api/v1/tasks')
        .set(oauthAuth(accessToken))
        .send({ title: 'وظیفه از OAuth' })
        .expect(201);

      expect(res.body.data.title).toBe('وظیفه از OAuth');
    });

    it('refuses a planning.read token on POST /planning/change-sets/:id/approve with 403', async () => {
      const { accessToken } = await getAccessToken(['planning.read']);
      const res = await request(http)
        .post('/api/v1/planning/change-sets/00000000-0000-0000-0000-000000000000/approve')
        .set(oauthAuth(accessToken))
        .send({ approved_changes: [] })
        .expect(403);

      expect(res.body.error.code).toBe('INSUFFICIENT_SCOPE');
      expect(res.body.error.details.missing).toContain('planning.write');
    });

    it('refuses any OAuth token on a route with no @Scopes (Events) with 403', async () => {
      // EventsController has no @Scopes, so it is not approved for OAuth at all.
      const { accessToken } = await getAccessToken(['tasks.read', 'tasks.write']);
      const res = await request(http).get('/api/v1/events').set(oauthAuth(accessToken)).expect(403);

      expect(res.body.error.code).toBe('INSUFFICIENT_SCOPE');
    });
  });

  describe('JWT session is the user in person', () => {
    it('admits a JWT session token on routes that require tasks.write', async () => {
      await request(http)
        .post('/api/v1/tasks')
        .set({ Authorization: `Bearer ${userToken}` })
        .send({ title: 'از جلسه کاربر' })
        .expect(201);
    });

    it('admits a JWT session token on routes with no @Scopes', async () => {
      await request(http).get('/api/v1/events').set({ Authorization: `Bearer ${userToken}` }).expect(200);
    });
  });

  // ---------- atomic concurrency ----------

  describe('atomic code consumption (real PostgreSQL)', () => {
    it('refuses a second concurrent exchange of the same authorization code', async () => {
      const client = await oauth.registerClient(userId, {
        name: 'Concurrency Code Test',
        redirect_uris: ['https://app.example/cb'],
        scopes: ['tasks.read', 'tasks.write'],
      });

      const auth = await oauth.authorize(userId, {
        client_id: client.client_id,
        redirect_uri: 'https://app.example/cb',
        approve: true,
      });

      // Two concurrent exchanges of the same code. On a real PostgreSQL, the
      // UPDATE ... WHERE consumed_at IS NULL is the atomic gate: only one
      // request can match it, the other gets count=0.
      const [a, b] = await Promise.allSettled([
        oauth.token({
          grant_type: 'authorization_code',
          client_id: client.client_id,
          client_secret: client.client_secret,
          code: auth.code!,
        }),
        oauth.token({
          grant_type: 'authorization_code',
          client_id: client.client_id,
          client_secret: client.client_secret,
          code: auth.code!,
        }),
      ]);

      const successes = [a, b].filter((r) => r.status === 'fulfilled');
      const failures = [a, b].filter((r) => r.status === 'rejected');
      expect(successes).toHaveLength(1);
      expect(failures).toHaveLength(1);
    });

    it('refuses a second concurrent refresh of the same refresh token', async () => {
      const client = await oauth.registerClient(userId, {
        name: 'Concurrency Refresh Test',
        redirect_uris: ['https://app.example/cb'],
        scopes: ['tasks.read'],
      });

      const auth = await oauth.authorize(userId, {
        client_id: client.client_id,
        redirect_uri: 'https://app.example/cb',
        approve: true,
      });

      const first = await oauth.token({
        grant_type: 'authorization_code',
        client_id: client.client_id,
        client_secret: client.client_secret,
        code: auth.code!,
      });

      // Two concurrent refreshes. The atomic UPDATE ... WHERE revoked_at IS NULL
      // is the gate: only one can match.
      const [a, b] = await Promise.allSettled([
        oauth.token({
          grant_type: 'refresh_token',
          client_id: client.client_id,
          client_secret: client.client_secret,
          refresh_token: first.refresh_token,
        }),
        oauth.token({
          grant_type: 'refresh_token',
          client_id: client.client_id,
          client_secret: client.client_secret,
          refresh_token: first.refresh_token,
        }),
      ]);

      const successes = [a, b].filter((r) => r.status === 'fulfilled');
      const failures = [a, b].filter((r) => r.status === 'rejected');
      expect(successes).toHaveLength(1);
      expect(failures).toHaveLength(1);
    });

    it('issues exactly one valid access token from a concurrent code exchange', async () => {
      const client = await oauth.registerClient(userId, {
        name: 'Concurrency Winner Test',
        redirect_uris: ['https://app.example/cb'],
        scopes: ['tasks.read'],
      });

      const auth = await oauth.authorize(userId, {
        client_id: client.client_id,
        redirect_uri: 'https://app.example/cb',
        approve: true,
      });

      const [a, b] = await Promise.allSettled([
        oauth.token({
          grant_type: 'authorization_code',
          client_id: client.client_id,
          client_secret: client.client_secret,
          code: auth.code!,
        }),
        oauth.token({
          grant_type: 'authorization_code',
          client_id: client.client_id,
          client_secret: client.client_secret,
          code: auth.code!,
        }),
      ]);

      // Exactly one access token is valid; the other request produced none.
      const winner = a.status === 'fulfilled' ? a.value : b.status === 'fulfilled' ? b.value : null;
      expect(winner).not.toBeNull();

      const validated = await oauth.validateAccessToken(winner!.access_token);
      expect(validated).not.toBeNull();
      expect(validated!.userId).toBe(userId);
    });
  });
});
