/**
 * KAP-6 — the usage log records what happened, and never breaks the turn.
 */

import { describe, it, expect } from '@jest/globals';
import { KnowledgeUsageService } from './knowledge-usage.service';

function harness(behaviour: 'ok' | 'fail' = 'ok') {
  const created: Array<Record<string, unknown>> = [];
  const rows: Array<{ entry_ids: string[]; response_accepted: boolean }> = [];
  const prisma = {
    knowledge_usage_log: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        if (behaviour === 'fail') throw new Error('db down');
        created.push(data);
        return data;
      },
      findMany: async ({ where }: { where: { user_id: string } }) => {
        expect(where.user_id).toBe('u1');
        return rows;
      },
    },
  };
  return { service: new KnowledgeUsageService(prisma as never), created, rows };
}

describe('KnowledgeUsageService', () => {
  it('records the turn with the entry ids and the provider that answered', async () => {
    const { service, created } = harness();
    await service.record({
      userId: 'u1',
      runId: 'r1',
      entryIds: ['e1', 'e2'],
      intent: 'COUNSEL',
      emotion: 'خسته‌ام',
      provider: 'deepseek-v4-flash',
      tokensUsed: 271,
      accepted: true,
    });

    expect(created).toHaveLength(1);
    expect(created[0]).toMatchObject({
      user_id: 'u1',
      run_id: 'r1',
      entry_ids: ['e1', 'e2'],
      intent: 'COUNSEL',
      provider: 'deepseek-v4-flash',
      tokens_used: 271,
      response_accepted: true,
      rejection_reason: null,
    });
  });

  it('records a template answer as not accepted, with the reason', async () => {
    const { service, created } = harness();
    await service.record({
      userId: 'u1',
      entryIds: [],
      intent: 'COUNSEL',
      accepted: false,
      rejectionReason: 'TIMEOUT',
    });

    expect(created[0]).toMatchObject({
      entry_ids: [],
      provider: null,
      response_accepted: false,
      rejection_reason: 'TIMEOUT',
    });
  });

  it('truncates codes to the column width instead of letting PostgreSQL refuse the row', async () => {
    const { service, created } = harness();
    await service.record({
      userId: 'u1',
      entryIds: [],
      intent: 'COUNSEL',
      accepted: false,
      rejectionReason: 'A_REASON_THAT_IS_LONGER_THAN_FIFTY_CHARACTERS_FOR_SURE_YES',
    });
    expect(String(created[0].rejection_reason)).toHaveLength(50);
  });

  it('never throws when the log is unavailable — the answer matters more', async () => {
    const { service } = harness('fail');
    await expect(
      service.record({ userId: 'u1', entryIds: [], intent: 'COUNSEL', accepted: true }),
    ).resolves.toBeUndefined();
  });

  it('summarises how many answers were grounded, and in how many distinct entries', async () => {
    const { service, rows } = harness();
    rows.push(
      { entry_ids: ['e1', 'e2'], response_accepted: true },
      { entry_ids: ['e2'], response_accepted: false },
    );
    const summary = await service.summary('u1');
    expect(summary).toEqual({ total: 2, grounded: 1, entries: 2 });
  });
});
