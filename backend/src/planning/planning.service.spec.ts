import { GenerateChangeSetSchema, PlanningService } from './planning.service';
import { prismaMock, resetPrismaMock, PrismaMock } from '../../test/helpers/prisma-mock';

describe('GenerateChangeSetSchema planning horizon', () => {
  it('accepts a 30-day rolling month horizon', () => {
    expect(GenerateChangeSetSchema.safeParse({
      trigger_type: 'USER_REQUEST',
      context: { days_ahead: 30 },
    }).success).toBe(true);
  });

  it('rejects horizons beyond the 31-day calendar-month ceiling', () => {
    expect(GenerateChangeSetSchema.safeParse({
      trigger_type: 'USER_REQUEST',
      context: { days_ahead: 32 },
    }).success).toBe(false);
  });
});

/** Unit tests for the Planning Engine — Testing & QA Strategy §5.3 (Planning Engine). */
describe('PlanningService', () => {
  let service: PlanningService;
  let prisma: PrismaMock;

  const USER = '11111111-1111-1111-1111-111111111111';
  const CS = '66666666-6666-6666-6666-666666666666';
  const ENTRY = '77777777-7777-7777-7777-777777777777';

  const entry = (over: Record<string, unknown> = {}) => ({
    id: ENTRY,
    calendar_id: '88888888-8888-8888-8888-888888888888',
    title: 'بلوک تمرکز',
    start_at: new Date('2026-12-09T10:00:00Z'),
    end_at: new Date('2026-12-09T11:00:00Z'),
    deleted_at: null,
    ...over,
  });

  beforeEach(() => {
    prisma = prismaMock();
    service = new PlanningService(
      prisma as never,
      { breakdown: jest.fn() } as never,
      { rank: jest.fn() } as never,
      // P3.1: the audit trail is a dependency of the apply path now.
      { record: jest.fn(async () => undefined) } as never,
      // A-010: re-entry report is delegated to its own service.
      { report: jest.fn() } as never,
    );
  });

  afterEach(() => resetPrismaMock(prisma));

  describe('generateChangeSet', () => {
    it('creates a change set with one MOVE item per movable flexible entry', async () => {
      prisma.planning_profiles.findFirst.mockResolvedValue({
        id: 'p1',
        autonomy_policies: [{ change_type: 'FLOATING_MOVE', autonomy_level: 'USER_APPROVAL' }],
      });
      prisma.calendar_entries.findMany.mockResolvedValue([entry()]);
      prisma.calendar_entries.findFirst.mockResolvedValue(null); // no conflict
      prisma.change_sets.create.mockResolvedValue({
        id: CS,
        status: 'PENDING_USER',
        trigger_type: 'DELAY',
        change_set_items: [{ id: 'i1', confidence: 0.9 }],
      });

      const result = await service.generateChangeSet(USER, { trigger_type: 'DELAY', context: { delay_minutes: 30 } });

      expect(result.change_set_id).toBe(CS);
      const data = prisma.change_sets.create.mock.calls[0][0].data;
      expect(data.user_id).toBe(USER);
      expect(data.status).toBe('PENDING_USER');
      const item = data.change_set_items.create[0];
      expect(item.change_type).toBe('MOVE');
      const delta = new Date(item.to_state.start_at).getTime() - new Date(item.from_state.start_at).getTime();
      expect(delta).toBe(30 * 60_000);
    });

    it('marks the set AUTO_APPROVED when every item is under AUTO autonomy', async () => {
      prisma.planning_profiles.findFirst.mockResolvedValue({
        id: 'p1',
        autonomy_policies: [{ change_type: 'FLOATING_MOVE', autonomy_level: 'AUTO' }],
      });
      prisma.calendar_entries.findMany.mockResolvedValue([entry()]);
      prisma.calendar_entries.findFirst.mockResolvedValue(null);
      prisma.change_sets.create.mockResolvedValue({ id: CS, status: 'AUTO_APPROVED', change_set_items: [] });

      await service.generateChangeSet(USER, { trigger_type: 'DELAY' });

      expect(prisma.change_sets.create.mock.calls[0][0].data.status).toBe('AUTO_APPROVED');
    });

    it('never proposes changes for FORBIDDEN autonomy', async () => {
      prisma.planning_profiles.findFirst.mockResolvedValue({
        id: 'p1',
        autonomy_policies: [{ change_type: 'FLOATING_MOVE', autonomy_level: 'FORBIDDEN' }],
      });
      prisma.calendar_entries.findMany.mockResolvedValue([entry()]);
      prisma.change_sets.create.mockResolvedValue({ id: CS, status: 'PROPOSED', change_set_items: [] });

      await service.generateChangeSet(USER, { trigger_type: 'DELAY' });

      const data = prisma.change_sets.create.mock.calls[0][0].data;
      expect(data.change_set_items.create).toHaveLength(0);
    });

    it('lowers confidence and raises impact when the moved block would collide', async () => {
      prisma.planning_profiles.findFirst.mockResolvedValue({
        id: 'p1',
        autonomy_policies: [{ change_type: 'FLOATING_MOVE', autonomy_level: 'USER_APPROVAL' }],
      });
      prisma.calendar_entries.findMany.mockResolvedValue([entry()]);
      prisma.calendar_entries.findFirst.mockResolvedValue(entry({ id: 'other', title: 'جلسه' }));
      prisma.change_sets.create.mockResolvedValue({ id: CS, status: 'PENDING_USER', change_set_items: [] });

      await service.generateChangeSet(USER, { trigger_type: 'DELAY' });

      const item = prisma.change_sets.create.mock.calls[0][0].data.change_set_items.create[0];
      expect(item.impact_level).toBe('MEDIUM');
      expect(item.confidence).toBeLessThan(0.9);
      expect(item.reason).toContain('جلسه');
    });
  });

  describe('approve (applyChangeSet)', () => {
    const pendingSet = () => ({
      id: CS,
      status: 'PENDING_USER',
      change_set_items: [
        {
          id: 'i1',
          target_entity_type: 'CALENDAR_ENTRY',
          target_entity_id: ENTRY,
          from_state: { start_at: '2026-12-09T10:00:00.000Z', end_at: '2026-12-09T11:00:00.000Z' },
          to_state: { start_at: '2026-12-09T10:30:00.000Z', end_at: '2026-12-09T11:30:00.000Z' },
        },
      ],
    });

    it('applies every selected item inside one transaction and records history', async () => {
      prisma.change_sets.findFirst.mockResolvedValue(pendingSet());
      // the atomic claim must succeed for the apply to proceed
      prisma.change_sets.updateMany.mockResolvedValue({ count: 1 });
      prisma.calendar_entries.findUnique.mockResolvedValue(entry());
      prisma.calendar_entries.update.mockResolvedValue(entry());
      prisma.schedule_history.create.mockResolvedValue({ id: 'h1' });
      prisma.change_sets.update.mockResolvedValue({ id: CS, status: 'APPLIED', change_set_items: [] });

      await service.approve(USER, CS);

      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
      expect(prisma.calendar_entries.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ origin: 'planning_engine', start_at: new Date('2026-12-09T10:30:00.000Z') }),
        }),
      );
      expect(prisma.schedule_history.create).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ action: 'MOVE', change_set_id: CS }) }),
      );
      expect(prisma.change_sets.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ id: CS, status: { in: ['PROPOSED', 'PENDING_USER', 'AUTO_APPROVED'] } }),
          data: expect.objectContaining({ status: 'APPLIED' }),
        }),
      );
    });

    it('loses the race when another request already claimed the set (409)', async () => {
      prisma.change_sets.findFirst.mockResolvedValue(pendingSet());
      prisma.change_sets.updateMany.mockResolvedValue({ count: 0 });

      await expect(service.approve(USER, CS)).rejects.toMatchObject({ code: 'CONFLICT_STATUS', status: 409 });
      expect(prisma.calendar_entries.update).not.toHaveBeenCalled();
    });

    it('refuses an already applied change set (409)', async () => {
      prisma.change_sets.findFirst.mockResolvedValue({ id: CS, status: 'APPLIED', change_set_items: [] });
      await expect(service.approve(USER, CS)).rejects.toMatchObject({ code: 'CONFLICT_STATUS', status: 409 });
    });

    it('refuses to approve with no selected changes', async () => {
      prisma.change_sets.findFirst.mockResolvedValue({ id: CS, status: 'PENDING_USER', change_set_items: [] });
      await expect(service.approve(USER, CS)).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    });

    it('404s for a change set of another user', async () => {
      prisma.change_sets.findFirst.mockResolvedValue(null);
      await expect(service.approve(USER, CS)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    });
  });

  describe('reject', () => {
    it('claims a pending change set exactly once', async () => {
      prisma.change_sets.findFirst.mockResolvedValue({ id: CS, status: 'PENDING_USER' });
      prisma.change_sets.updateMany.mockResolvedValue({ count: 1 });

      await expect(service.reject(USER, CS)).resolves.toEqual({ id: CS, status: 'REJECTED' });
      expect(prisma.change_sets.updateMany).toHaveBeenCalledWith({
        where: { id: CS, user_id: USER, status: { in: ['PROPOSED', 'PENDING_USER', 'AUTO_APPROVED'] } },
        data: expect.objectContaining({ status: 'REJECTED' }),
      });
    });

    it('never rewrites a set that was already applied (409)', async () => {
      prisma.change_sets.findFirst.mockResolvedValue({ id: CS, status: 'APPLIED' });
      prisma.change_sets.updateMany.mockResolvedValue({ count: 0 });

      await expect(service.reject(USER, CS)).rejects.toMatchObject({ code: 'CONFLICT_STATUS', status: 409 });
      expect(prisma.change_sets.update).not.toHaveBeenCalled();
    });

    it('404s for a change set of another user', async () => {
      prisma.change_sets.findFirst.mockResolvedValue(null);
      await expect(service.reject(USER, CS)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    });
  });

  describe('undo', () => {
    it('restores the previous state and flags the impact analysis as undone', async () => {
      prisma.change_sets.findFirst.mockResolvedValue({
        id: CS,
        status: 'APPLIED',
        impact_analysis: { delay_minutes: 30 },
        change_set_items: [
          {
            target_entity_type: 'CALENDAR_ENTRY',
            target_entity_id: ENTRY,
            from_state: { start_at: '2026-12-09T10:00:00.000Z', end_at: '2026-12-09T11:00:00.000Z' },
            to_state: { start_at: '2026-12-09T10:30:00.000Z', end_at: '2026-12-09T11:30:00.000Z' },
          },
        ],
      });
      prisma.calendar_entries.findUnique.mockResolvedValue(entry({ start_at: new Date('2026-12-09T10:30:00.000Z'), end_at: new Date('2026-12-09T11:30:00.000Z') }));
      prisma.calendar_entries.update.mockResolvedValue(entry());
      prisma.schedule_history.create.mockResolvedValue({ id: 'h2' });
      prisma.change_sets.update.mockResolvedValue({ id: CS, status: 'APPLIED', change_set_items: [] });
      prisma.$executeRaw.mockResolvedValue(1); // atomic claim on the undone flag

      await service.undo(USER, CS);

      expect(prisma.calendar_entries.update.mock.calls[0][0].data.start_at).toEqual(new Date('2026-12-09T10:00:00.000Z'));
      expect(prisma.change_sets.update.mock.calls[0][0].data.impact_analysis.undone).toBe(true);
    });

    it('refuses to undo when the user changed the entry after it was applied (409)', async () => {
      prisma.change_sets.findFirst.mockResolvedValue({
        id: CS,
        status: 'APPLIED',
        impact_analysis: {},
        change_set_items: [
          {
            target_entity_type: 'CALENDAR_ENTRY',
            target_entity_id: ENTRY,
            from_state: { start_at: '2026-12-09T10:00:00.000Z', end_at: '2026-12-09T11:00:00.000Z' },
            to_state: { start_at: '2026-12-09T10:30:00.000Z', end_at: '2026-12-09T11:30:00.000Z' },
          },
        ],
      });
      // the entry now sits somewhere else — the user moved it manually
      prisma.calendar_entries.findUnique.mockResolvedValue(entry({ start_at: new Date('2026-12-09T15:00:00.000Z') }));
      prisma.$executeRaw.mockResolvedValue(1);

      await expect(service.undo(USER, CS)).rejects.toMatchObject({ code: 'CONFLICT_TIME', status: 409 });
      expect(prisma.calendar_entries.update).not.toHaveBeenCalled();
    });

    it('refuses to undo a change set that was never applied (409)', async () => {
      prisma.change_sets.findFirst.mockResolvedValue({ id: CS, status: 'PENDING_USER', change_set_items: [] });
      await expect(service.undo(USER, CS)).rejects.toMatchObject({ code: 'CONFLICT_STATUS', status: 409 });
    });
  });

  describe('applyAuto', () => {
    it('rejects a change set that is not AUTO_APPROVED', async () => {
      prisma.change_sets.findFirst.mockResolvedValue({ id: CS, status: 'PENDING_USER' });
      await expect(service.applyAuto(USER, CS)).rejects.toMatchObject({ code: 'CHANGE_SET_PENDING', status: 422 });
    });
  });

  describe('context (capacity the cards read)', () => {
    const withFakeNow = (iso: string) => {
      jest.useFakeTimers();
      jest.setSystemTime(new Date(iso));
    };

    const baseMocks = () => {
      prisma.users.findUnique.mockResolvedValue({ id: USER, timezone: 'UTC' });
      prisma.tasks.count.mockResolvedValue(0);
      prisma.tasks.findMany.mockResolvedValue([]);
      prisma.calendar_entries.findMany.mockResolvedValue([]);
      prisma.tasks.groupBy.mockResolvedValue([]);
    };

    afterEach(() => jest.useRealTimers());

    it('reports the remaining working time, not 16h minus everything', async () => {
      withFakeNow('2026-12-22T10:00:00Z'); // Tuesday 10:00 UTC, inside the 09:00–11:00 window
      baseMocks();
      prisma.planning_rules.findFirst.mockResolvedValue({
        rule_value: { days: { tue: [{ start: '09:00', end: '11:00' }] } },
      });

      const result = await service.context(USER, {});

      expect(result.capacity_context).toMatchObject({
        free_minutes_today: 60,
        capacity_source: 'WORKING_HOURS',
      });
      expect(result.time_context.time_of_day).toBe('morning');
    });

    it('falls back to the labelled 8h assumption when there is no working-hours rule', async () => {
      withFakeNow('2026-12-22T10:00:00Z');
      baseMocks();
      prisma.planning_rules.findFirst.mockResolvedValue(null);

      const result = await service.context(USER, {});

      expect(result.capacity_context).toMatchObject({
        free_minutes_today: 480,
        capacity_source: 'DEFAULT_ASSUMPTION',
      });
    });

    it('bounds the day in the user’s timezone and reads the day part from the local clock', async () => {
      // 21:00Z on the 22nd is 00:30 on the 23rd in Tehran.
      withFakeNow('2026-12-22T21:00:00Z');
      baseMocks();
      prisma.users.findUnique.mockResolvedValue({ id: USER, timezone: 'Asia/Tehran' });
      prisma.planning_rules.findFirst.mockResolvedValue(null);

      const result = await service.context(USER, {});

      const where = prisma.calendar_entries.findMany.mock.calls[0][0].where;
      expect(where.start_at.lt.toISOString()).toBe('2026-12-23T20:30:00.000Z');
      expect(where.end_at.gt.toISOString()).toBe('2026-12-22T20:30:00.000Z');
      expect(result.time_context.time_of_day).toBe('morning');
    });
  });
});
