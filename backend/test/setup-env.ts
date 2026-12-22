/**
 * Runs before any test module is imported (jest `setupFiles`), so ConfigModule.forRoot()
 * sees the test database instead of the dev .env values.
 */
process.env.DATABASE_URL =
  process.env.TEST_DATABASE_URL ?? 'postgresql://yadavar:yadavar_dev_pw@127.0.0.1:5432/yadavar_test';
process.env.JWT_SECRET = process.env.JWT_SECRET ?? 'e2e-secret-0123456789abcdef0123456789';
process.env.REDIS_URL = process.env.REDIS_URL ?? 'redis://127.0.0.1:6379';
process.env.NODE_ENV = 'test';

/**
 * The suite pins the rule-based planner. A developer's `.env` carries the real
 * provider key, and with consent on the A4 planner hands the turn to the model —
 * so the agent assertions ("deterministic: true", the exact tool calls) would
 * measure a third party instead of this code. The provider path has its own
 * unit specs and the AX probes; an e2e run whose answers depend on gapgpt is a
 * test that fails on the machine that happens to hold a key.
 */
process.env.LLM_API_KEY = '';
// BYOK — the e2e suite starts a stub provider on 127.0.0.1; nothing else may opt in.
process.env.LLM_ALLOW_LOCAL_PROVIDER = '1';
process.env.LLM_BASE_URL = '';

// A5 — the internal tick is token-guarded; the e2e app gets a known token.
process.env.SCHEDULER_TOKEN ??= 'e2e-scheduler-token-0123456789abcdef';
