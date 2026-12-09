/**
 * Runs before any test module is imported (jest `setupFiles`), so ConfigModule.forRoot()
 * sees the test database instead of the dev .env values.
 */
process.env.DATABASE_URL =
  process.env.TEST_DATABASE_URL ?? 'postgresql://yadavar:yadavar_dev_pw@127.0.0.1:5432/yadavar_test';
process.env.JWT_SECRET = process.env.JWT_SECRET ?? 'e2e-secret-0123456789abcdef0123456789';
process.env.REDIS_URL = process.env.REDIS_URL ?? 'redis://127.0.0.1:6379';
process.env.NODE_ENV = 'test';
