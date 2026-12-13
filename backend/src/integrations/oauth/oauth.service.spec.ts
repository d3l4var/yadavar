import { createHash } from 'node:crypto';
import { OAuthService, ACCESS_TTL_MS, CODE_TTL_MS, type OAuthScope } from './oauth.service';

/**
 * OAuth is the one place where a bug means "someone else's app can read your
 * calendar", so the tests pin the properties the flow depends on: a code is
 * single-use and short-lived, a redirect must match exactly, a refresh rotates the
 * pair, an app cannot be granted more than it registered, and — P0 — two
 * concurrent exchanges of the same code or refresh token cannot both succeed.
 */

const USER = '11111111-1111-1111-1111-111111111111';
const hash = (v: string) => createHash('sha256').update(v).digest('hex');

function fakePrisma() {
  const clients: any[] = [];
  const codes: any[] = [];
  const tokens: any[] = [];
  let seq = 0;

  const prisma: any = {
    clients,
    codes,
    tokens,
    oauth_clients: {
      create: async ({ data }: any) => {
        const row = { id: `c-${++seq}`, is_active: true, created_at: new Date(), ...data };
        clients.push(row);
        return row;
      },
      findMany: async ({ where }: any) => clients.filter((c) => c.user_id === where.user_id),
      findFirst: async ({ where }: any) => clients.find((c) => c.id === where.id && c.user_id === where.user_id) ?? null,
      findUnique: async ({ where }: any) =>
        clients.find((c) => (where.client_id ? c.client_id === where.client_id : c.id === where.id)) ?? null,
      delete: async ({ where }: any) => {
        const i = clients.findIndex((c) => c.id === where.id);
        clients.splice(i, 1);
        return {};
      },
    },
    oauth_authorization_codes: {
      create: async ({ data }: any) => {
        const row = { id: `code-${++seq}`, consumed_at: null, ...data };
        codes.push(row);
        return row;
      },
      findUnique: async ({ where }: any) => codes.find((c) => c.code_hash === where.code_hash) ?? null,
      update: async ({ where, data }: any) => {
        const row = codes.find((c) => c.id === where.id);
        Object.assign(row, data);
        return row;
      },
      // P0 — the atomic compare-and-swap. The WHERE clause includes consumed_at:
      // null, so only a code that is still unconsumed is affected. A count of zero
      // means another request won the race.
      updateMany: async ({ where, data }: any) => {
        let count = 0;
        for (const row of codes) {
          if (where.id && row.id !== where.id) continue;
          if (where.consumed_at === null && row.consumed_at) continue;
          Object.assign(row, data);
          count += 1;
        }
        return { count };
      },
    },
    oauth_tokens: {
      create: async ({ data }: any) => {
        const row = { id: `t-${++seq}`, revoked_at: null, ...data };
        tokens.push(row);
        return row;
      },
      findUnique: async ({ where }: any) =>
        tokens.find((t) => (where.access_token_hash ? t.access_token_hash === where.access_token_hash : t.refresh_token_hash === where.refresh_token_hash)) ?? null,
      update: async ({ where, data }: any) => {
        const row = tokens.find((t) => t.id === where.id);
        Object.assign(row, data);
        return row;
      },
      findMany: async ({ where, take }: any = {}) =>
        tokens
          .filter((t) => (where?.client_id ? t.client_id === where.client_id : true))
          .filter((t) => (where?.revoked_at?.not === null ? Boolean(t.revoked_at) : true))
          .slice(0, take ?? 100),
      updateMany: async ({ where, data }: any) => {
        let count = 0;
        for (const row of tokens) {
          if (where.id && row.id !== where.id) continue;
          if (where.client_id && row.client_id !== where.client_id) continue;
          // P0 — the atomic rotation guard. revoked_at: null in the WHERE means
          // only an unrevoked token is affected.
          if (where.revoked_at === null && row.revoked_at) continue;
          const digests = where.OR as { access_token_hash?: string; refresh_token_hash?: string }[];
          if (digests && !digests.some((d) => d.access_token_hash === row.access_token_hash || d.refresh_token_hash === row.refresh_token_hash)) continue;
          Object.assign(row, data);
          count += 1;
        }
        return { count };
      },
    },
  };
  return prisma;
}

function service() {
  const prisma = fakePrisma();
  const audit = { log: jest.fn(async () => undefined) };
  return { prisma, audit, oauth: new OAuthService(prisma, audit as never) };
}

describe('OAuthService — clients', () => {
  it('shows the client secret once and stores only its hash', async () => {
    const { prisma, oauth, audit } = service();
    const created = await oauth.registerClient(USER, { name: 'App', redirect_uris: ['https://app.example/cb'], scopes: ['tasks.read'] });

    expect(created.client_secret).toMatch(/^ydv_secret_/);
    expect(prisma.clients[0].client_secret_hash).toBe(hash(created.client_secret));
    expect(prisma.clients[0].client_secret_hash).not.toContain(created.client_secret);

    const listed = await oauth.listClients(USER);
    expect(JSON.stringify(listed)).not.toContain(created.client_secret);
    // Registering an app that may act for the user is an auditable event.
    expect(audit.log).toHaveBeenCalledWith(expect.objectContaining({ actorType: 'EXTERNAL', action: 'WRITE', targetEntity: 'oauth_clients' }));
  });
});

describe('OAuthService — authorize', () => {
  async function setup(scopes: OAuthScope[] = ['tasks.read']) {
    const ctx = service();
    const client = await ctx.oauth.registerClient(USER, { name: 'App', redirect_uris: ['https://app.example/cb'], scopes });
    return { ...ctx, client };
  }

  it('refuses a redirect_uri that is not registered, exactly', async () => {
    const { oauth, client } = await setup();
    await expect(
      oauth.authorize(USER, { client_id: client.client_id, redirect_uri: 'https://app.example/cb/extra', approve: true }),
    ).rejects.toThrow(/redirect_uri is not registered/);
  });

  it('refuses scopes the client never registered', async () => {
    const { oauth, client } = await setup(['tasks.read']);
    await expect(
      oauth.authorize(USER, { client_id: client.client_id, redirect_uri: 'https://app.example/cb', scope: 'calendar.write', approve: true }),
    ).rejects.toThrow(/not registered/);
  });

  it('returns access_denied instead of a code when the user refuses', async () => {
    const { oauth, client, prisma } = await setup();
    const result = await oauth.authorize(USER, { client_id: client.client_id, redirect_uri: 'https://app.example/cb', approve: false, state: 'xyz' });
    expect(result.code).toBeNull();
    expect(result.redirect_url).toContain('error=access_denied');
    expect(result.redirect_url).toContain('state=xyz');
    expect(prisma.codes).toHaveLength(0);
  });

  it('narrows the granted scopes to what was asked', async () => {
    const { oauth, client } = await setup(['tasks.read', 'calendar.read']);
    const result = await oauth.authorize(USER, { client_id: client.client_id, redirect_uri: 'https://app.example/cb', scope: 'calendar.read', approve: true });
    expect(result.scopes).toEqual(['calendar.read']);
  });
});

describe('OAuthService — token', () => {
  async function issued(scopes: OAuthScope[] = ['tasks.read']) {
    const ctx = service();
    const client = await ctx.oauth.registerClient(USER, { name: 'App', redirect_uris: ['https://app.example/cb'], scopes });
    const auth = await ctx.oauth.authorize(USER, { client_id: client.client_id, redirect_uri: 'https://app.example/cb', approve: true });
    return { ...ctx, client, code: auth.code! };
  }

  it('exchanges a code for a token pair and marks the code consumed', async () => {
    const { oauth, client, code, prisma } = await issued();
    const token = await oauth.token({ grant_type: 'authorization_code', client_id: client.client_id, client_secret: client.client_secret, code });

    expect(token.access_token).toMatch(/^ydv_at_/);
    expect(token.refresh_token).toMatch(/^ydv_rt_/);
    expect(token.expires_in).toBe(Math.floor(ACCESS_TTL_MS / 1000));
    expect(prisma.codes[0].consumed_at).toBeInstanceOf(Date);

    const validated = await oauth.validateAccessToken(token.access_token);
    expect(validated).toEqual({ userId: USER, scopes: ['tasks.read'], clientId: prisma.clients[0].id });
  });

  it('refuses a replayed code', async () => {
    const { oauth, client, code } = await issued();
    await oauth.token({ grant_type: 'authorization_code', client_id: client.client_id, client_secret: client.client_secret, code });
    await expect(
      oauth.token({ grant_type: 'authorization_code', client_id: client.client_id, client_secret: client.client_secret, code }),
    ).rejects.toThrow(/already been used/);
  });

  it('refuses an expired code', async () => {
    const { oauth, client, code, prisma } = await issued();
    prisma.codes[0].expires_at = new Date(Date.now() - CODE_TTL_MS);
    await expect(
      oauth.token({ grant_type: 'authorization_code', client_id: client.client_id, client_secret: client.client_secret, code }),
    ).rejects.toThrow(/expired/);
  });

  it('refuses a wrong client secret', async () => {
    const { oauth, client, code } = await issued();
    await expect(
      oauth.token({ grant_type: 'authorization_code', client_id: client.client_id, client_secret: 'wrong', code }),
    ).rejects.toThrow(/Invalid client credentials/);
  });

  it('rotates the pair on refresh and kills the old one', async () => {
    const { oauth, client, code } = await issued();
    const first = await oauth.token({ grant_type: 'authorization_code', client_id: client.client_id, client_secret: client.client_secret, code });
    const second = await oauth.token({ grant_type: 'refresh_token', client_id: client.client_id, client_secret: client.client_secret, refresh_token: first.refresh_token });

    expect(second.access_token).not.toBe(first.access_token);
    expect(await oauth.validateAccessToken(first.access_token)).toBeNull();
    expect(await oauth.validateAccessToken(second.access_token)).not.toBeNull();
  });

  it('stops honouring a revoked token', async () => {
    const { oauth, client, code } = await issued();
    const token = await oauth.token({ grant_type: 'authorization_code', client_id: client.client_id, client_secret: client.client_secret, code });
    await oauth.revoke(client.client_id, client.client_secret, token.access_token);
    expect(await oauth.validateAccessToken(token.access_token)).toBeNull();
  });
});

/**
 * P0 — concurrency. The race condition the audit found: two concurrent exchanges
 * of the same authorization code (or the same refresh token) could both pass the
 * check-then-act and both issue a token pair. The fix is an atomic
 * compare-and-swap (`updateMany` with `consumed_at: null` / `revoked_at: null`
 * in the WHERE clause), and these tests pin that the loser of the race is
 * refused.
 *
 * The fake Prisma above honours the conditional WHERE, so the second call sees
 * a count of zero and throws. On a real PostgreSQL the same thing happens at the
 * row level: only one `UPDATE` can match the `WHERE consumed_at IS NULL`
 * predicate.
 */
describe('OAuthService — P0 concurrency', () => {
  async function issued() {
    const ctx = service();
    const client = await ctx.oauth.registerClient(USER, {
      name: 'App',
      redirect_uris: ['https://app.example/cb'],
      scopes: ['tasks.read', 'tasks.write'],
    });
    const auth = await ctx.oauth.authorize(USER, {
      client_id: client.client_id,
      redirect_uri: 'https://app.example/cb',
      approve: true,
    });
    return { ...ctx, client, code: auth.code! };
  }

  it('refuses a second concurrent exchange of the same authorization code', async () => {
    const { oauth, client, code } = await issued();

    // Two concurrent requests with the same code. Both pass the read-check
    // (code exists, not consumed, not expired, client matches). The atomic
    // updateMany is the gate: only the first to reach it wins.
    const [first, second] = await Promise.allSettled([
      oauth.token({ grant_type: 'authorization_code', client_id: client.client_id, client_secret: client.client_secret, code }),
      oauth.token({ grant_type: 'authorization_code', client_id: client.client_id, client_secret: client.client_secret, code }),
    ]);

    // Exactly one succeeds; the other is refused with "already been used".
    const successes = [first, second].filter((r) => r.status === 'fulfilled');
    const failures = [first, second].filter((r) => r.status === 'rejected');
    expect(successes).toHaveLength(1);
    expect(failures).toHaveLength(1);
    expect((failures[0] as PromiseRejectedResult).reason).toBeInstanceOf(Error);
    expect(((failures[0] as PromiseRejectedResult).reason as Error).message).toMatch(/already been used/);
  });

  it('refuses a second concurrent refresh of the same refresh token', async () => {
    const { oauth, client, code } = await issued();
    const first = await oauth.token({
      grant_type: 'authorization_code',
      client_id: client.client_id,
      client_secret: client.client_secret,
      code,
    });

    // Two concurrent refreshes with the same refresh token. Both pass the
    // read-check (token exists, not revoked, not expired, client matches). The
    // atomic updateMany with `revoked_at: null` is the gate: only the first to
    // reach it wins, the other gets a count of zero and is refused.
    const [a, b] = await Promise.allSettled([
      oauth.token({ grant_type: 'refresh_token', client_id: client.client_id, client_secret: client.client_secret, refresh_token: first.refresh_token }),
      oauth.token({ grant_type: 'refresh_token', client_id: client.client_id, client_secret: client.client_secret, refresh_token: first.refresh_token }),
    ]);

    // Exactly one succeeds; the other is refused with "Token has been revoked".
    const successes = [a, b].filter((r) => r.status === 'fulfilled');
    const failures = [a, b].filter((r) => r.status === 'rejected');
    expect(successes).toHaveLength(1);
    expect(failures).toHaveLength(1);
    expect((failures[0] as PromiseRejectedResult).reason).toBeInstanceOf(Error);
    expect(((failures[0] as PromiseRejectedResult).reason as Error).message).toMatch(/revoked/);
  });

  it('issues only one valid access token from a concurrent code exchange', async () => {
    const { oauth, client, code } = await issued();

    const [a, b] = await Promise.allSettled([
      oauth.token({ grant_type: 'authorization_code', client_id: client.client_id, client_secret: client.client_secret, code }),
      oauth.token({ grant_type: 'authorization_code', client_id: client.client_id, client_secret: client.client_secret, code }),
    ]);

    // Narrow both settled results explicitly: the type system must not assume
    // either promise fulfilled merely because the other branch is selected.
    const winnerResult = a.status === 'fulfilled' ? a : b;
    if (winnerResult.status !== 'fulfilled') {
      throw new Error('Expected exactly one concurrent exchange to succeed');
    }
    const loserResult = a.status === 'rejected' ? a : b;
    if (loserResult.status !== 'rejected') {
      throw new Error('Expected the losing concurrent exchange to be rejected');
    }

    const winner = winnerResult.value;
    expect(winner.access_token).toMatch(/^ydv_at_/);
    expect(await oauth.validateAccessToken(winner.access_token)).not.toBeNull();
    expect(loserResult.reason).toBeDefined();
  });
});
