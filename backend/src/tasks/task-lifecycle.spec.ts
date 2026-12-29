import { AppError } from '../common/http/app-error';
import {
  assertPatchableStatus,
  executionEventFor,
  PATCHABLE_STATUSES,
  transitionLifecycle,
  type TaskStatus,
} from './task-lifecycle';

/**
 * The lifecycle contract in isolation.
 *
 * `transitionLifecycle` is what every status writer calls, so its rules are
 * pinned here without a database: the mapping from a status move to an
 * execution event, the no-op for a move that changes nothing, the guarded write
 * that a losing race matches zero rows on, and the order lock → write → event.
 */

type Row = { id: string; title: string; status: TaskStatus };

const USER = '11111111-1111-4111-8111-111111111111';
const A = '22222222-2222-4222-8222-222222222221';
const B = '22222222-2222-4222-8222-222222222222';

function makeClient(rows: Row[]) {
  const events: Array<Record<string, unknown>> = [];
  const updates: Array<Record<string, unknown>> = [];
  const client = {
    tasks: {
      findMany: jest.fn(async ({ where }: { where: { id: { in: string[] } } }) =>
        rows.filter((row) => where.id.in.includes(row.id)).map((row) => ({ id: row.id }))),
      updateMany: jest.fn(async ({ where, data }: { where: { id: string; status: TaskStatus }; data: Record<string, unknown> }) => {
        const row = rows.find((candidate) => candidate.id === where.id);
        if (!row || row.status !== where.status) return { count: 0 };
        row.status = data.status as TaskStatus;
        updates.push({ where, data });
        return { count: 1 };
      }),
    },
    $queryRaw: jest.fn(async (_strings: TemplateStringsArray, id: string) => {
      const row = rows.find((candidate) => candidate.id === id);
      return row ? [{ ...row }] : [];
    }),
    task_execution_events: {
      create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
        events.push(data);
        return data;
      }),
    },
  };
  return { client: client as never, api: client, events, updates, rows };
}

describe('executionEventFor — the mapping', () => {
  const cases: Array<[TaskStatus, TaskStatus, string | null]> = [
    ['INBOX', 'IN_PROGRESS', 'STARTED'],
    ['READY', 'IN_PROGRESS', 'STARTED'],
    ['SCHEDULED', 'IN_PROGRESS', 'STARTED'],
    ['IN_PROGRESS', 'COMPLETED', 'COMPLETED'],
    ['READY', 'COMPLETED', 'COMPLETED'],
    ['READY', 'BLOCKED', 'BLOCKED'],
    ['READY', 'STUCK', 'BLOCKED'],
    ['READY', 'CANCELED', 'ABANDONED'],
    ['IN_PROGRESS', 'READY', 'PAUSED'],
    ['IN_PROGRESS', 'INBOX', 'PAUSED'],
    ['IN_PROGRESS', 'SCHEDULED', 'PAUSED'],
    ['INBOX', 'READY', null],
    ['READY', 'SCHEDULED', null],
    ['READY', 'INBOX', null],
    ['READY', 'ARCHIVED', null],
    ['IN_PROGRESS', 'IN_PROGRESS', null],
  ];

  it.each(cases)('%s → %s records %s', (from, to, kind) => {
    expect(executionEventFor(from, to)).toBe(kind);
  });

  it('records RESUMED only when the caller asked to resume a running task', () => {
    expect(executionEventFor('IN_PROGRESS', 'IN_PROGRESS', { resume: true })).toBe('RESUMED');
    expect(executionEventFor('READY', 'IN_PROGRESS', { resume: true })).toBe('STARTED');
  });
});

describe('assertPatchableStatus', () => {
  it('allows reopening and the route-less states, and refuses the ones with a route', () => {
    for (const status of PATCHABLE_STATUSES) expect(() => assertPatchableStatus(status)).not.toThrow();
    expect(PATCHABLE_STATUSES).toEqual(['INBOX', 'READY', 'BLOCKED', 'STUCK', 'CANCELED', 'ARCHIVED']);
    for (const status of ['IN_PROGRESS', 'COMPLETED', 'SCHEDULED'] as TaskStatus[]) {
      expect(() => assertPatchableStatus(status)).toThrow(AppError);
    }
  });
});

describe('transitionLifecycle', () => {
  it('writes once and records one STARTED event for a real transition', async () => {
    const { client, api, events, updates } = makeClient([{ id: A, title: 'کار', status: 'READY' }]);

    const result = await transitionLifecycle(client, USER, [A], 'IN_PROGRESS');

    expect(result.affected).toBe(1);
    expect(result.transitions[0]).toMatchObject({ task_id: A, from: 'READY', to: 'IN_PROGRESS', kind: 'STARTED' });
    expect(updates).toHaveLength(1);
    expect(updates[0]).toMatchObject({
      where: { id: A, user_id: USER, status: 'READY' },
      data: { status: 'IN_PROGRESS', completed_at: null },
    });
    expect(events).toEqual([{ task_id: A, user_id: USER, kind: 'STARTED', note: null }]);
    // Lock → guarded write → event, in that order.
    expect(api.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(api.tasks.updateMany.mock.invocationCallOrder[0]);
    expect(api.tasks.updateMany.mock.invocationCallOrder[0]).toBeLessThan(api.task_execution_events.create.mock.invocationCallOrder[0]);
  });

  it('is a no-op when the task is already in the target status', async () => {
    const { client, api, events, updates } = makeClient([{ id: A, title: 'کار', status: 'COMPLETED' }]);

    const result = await transitionLifecycle(client, USER, [A], 'COMPLETED');

    expect(result.affected).toBe(0);
    expect(updates).toHaveLength(0);
    expect(events).toHaveLength(0);
    expect(api.tasks.updateMany).not.toHaveBeenCalled();
  });

  it('records RESUMED for an explicit resume without moving the status', async () => {
    const { client, events } = makeClient([{ id: A, title: 'کار', status: 'IN_PROGRESS' }]);

    const result = await transitionLifecycle(client, USER, [A], 'IN_PROGRESS', { resume: true });

    expect(result.transitions[0]).toMatchObject({ from: 'IN_PROGRESS', to: 'IN_PROGRESS', kind: 'RESUMED' });
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ kind: 'RESUMED' });
  });

  it('writes nothing and records nothing when the guarded write loses the race', async () => {
    const { client, events } = makeClient([{ id: A, title: 'کار', status: 'READY' }]);
    // Another transaction moved the row between the lock and the write.
    (client as unknown as { tasks: { updateMany: jest.Mock } }).tasks.updateMany.mockResolvedValueOnce({ count: 0 });

    const result = await transitionLifecycle(client, USER, [A], 'IN_PROGRESS');

    expect(result.affected).toBe(0);
    expect(events).toHaveLength(0);
  });

  it('never touches an id the caller does not own', async () => {
    const { client, api, events } = makeClient([{ id: A, title: 'کار', status: 'READY' }]);

    const result = await transitionLifecycle(client, USER, [A, B], 'COMPLETED');

    expect(result.affected).toBe(1);
    expect(result.transitions.map((t) => t.task_id)).toEqual([A]);
    expect(api.$queryRaw).toHaveBeenCalledTimes(1);
    expect(events).toHaveLength(1);
  });

  it('runs `before` after the lock and refuses the whole transition when it throws', async () => {
    const { client, api, events, updates } = makeClient([{ id: A, title: 'کار', status: 'IN_PROGRESS' }]);

    await expect(
      transitionLifecycle(client, USER, [A], 'IN_PROGRESS', {
        resume: true,
        before: async () => {
          throw AppError.conflict('already running');
        },
      }),
    ).rejects.toMatchObject({ status: 409 });

    expect(api.$queryRaw).toHaveBeenCalledTimes(1);
    expect(updates).toHaveLength(0);
    expect(events).toHaveLength(0);
  });

  it('lets `after` name the event (the step it started) and `data` add columns', async () => {
    const { client, events, updates } = makeClient([{ id: A, title: 'کار', status: 'READY' }]);

    await transitionLifecycle(client, USER, [A], 'COMPLETED', {
      data: () => ({ actual_duration_minutes: 12 }),
      after: async () => 'progress_step:abc',
    });

    expect(updates[0]).toMatchObject({ data: { status: 'COMPLETED', actual_duration_minutes: 12 } });
    expect((updates[0].data as Record<string, unknown>).completed_at).toBeInstanceOf(Date);
    expect(events[0]).toMatchObject({ kind: 'COMPLETED', note: 'progress_step:abc' });
  });

  it('locks and writes every task in a selection, counting only real changes', async () => {
    const { client, api, events } = makeClient([
      { id: A, title: 'الف', status: 'READY' },
      { id: B, title: 'ب', status: 'COMPLETED' },
    ]);

    const result = await transitionLifecycle(client, USER, [A, B], 'COMPLETED');

    expect(result.affected).toBe(1);
    expect(api.$queryRaw).toHaveBeenCalledTimes(2);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ task_id: A, kind: 'COMPLETED' });
  });

  it('can borrow only the guarded write without recording a second event', async () => {
    const { client, events, updates } = makeClient([{ id: A, title: 'کار', status: 'READY' }]);

    const result = await transitionLifecycle(client, USER, [A], 'COMPLETED', { recordEvent: false });

    expect(result.affected).toBe(1);
    expect(updates).toHaveLength(1);
    expect(events).toHaveLength(0);
  });

  it('returns nothing for an empty selection without querying', async () => {
    const { client, api } = makeClient([]);
    const result = await transitionLifecycle(client, USER, [], 'READY');
    expect(result).toEqual({ affected: 0, transitions: [] });
    expect(api.tasks.findMany).not.toHaveBeenCalled();
  });
});
