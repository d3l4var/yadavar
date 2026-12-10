import { RedisThrottlerStorage } from './redis-throttler.storage';

/**
 * P2.7 — the storage is thin, but two things about it matter: the counter is
 * shared (Redis, not memory) and a Redis outage must not take the API down.
 * Both are tested here with a fake client, so no Redis is needed.
 */

const fakeClient = () => {
  const store = new Map<string, number>();
  return {
    store,
    incr: jest.fn(async (key: string) => {
      const next = (store.get(key) ?? 0) + 1;
      store.set(key, next);
      return next;
    }),
    pexpire: jest.fn(async () => 1),
    pttl: jest.fn(async (key: string) => (store.has(key) ? 30_000 : -2)),
    set: jest.fn(async (key: string) => {
      store.set(key, 1);
      return 'OK';
    }),
  };
};

const storage = (client: unknown) =>
  new RedisThrottlerStorage({ client } as never);

describe('RedisThrottlerStorage', () => {
  it('counts in Redis under a name-scoped key', async () => {
    const client = fakeClient();
    const subject = storage(client);

    const first = await subject.increment('ip:1.2.3.4', 60_000, 10, 0, 'minute');
    const second = await subject.increment('ip:1.2.3.4', 60_000, 10, 0, 'minute');

    expect(first.totalHits).toBe(1);
    expect(second.totalHits).toBe(2);
    expect(client.incr).toHaveBeenCalledWith('throttle:minute:ip:1.2.3.4');
    // The minute window must not share a counter with the hour window.
    await subject.increment('ip:1.2.3.4', 3_600_000, 100, 0, 'hour');
    expect(client.incr).toHaveBeenCalledWith('throttle:hour:ip:1.2.3.4');
  });

  it('sets the TTL only on the first hit in a window', async () => {
    const client = fakeClient();
    const subject = storage(client);
    await subject.increment('k', 60_000, 10, 0, 'minute');
    await subject.increment('k', 60_000, 10, 0, 'minute');
    expect(client.pexpire).toHaveBeenCalledTimes(1);
  });

  it('blocks once the limit is exceeded and remembers the block', async () => {
    const client = fakeClient();
    const subject = storage(client);

    await subject.increment('k', 60_000, 2, 30_000, 'minute');
    await subject.increment('k', 60_000, 2, 30_000, 'minute');
    const over = await subject.increment('k', 60_000, 2, 30_000, 'minute');
    expect(over.totalHits).toBe(3);
    expect(over.isBlocked).toBe(true);
    expect(over.timeToBlockExpire).toBe(30_000);
    expect(client.set).toHaveBeenCalledWith('throttle:minute:k:block', '1', 'PX', 30_000);

    // The next request is blocked by the stored block key, not by the count.
    const next = await subject.increment('k', 60_000, 2, 30_000, 'minute');
    expect(next.isBlocked).toBe(true);
  });

  it('does not block when blockDuration is zero', async () => {
    const client = fakeClient();
    const subject = storage(client);
    await subject.increment('k', 60_000, 1, 0, 'minute');
    const result = await subject.increment('k', 60_000, 1, 0, 'minute');
    expect(result.totalHits).toBe(2);
    expect(result.isBlocked).toBe(false);
  });

  it('fails open when Redis is unavailable', async () => {
    const client = {
      incr: jest.fn(async () => {
        throw new Error('ECONNREFUSED');
      }),
      pexpire: jest.fn(),
      pttl: jest.fn(),
      set: jest.fn(),
    };
    const subject = storage(client);

    const result = await subject.increment('k', 60_000, 1, 30_000, 'minute');
    expect(result.isBlocked).toBe(false);
    expect(result.totalHits).toBe(1);
  });
});
