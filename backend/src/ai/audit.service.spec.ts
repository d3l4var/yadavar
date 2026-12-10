import { AiAuditService } from './audit.service';
import { AiEventBus, type AiEvent } from './events';

/**
 * P3.1 — the audit trail is the layer that makes the other two verifiable, so
 * two properties matter more than the SQL: a failed write never breaks the
 * caller, and a query is always scoped to one user.
 */

const fakePrisma = (over: { failCreate?: boolean } = {}) => {
  const rows: any[] = [];
  return {
    rows,
    ai_audit_log: {
      create: jest.fn(async ({ data }: any) => {
        if (over.failCreate) throw new Error('db down');
        rows.push(data);
        return { id: 'audit-1', ...data };
      }),
      findMany: jest.fn(async ({ where, take }: any) => {
        return rows.filter((row) => row.user_id === where.user_id).slice(0, take);
      }),
    },
  };
};

const entry = (over: Record<string, unknown> = {}) => ({
  user_id: '11111111-1111-1111-1111-111111111111',
  actor_type: 'AI_ENHANCEMENT' as const,
  action: 'READ' as const,
  target_entity: 'notes',
  target_id: '22222222-2222-2222-2222-222222222222',
  ...over,
});

describe('AiAuditService', () => {
  it('records an access with explicit defaults', async () => {
    const prisma = fakePrisma();
    const service = new AiAuditService(prisma as never, new AiEventBus());

    await service.record(entry());

    expect(prisma.ai_audit_log.create).toHaveBeenCalledTimes(1);
    const data = prisma.rows[0];
    expect(data.privacy_level).toBe('NA');
    expect(data.autonomy_level).toBe('NA');
    expect(data.action).toBe('READ');
  });

  it('never throws when the write fails — the request matters more', async () => {
    const prisma = fakePrisma({ failCreate: true });
    const service = new AiAuditService(prisma as never, new AiEventBus());

    await expect(service.record(entry())).resolves.toBeUndefined();
  });

  it('publishes the access on the internal bus', async () => {
    const prisma = fakePrisma();
    const bus = new AiEventBus();
    const seen: AiEvent[] = [];
    bus.subscribe('ai.access', (event) => {
      seen.push(event);
    });
    const service = new AiAuditService(prisma as never, bus);

    await service.record(entry({ action: 'DENIED', reason: 'private note' }));

    expect(seen).toHaveLength(1);
    expect(seen[0].action).toBe('DENIED');
    expect(seen[0].reason).toBe('private note');
  });

  it('a throwing listener cannot break the publisher', async () => {
    const prisma = fakePrisma();
    const bus = new AiEventBus();
    bus.subscribe('ai.access', () => {
      throw new Error('listener exploded');
    });
    const service = new AiAuditService(prisma as never, bus);

    await expect(service.record(entry())).resolves.toBeUndefined();
    expect(prisma.rows).toHaveLength(1);
  });

  it('rejects a malformed date range instead of returning everything', async () => {
    const service = new AiAuditService(fakePrisma() as never, new AiEventBus());
    await expect(service.list('u1', { from: 'not-a-date' })).rejects.toThrow(/valid date/);
    await expect(service.list('u1', { from: '2026-01-02T00:00:00Z', to: '2026-01-01T00:00:00Z' })).rejects.toThrow(
      /must not be after/,
    );
  });

  it('clamps the page size and scopes the query to the caller', async () => {
    const prisma = fakePrisma();
    const service = new AiAuditService(prisma as never, new AiEventBus());
    await service.record(entry({ user_id: 'owner' }));
    await service.record(entry({ user_id: 'someone-else' }));

    const mine = await service.list('owner', { limit: 5000 });
    expect(mine).toHaveLength(1);
    expect(prisma.ai_audit_log.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ take: 200, where: expect.objectContaining({ user_id: 'owner' }) }),
    );
  });
});
