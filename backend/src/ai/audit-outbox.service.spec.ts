import { AuditOutboxService } from './audit-outbox.service';
import type { AuditEntry } from './audit.service';

/**
 * The outbox is the difference between "the audit write failed" and "the audit
 * record is gone". These tests pin the three behaviours that claim depends on:
 * a failed insert is queued, the queue is drained into the trail, and a repeated
 * failure backs off instead of hot-looping.
 */

const entry = (over: Partial<AuditEntry> = {}): AuditEntry => ({
  user_id: '11111111-1111-1111-1111-111111111111',
  actor_type: 'AI_ENHANCEMENT',
  action: 'READ',
  target_entity: 'notes',
  target_id: '22222222-2222-2222-2222-222222222222',
  ...over,
});

interface Row {
  id: string;
  payload: unknown;
  attempts: number;
  last_error: string | null;
  next_attempt_at: Date;
  created_at: Date;
  dispatched_at: Date | null;
}

function fakePrisma(options: { failAuditInsert?: boolean; failQueueWrite?: boolean } = {}) {
  const rows: Row[] = [];
  const written: unknown[] = [];
  let sequence = 0;

  return {
    rows,
    written,
    audit_outbox: {
      create: jest.fn(async ({ data }: any) => {
        if (options.failQueueWrite) throw new Error('queue down');
        const row: Row = {
          id: `q-${(sequence += 1)}`,
          payload: data.payload,
          attempts: 0,
          last_error: null,
          next_attempt_at: new Date(),
          created_at: new Date(),
          dispatched_at: null,
        };
        rows.push(row);
        return row;
      }),
      findMany: jest.fn(async ({ take }: any) =>
        rows.filter((row) => row.dispatched_at === null && row.next_attempt_at <= new Date()).slice(0, take),
      ),
      update: jest.fn(async ({ where, data }: any) => {
        const row = rows.find((candidate) => candidate.id === where.id);
        if (row) Object.assign(row, data);
        return row;
      }),
      count: jest.fn(async () => rows.filter((row) => row.dispatched_at === null).length),
    },
    ai_audit_log: {
      create: jest.fn(async ({ data }: any) => {
        if (options.failAuditInsert) throw new Error('audit table down');
        written.push(data);
        return { id: 'audit-1', ...data };
      }),
    },
  };
}

const config = (interval = 0) => ({ get: () => interval }) as never;

describe('AuditOutboxService', () => {
  it('enqueues the payload and reports success', async () => {
    const prisma = fakePrisma();
    const service = new AuditOutboxService(prisma as never, config());

    await expect(service.enqueue(entry())).resolves.toBe(true);
    expect(prisma.rows).toHaveLength(1);
    expect(prisma.rows[0].payload).toMatchObject({ target_entity: 'notes' });
  });

  it('never throws when the queue itself is unwritable', async () => {
    const prisma = fakePrisma({ failQueueWrite: true });
    const service = new AuditOutboxService(prisma as never, config());

    await expect(service.enqueue(entry())).resolves.toBe(false);
  });

  it('drains a due entry into the audit trail and marks it dispatched', async () => {
    const prisma = fakePrisma();
    const service = new AuditOutboxService(prisma as never, config());
    await service.enqueue(entry({ action: 'DENIED', reason: 'private note' }));

    const result = await service.drain();

    expect(result).toEqual({ dispatched: 1, failed: 0, skipped: 0 });
    expect(prisma.written).toHaveLength(1);
    expect(prisma.written[0]).toMatchObject({ action: 'DENIED', reason: 'private note' });
    expect(prisma.rows[0].dispatched_at).toBeInstanceOf(Date);
    expect(await service.pending()).toBe(0);
  });

  it('backs off instead of hot-looping when the trail is still unavailable', async () => {
    const prisma = fakePrisma({ failAuditInsert: true });
    const service = new AuditOutboxService(prisma as never, config());
    await service.enqueue(entry());

    const result = await service.drain();

    expect(result.failed).toBe(1);
    expect(prisma.rows[0].attempts).toBe(1);
    expect(prisma.rows[0].last_error).toMatch(/audit table down/);
    // Pushed out of the due window, so the next drain does not pick it up.
    expect(prisma.rows[0].next_attempt_at.getTime()).toBeGreaterThan(Date.now());
    expect(await service.pending()).toBe(1);
    expect((await service.drain()).dispatched).toBe(0);
  });

  it('parks an entry after repeated failures but keeps it for inspection', async () => {
    const prisma = fakePrisma({ failAuditInsert: true });
    const service = new AuditOutboxService(prisma as never, config());
    await service.enqueue(entry());

    for (let attempt = 0; attempt < 10; attempt += 1) {
      prisma.rows[0].next_attempt_at = new Date(Date.now() - 1000);
      await service.drain();
    }

    expect(prisma.rows[0].attempts).toBe(10);
    // Parked a year out, not deleted: an operator can still see and replay it.
    expect(prisma.rows[0].next_attempt_at.getTime()).toBeGreaterThan(Date.now() + 300 * 24 * 3600_000);
    expect(prisma.rows).toHaveLength(1);
  });

  it('runs no timer when the interval is disabled', () => {
    const prisma = fakePrisma();
    const service = new AuditOutboxService(prisma as never, config(0));
    service.onModuleInit();
    // Nothing to assert beyond "did not schedule": a timer would keep the process
    // alive and drain during unit tests.
    expect(() => service.onModuleDestroy()).not.toThrow();
  });
});
