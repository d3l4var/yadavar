import { createHmac } from 'node:crypto';
import { WebhooksService, MAX_ATTEMPTS, RETRY_DELAYS_SECONDS } from './webhooks.service';
import { safeFetchText } from '../discovery/connectors/safe-fetch';
import { SsrfError } from '../discovery/connectors/ssrf-guard';

jest.mock('../discovery/connectors/safe-fetch', () => ({ safeFetchText: jest.fn() }));

const safeFetchMock = safeFetchText as jest.MockedFunction<typeof safeFetchText>;

/**
 * Webhooks are a promise to an external system, so the tests pin the promises:
 * the secret never leaves, the signature is verifiable, a failure is retried on
 * the documented schedule, and the fifth failure actually disables the endpoint
 * instead of retrying forever.
 */

const USER = '11111111-1111-1111-1111-111111111111';
const SUB = '22222222-2222-2222-2222-222222222222';
const DELIVERY = '33333333-3333-3333-3333-333333333333';
const SECRET = 'a-very-secret-signing-key';

function fakePrisma(subOverrides: Record<string, unknown> = {}) {
  const subs: any[] = [];
  const deliveries: any[] = [];

  const prisma: any = {
    subs,
    deliveries,
    webhook_subscriptions: {
      create: jest.fn(async ({ data }: any) => {
        const row = { id: SUB, is_active: true, failure_count: 0, last_delivery_at: null, last_status: null, created_at: new Date(), ...data, ...subOverrides };
        subs.push(row);
        return row;
      }),
      // Honour the real query: active subscriptions that asked for this event.
      findMany: jest.fn(async ({ where }: any = {}) =>
        subs.filter((s) => s.is_active && (!where?.events?.has || s.events.includes(where.events.has))),
      ),
      findFirst: jest.fn(async () => subs[0] ?? null),
      update: jest.fn(async ({ where, data }: any) => {
        const row = subs.find((s) => s.id === where.id);
        for (const [key, value] of Object.entries(data)) {
          // Prisma's atomic operators arrive as { increment: n }.
          if (value && typeof value === 'object' && 'increment' in (value as object)) {
            row[key] = (row[key] ?? 0) + Number((value as { increment: number }).increment);
          } else {
            row[key] = value;
          }
        }
        return row;
      }),
      delete: jest.fn(async () => ({})),
    },
    webhook_deliveries: {
      create: jest.fn(async ({ data }: any) => {
        deliveries.push({ ...data });
        return data;
      }),
      findUnique: jest.fn(async ({ where }: any) => {
        const row = deliveries.find((d) => d.id === where.id);
        return row ? { ...row, webhook_subscriptions: subs[0] } : null;
      }),
      findMany: jest.fn(async () => deliveries.filter((d) => d.status === 'PENDING')),
      update: jest.fn(async ({ where, data }: any) => {
        const row = deliveries.find((d) => d.id === where.id);
        Object.assign(row, data);
        return row;
      }),
    },
    $transaction: jest.fn(async (ops: Promise<unknown>[]) => Promise.all(ops)),
  };
  return prisma;
}

function makeService(prisma: any) {
  const crypto = {
    encrypt: (plain: string) => `enc:v2:k1:${Buffer.from(plain).toString('base64')}`,
    decrypt: (value: string) => Buffer.from(value.split(':')[3], 'base64').toString('utf8'),
    isEncrypted: (v: string) => v.startsWith('enc:'),
  };
  const bus = { emit: jest.fn(), on: jest.fn(), off: jest.fn() };
  const config = { get: jest.fn(() => '0') }; // no interval in tests
  const service = new WebhooksService(prisma, crypto as any, config as any, bus as any);
  return { service, bus, crypto };
}

beforeEach(() => {
  safeFetchMock.mockReset();
});

describe('WebhooksService — the secret', () => {
  it('stores the signing key encrypted and returns only a fingerprint', async () => {
    const prisma = fakePrisma();
    const { service } = makeService(prisma);

    const created = await service.create(USER, { url: 'https://example.com/hook', events: ['task.created'], secret: SECRET });

    const stored = prisma.subs[0];
    expect(stored.secret_encrypted).toContain('enc:v2:');
    expect(stored.secret_encrypted).not.toContain(SECRET);
    // a fingerprint, not the secret, and not the ciphertext either
    expect(JSON.stringify(created)).not.toContain(SECRET);
    expect(JSON.stringify(created)).not.toContain('enc:v2:');
    expect(created.secret_fingerprint).toHaveLength(12);
  });

  it('signs the body with the stored key, so a receiver can verify it', async () => {
    const prisma = fakePrisma();
    const { service } = makeService(prisma);
    await service.create(USER, { url: 'https://example.com/hook', events: ['task.created'], secret: SECRET });
    safeFetchMock.mockResolvedValue({ status: 200, headers: {}, body: 'ok', bytes: 2, address: '1.2.3.4' } as any);

    await service.dispatch(USER, 'task.created', { task_id: 't1' });
    const delivery = prisma.deliveries[0];
    await service.attempt(delivery.id);

    const [, options] = safeFetchMock.mock.calls[0];
    const signed = String((options?.headers as Record<string, string>)['X-Yadavar-Signature']);
    const expected = createHmac('sha256', SECRET).update(String(options?.body)).digest('hex');
    expect(signed).toBe(`sha256=${expected}`);
    // and the body is exactly what was signed
    expect(JSON.parse(String(options?.body)).data).toEqual({ task_id: 't1' });
  });
});

describe('WebhooksService — dispatch', () => {
  it('queues one delivery per subscribed endpoint and ignores the rest', async () => {
    const prisma = fakePrisma();
    const { service } = makeService(prisma);
    await service.create(USER, { url: 'https://example.com/hook', events: ['task.created'], secret: SECRET });

    expect(await service.dispatch(USER, 'task.created', { task_id: 't1' })).toBe(1);
    expect(await service.dispatch(USER, 'note.created', { note_id: 'n1' })).toBe(0);
    expect(prisma.deliveries).toHaveLength(1);
  });

  it('never throws when the database is down — a webhook must not fail the request', async () => {
    const prisma = fakePrisma();
    prisma.webhook_subscriptions.findMany = jest.fn(async () => {
      throw new Error('db down');
    });
    const { service } = makeService(prisma);
    await expect(service.dispatch(USER, 'task.created', {})).resolves.toBe(0);
  });
});

describe('WebhooksService — retries', () => {
  async function failingAttempt(attempt = 1) {
    const prisma = fakePrisma();
    const { service, bus } = makeService(prisma);
    await service.create(USER, { url: 'https://example.com/hook', events: ['task.created'], secret: SECRET });
    await service.dispatch(USER, 'task.created', { task_id: 't1' });
    prisma.deliveries[0].id = DELIVERY;
    prisma.deliveries[0].attempt = attempt;
    safeFetchMock.mockRejectedValue(new Error('ECONNREFUSED'));
    const result = await service.attempt(DELIVERY);
    return { prisma, service, bus, result };
  }

  it('keeps the delivery pending and schedules the first retry in 30s', async () => {
    const { prisma, result } = await failingAttempt(1);
    const row = prisma.deliveries[0];
    expect(result.status).toBe('PENDING');
    expect(row.status).toBe('PENDING');
    expect(row.attempt).toBe(2);
    const delayMs = new Date(row.next_retry_at).getTime() - Date.now();
    expect(delayMs).toBeGreaterThan(RETRY_DELAYS_SECONDS[0] * 1000 - 5000);
    expect(delayMs).toBeLessThanOrEqual(RETRY_DELAYS_SECONDS[0] * 1000 + 1000);
    expect(prisma.subs[0].failure_count).toBe(1);
    expect(prisma.subs[0].is_active).toBe(true);
  });

  it('gives up on the fifth attempt, disables the endpoint and says so', async () => {
    const { prisma, bus, result } = await failingAttempt(MAX_ATTEMPTS);
    expect(result.status).toBe('FAILED');
    expect(prisma.deliveries[0].status).toBe('FAILED');
    expect(prisma.subs[0].is_active).toBe(false);
    expect(bus.emit).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'webhook.delivery_failed', userId: USER }),
    );
  });

  it('does not call an endpoint that has already been disabled', async () => {
    const prisma = fakePrisma();
    const { service } = makeService(prisma);
    await service.create(USER, { url: 'https://example.com/hook', events: ['task.created'], secret: SECRET });
    await service.dispatch(USER, 'task.created', {});
    prisma.deliveries[0].id = DELIVERY;
    prisma.deliveries[0].attempt = 2;
    // the endpoint was disabled after earlier failures, but this row is still queued
    prisma.subs[0].is_active = false;

    const result = await service.attempt(DELIVERY);
    expect(result.status).toBe('FAILED');
    expect(safeFetchMock).not.toHaveBeenCalled();
  });

  it('records an SSRF refusal as a failed attempt instead of a crash', async () => {
    const prisma = fakePrisma();
    const { service } = makeService(prisma);
    await service.create(USER, { url: 'http://169.254.169.254/latest', events: ['task.created'], secret: SECRET });
    await service.dispatch(USER, 'task.created', {});
    prisma.deliveries[0].id = DELIVERY;
    safeFetchMock.mockRejectedValue(new SsrfError('destination is a private address'));

    const result = await service.attempt(DELIVERY);
    expect(result.status).toBe('PENDING');
    expect(result.error).toContain('destination refused');
    expect(prisma.deliveries[0].last_error).toContain('private address');
  });
});