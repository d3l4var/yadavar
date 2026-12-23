import Redis from 'ioredis';

/**
 * Every e2e file starts with an empty throttle window.
 *
 * The throttler counts `/auth/*` (10/min per IP) in Redis. `--runInBand` runs the
 * suites back-to-back from one address, so `app.e2e-spec` spends most of the
 * minute's budget and the next suite — registering its own user — fails on a 429
 * that says nothing about the code under test. globalSetup clears the window
 * once; clearing it per file does the same for every suite in the run.
 *
 * This talks to Redis through the driver the app already uses (ioredis) rather
 * than shelling out to `redis-cli`, which is not installed on the CI runner.
 * Within a file the counters behave normally, so the tests that flood a limiter
 * on purpose (e.g. `/oauth/token` 20/min) still see it trip.
 */
beforeAll(async () => {
  const client = new Redis(process.env.REDIS_URL ?? 'redis://127.0.0.1:6379', {
    lazyConnect: true,
    maxRetriesPerRequest: 1,
    retryStrategy: () => null,
  });
  client.on('error', () => undefined);
  try {
    await client.connect();
    const keys = await client.keys('throttle:*');
    if (keys.length) await client.del(...keys);
  } catch {
    /* redis unavailable: suites still run, they just share the window */
  } finally {
    client.disconnect();
  }
});
