import { RankingService } from './ranking.service';
import { prismaMock, resetPrismaMock, PrismaMock } from '../../test/helpers/prisma-mock';

/**
 * Unit tests for the DB-facing ranking service. Prisma is a double, so these
 * run without a database and pin the contracts that the pure engine cannot
 * express: filters, snapshot persistence, ownership and idempotency.
 */

const USER = '11111111-1111-1111-1111-111111111111';
const _OTHER_USER = '99999999-9999-9999-9999-999999999999';
const SNAPSHOT = '33333333-3333-3333-3333-333333333333';
const TASK = '22222222-2222-2222-2222-222222222222';
const KEY = '44444444-4444-4444-4444-444444444444';

const WEIGHTS = { p: 0.25, d: 0.2, i: 0.15, e: 0.15, h: 0.1, c: 0.15 };

describe('RankingService', () => {
  let service: RankingService;
  let prisma: PrismaMock;

  beforeEach(() => {
    prisma = prismaMock();
    service = new RankingService(prisma as never);

    prisma.ranking_weights.findFirst.mockResolvedValue({ version: 1, weights: WEIGHTS, is_active: true });
    prisma.users.findUnique.mockResolvedValue({ timezone: 'Asia/Tehran' });
    prisma.daily_checkins.findUnique.mockResolvedValue(null);
    prisma.planning_rules.findFirst.mockResolvedValue(null);
    prisma.calendar_entries.findMany.mockResolvedValue([]);
    prisma.tasks.findMany.mockResolvedValue([]);
    prisma.task_execution_events.findMany.mockResolvedValue([]);
    prisma.ranking_feedback.findMany.mockResolvedValue([]);
  });

  afterEach(() => resetPrismaMock(prisma));

  describe('AI-011 — feedback loop', () => {
    it('summarises the window and leaves the stored weights alone when there is no pattern', async () => {
      prisma.ranking_feedback.findMany.mockResolvedValue([
        { action: 'REJECT', reason: 'NO_TIME' },
        { action: 'ACCEPT', reason: null },
      ]);

      const summary = await service.feedbackSummary(USER);

      expect(summary.window_days).toBe(30);
      expect(summary.stats).toEqual({ total: 2, accepted: 1, rejected: 1, reasons: { NO_TIME: 1 } });
      expect(summary.adaptive.applied).toBe(false);
      expect(summary.adaptive.reason).toBe('not_enough_feedback');
      expect(summary.adaptive.weights).toEqual(WEIGHTS);
    });

    it('nudges capacity up after repeated NO_TIME rejections and keeps the weights valid', async () => {
      prisma.ranking_feedback.findMany.mockResolvedValue([
        { action: 'REJECT', reason: 'NO_TIME' },
        { action: 'REJECT', reason: 'NO_TIME' },
        { action: 'REJECT', reason: 'NO_TIME' },
        { action: 'REJECT', reason: 'NO_TIME' },
      ]);

      const summary = await service.feedbackSummary(USER);

      expect(summary.adaptive.applied).toBe(true);
      expect(summary.adaptive.reason).toBe('feedback_adapted');
      expect(summary.adaptive.adjustments).toEqual({ c: 0.03 });
      expect(summary.adaptive.weights.c).toBeGreaterThan(WEIGHTS.c);
      expect(summary.stored_weights).toEqual(WEIGHTS);
      const sum = Object.values(summary.adaptive.weights).reduce((total, value) => total + value, 0);
      expect(Math.abs(sum - 1)).toBeLessThan(1e-9);
    });

    it('ranks with the adapted weights and reports the adjustment in the result', async () => {
      prisma.ranking_feedback.findMany.mockResolvedValue([
        { action: 'REJECT', reason: 'LOW_ENERGY' },
        { action: 'REJECT', reason: 'LOW_ENERGY' },
        { action: 'REJECT', reason: 'LOW_ENERGY' },
      ]);

      const result = await service.rank(USER);

      expect(result.adaptive.applied).toBe(true);
      expect(result.adaptive.adjustments).toEqual({ e: 0.03 });
      // The context meta carries the weights the ranking actually used.
      expect(result.meta.weights.e).toBeGreaterThan(WEIGHTS.e);
    });
  });

  describe('weights', () => {
    it('refuses to rank when no weights version is active', async () => {
      prisma.ranking_weights.findFirst.mockResolvedValue(null);
      await expect(service.activeWeights()).rejects.toThrow(/No active ranking weights/);
    });

    it('rejects a weights payload that does not sum to 1', async () => {
      process.env.RANKING_ADMIN_EMAILS = 'admin@yadavar.app';
      await expect(service.createWeightsVersion('admin@yadavar.app', { ...WEIGHTS, p: 0.9 })).rejects.toThrow(/sum to 1/);
    });

    it('refuses weight changes for anyone outside the operator allowlist', async () => {
      process.env.RANKING_ADMIN_EMAILS = 'admin@yadavar.app';
      await expect(service.createWeightsVersion('someone@else.app', WEIGHTS)).rejects.toMatchObject({ code: 'FORBIDDEN' });
      process.env.RANKING_ADMIN_EMAILS = '';
      await expect(service.createWeightsVersion('admin@yadavar.app', WEIGHTS)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    });

    it('creates a new version and deactivates the previous one', async () => {
      prisma.ranking_weights.findFirst.mockResolvedValue({ version: 4 });
      prisma.ranking_weights.create.mockResolvedValue({ version: 5, is_active: true });

      process.env.RANKING_ADMIN_EMAILS = 'admin@yadavar.app';
      await service.createWeightsVersion('admin@yadavar.app', WEIGHTS);

      expect(prisma.ranking_weights.updateMany).toHaveBeenCalledWith({ where: { is_active: true }, data: { is_active: false } });
      expect(prisma.ranking_weights.create.mock.calls[0][0].data.version).toBe(5);
    });
  });

  describe('context', () => {
    it('passes the context and energy filters to the query', async () => {
      await service.nextActions(USER, { context: 'home', energy_level: 'LOW' });
      const where = prisma.tasks.findMany.mock.calls[0][0].where;
      expect(where.context).toBe('home');
      expect(where.energy_level).toBe('LOW');
      expect(where.user_id).toBe(USER);
      expect(where.deleted_at).toBeNull();
    });

    it('labels a missing working-hours rule as an assumption', async () => {
      const result = await service.nextActions(USER, {});
      expect(result.capacity.source).toBe('DEFAULT_ASSUMPTION');
      expect(result.capacity.time_minutes).toBe(480);
    });

    it('reports energy as unknown without a check-in', async () => {
      const result = await service.nextActions(USER, {});
      expect(result.energy.source).toBe('UNKNOWN');
      expect(result.energy.minutes).toBeNull();
    });

    it('uses the check-in energy when present', async () => {
      prisma.daily_checkins.findUnique.mockResolvedValue({ energy: 'HIGH', focus: 'DEEP', minutes_available: 90, skipped: false });
      const result = await service.nextActions(USER, {});
      expect(result.energy.source).toBe('CHECKIN');
      expect(result.energy.minutes).toBe(360);
    });
  });

  describe('next actions', () => {
    const task = (over: Record<string, unknown> = {}) => ({
      id: TASK,
      title: 'کار',
      status: 'READY',
      context: null,
      created_at: new Date('2026-12-01T08:00:00Z'),
      user_priority: 'HIGH',
      importance: 'HIGH',
      due_date: null,
      energy_level: 'MEDIUM',
      estimated_duration_minutes: 30,
      scheduled_slot_id: null,
      execution_readiness: 0.7,
      system_ranking: 30,
      ...over,
    });

    it('keeps the legacy response shape and adds the new fields', async () => {
      prisma.tasks.findMany.mockResolvedValue([task()]);
      const result = await service.nextActions(USER, {});

      expect(result).toHaveProperty('context');
      expect(result).toHaveProperty('energy_level');
      expect(result.next_actions[0]).toMatchObject({ id: TASK, title: 'کار', status: 'READY' });
      expect(result.next_actions[0]).toHaveProperty('score');
      expect(result.next_actions[0]).toHaveProperty('confidence');
      expect(result.next_actions[0]).toHaveProperty('components');
      expect(result.next_actions[0]).toHaveProperty('reasons');
      expect(result.weights_version).toBe(1);
    });

    it('never puts a completed task in the list', async () => {
      prisma.tasks.findMany.mockResolvedValue([task({ status: 'COMPLETED' }), task({ id: 'other' })]);
      const result = await service.nextActions(USER, {});
      expect(result.next_actions.map((item) => item.id)).toEqual(['other']);
    });

    it('separates blocked and stuck tasks from the ready list', async () => {
      prisma.tasks.findMany.mockResolvedValue([task({ status: 'BLOCKED' }), task({ id: 'stuck', status: 'STUCK' }), task({ id: 'ok' })]);
      const result = await service.nextActions(USER, {});
      expect(result.next_actions.map((item) => item.id)).toEqual(['ok']);
      expect(result.blocked.map((item) => item.task_id).sort()).toEqual([TASK, 'stuck'].sort());
    });

    it('writes no snapshot unless it is explicitly requested', async () => {
      prisma.tasks.findMany.mockResolvedValue([task()]);
      const result = await service.nextActions(USER, {});
      expect(prisma.ranking_snapshots.create).not.toHaveBeenCalled();
      expect(result.snapshot_id).toBeUndefined();
    });

    it('persists a snapshot with the weights version and engine version', async () => {
      prisma.tasks.findMany.mockResolvedValue([task()]);
      prisma.ranking_snapshots.create.mockResolvedValue({ id: SNAPSHOT, computed_at: new Date() });

      const result = await service.nextActions(USER, { snapshot: 'true' });

      expect(result.snapshot_id).toBe(SNAPSHOT);
      const data = prisma.ranking_snapshots.create.mock.calls[0][0].data;
      expect(data.weights_version).toBe(1);
      expect(data.engine_version).toBe('p2.1.0');
      expect(data.items[0]).toMatchObject({ task_id: TASK, rank: 1 });
      expect(data.context.capacity.source).toBe('DEFAULT_ASSUMPTION');
    });

    it('fails the request when the snapshot cannot be written', async () => {
      prisma.tasks.findMany.mockResolvedValue([task()]);
      prisma.ranking_snapshots.create.mockRejectedValue(new Error('db down'));
      await expect(service.nextActions(USER, { snapshot: 'true' })).rejects.toThrow('db down');
    });

    it('ranks live: the same task scores differently as the deadline approaches', async () => {
      prisma.tasks.findMany.mockResolvedValue([task({ due_date: new Date('2026-12-09T12:00:00Z') })]);
      const early = await service.nextActions(USER, {}, { now: new Date('2026-12-05T12:00:00Z') });
      const late = await service.nextActions(USER, {}, { now: new Date('2026-12-09T06:00:00Z') });
      expect(late.next_actions[0].score).toBeGreaterThan(early.next_actions[0].score);
    });
  });

  describe('feedback', () => {
    const dto = { snapshot_id: SNAPSHOT, task_id: TASK, action: 'ACCEPT' as const, idempotency_key: KEY };

    beforeEach(() => {
      prisma.ranking_snapshots.findFirst.mockResolvedValue({ items: [{ task_id: TASK }] });
      prisma.ranking_feedback.findUnique.mockResolvedValue(null);
      prisma.ranking_feedback.create.mockImplementation(async ({ data }: any) => ({ id: 'fb-1', ...data }));
    });

    const hashOf = (body: Record<string, unknown>) => RankingService.requestHash(body);

    it('replays the previous result for the exact same request', async () => {
      prisma.ranking_feedback.findUnique.mockResolvedValue({
        id: 'fb-1',
        request_hash: hashOf({ snapshot_id: SNAPSHOT, task_id: TASK, action: 'ACCEPT', reason: null, picked_task_id: null }),
      });

      const result = await service.submitFeedback(USER, dto);
      expect((result as { replayed?: boolean }).replayed).toBe(true);
      expect(prisma.ranking_feedback.create).not.toHaveBeenCalled();
    });

    it('rejects a reused key with a different body', async () => {
      prisma.ranking_feedback.findUnique.mockResolvedValue({ id: 'fb-1', request_hash: 'a-different-hash' });
      await expect(service.submitFeedback(USER, dto)).rejects.toMatchObject({ code: 'CONFLICT_STATUS' });
    });

    it('refuses a snapshot that belongs to another user', async () => {
      prisma.ranking_snapshots.findFirst.mockResolvedValue(null);
      await expect(service.submitFeedback(USER, dto)).rejects.toMatchObject({ code: 'NOT_FOUND' });
      expect(prisma.ranking_snapshots.findFirst.mock.calls[0][0].where).toMatchObject({ id: SNAPSHOT, user_id: USER });
    });

    it('refuses a task that is not part of the snapshot', async () => {
      prisma.ranking_snapshots.findFirst.mockResolvedValue({ items: [{ task_id: 'someone-else' }] });
      await expect(service.submitFeedback(USER, dto)).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    });

    it('requires picked_task_id for PICK_OTHER', async () => {
      await expect(service.submitFeedback(USER, { ...dto, action: 'PICK_OTHER' })).rejects.toMatchObject({
        code: 'VALIDATION_ERROR',
      });
    });

    it('replays the winner when two identical requests race', async () => {
      // First lookup misses, the insert loses the unique race, the retry finds
      // the winner's row — which must be replayed, not surfaced as an error.
      prisma.ranking_feedback.findUnique
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({
          id: 'fb-1',
          request_hash: hashOf({ snapshot_id: SNAPSHOT, task_id: TASK, action: 'ACCEPT', reason: null, picked_task_id: null }),
        });
      prisma.ranking_feedback.create.mockRejectedValueOnce(Object.assign(new Error('unique'), { code: 'P2002' }));

      const result = await service.submitFeedback(USER, dto);
      expect((result as { replayed?: boolean }).replayed).toBe(true);
    });
  });

  describe('execution events', () => {
    it('refuses to record an event for a task owned by someone else', async () => {
      prisma.tasks.findFirst.mockResolvedValue(null);
      await expect(service.addExecutionEvent(USER, TASK, { kind: 'STARTED' })).rejects.toMatchObject({ code: 'NOT_FOUND' });
      expect(prisma.tasks.findFirst.mock.calls[0][0].where).toMatchObject({ id: TASK, user_id: USER });
    });

    it('refuses to start a completed task', async () => {
      prisma.tasks.findFirst.mockResolvedValue({ id: TASK, status: 'COMPLETED', actual_duration_minutes: 30 });
      await expect(service.addExecutionEvent(USER, TASK, { kind: 'STARTED' })).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    });

    it('completes the task and fills actual_duration_minutes', async () => {
      prisma.tasks.findFirst.mockResolvedValue({ id: TASK, status: 'READY', actual_duration_minutes: null, completed_at: null });
      prisma.task_execution_events.create.mockResolvedValue({ id: 'ev-1' });
      prisma.tasks.findMany.mockResolvedValue([{ id: TASK }]);
      prisma.$queryRaw.mockResolvedValue([{ id: TASK, title: 'کار', status: 'READY' }]);
      prisma.tasks.updateMany.mockResolvedValue({ count: 1 });

      await service.addExecutionEvent(USER, TASK, { kind: 'COMPLETED', minutes: 45 });

      // The status move is the shared lifecycle transition (guarded write), and
      // the endpoint's own event is the only event recorded.
      const data = prisma.tasks.updateMany.mock.calls[0][0].data;
      expect(data.status).toBe('COMPLETED');
      expect(data.actual_duration_minutes).toBe(45);
      expect(data.completed_at).toBeInstanceOf(Date);
      expect(prisma.task_execution_events.create).toHaveBeenCalledTimes(1);
    });

    it('does not overwrite an existing actual duration', async () => {
      prisma.tasks.findFirst.mockResolvedValue({ id: TASK, status: 'READY', actual_duration_minutes: 20, completed_at: null });
      prisma.task_execution_events.create.mockResolvedValue({ id: 'ev-1' });
      prisma.tasks.findMany.mockResolvedValue([{ id: TASK }]);
      prisma.$queryRaw.mockResolvedValue([{ id: TASK, title: 'کار', status: 'READY' }]);
      prisma.tasks.updateMany.mockResolvedValue({ count: 1 });

      await service.addExecutionEvent(USER, TASK, { kind: 'COMPLETED', minutes: 45 });

      expect(prisma.tasks.updateMany.mock.calls[0][0].data.actual_duration_minutes).toBeUndefined();
      expect(prisma.tasks.updateMany.mock.calls[0][0].data.status).toBe('COMPLETED');
    });

    it('summarises the attempts without calling them failures', async () => {
      prisma.tasks.findFirst.mockResolvedValue({ id: TASK });
      prisma.task_execution_events.findMany.mockResolvedValue([
        { kind: 'STARTED' },
        { kind: 'ABANDONED' },
        { kind: 'STARTED' },
        { kind: 'COMPLETED' },
      ]);

      const result = await service.listExecutionEvents(USER, TASK);
      expect(result.summary).toEqual({ started: 2, completed: 1, abandoned: 1, blocked: 0 });
    });
  });

  describe('check-ins', () => {
    it('upserts by the user’s local date, not UTC', async () => {
      prisma.daily_checkins.upsert.mockResolvedValue({ id: 'c1' });
      // 21:00 UTC on the 7th is already the 8th in Tehran.
      await service.upsertCheckin(USER, { energy: 'LOW' }, new Date('2026-12-07T21:00:00Z'));
      const where = prisma.daily_checkins.upsert.mock.calls[0][0].where;
      expect(where.user_id_local_date.local_date.toISOString()).toBe('2026-12-08T00:00:00.000Z');
    });

    it('asks for a check-in until one exists', async () => {
      prisma.daily_checkins.findUnique.mockResolvedValue(null);
      expect((await service.todayCheckin(USER, new Date('2026-12-07T08:00:00Z'))).prompt.should_ask).toBe(true);

      prisma.daily_checkins.findUnique.mockResolvedValue({ id: 'c1', skipped: false });
      expect((await service.todayCheckin(USER, new Date('2026-12-07T08:00:00Z'))).prompt.should_ask).toBe(false);
    });

    it('records a skip without inventing an energy level', async () => {
      prisma.daily_checkins.upsert.mockResolvedValue({ id: 'c1', skipped: true });
      await service.skipCheckin(USER, new Date('2026-12-07T08:00:00Z'));
      const create = prisma.daily_checkins.upsert.mock.calls[0][0].create;
      expect(create.skipped).toBe(true);
      expect(create.energy).toBeUndefined();
    });
  });
});
