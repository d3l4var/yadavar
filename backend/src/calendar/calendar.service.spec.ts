import { CalendarService } from './calendar.service';
import { prismaMock, resetPrismaMock, PrismaMock } from '../../test/helpers/prisma-mock';

/** Unit tests for CalendarService — Testing & QA Strategy §5.3 (Calendar Service). */
describe('CalendarService', () => {
  let service: CalendarService;
  let prisma: PrismaMock;
  let labels: { labelsFor: jest.Mock; replaceMany: jest.Mock; assignMany: jest.Mock };

  const USER = '11111111-1111-1111-1111-111111111111';
  const CAL = '99999999-9999-9999-9999-999999999999';
  const ENTRY = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';

  const row = (over: Record<string, unknown> = {}) => ({
    id: ENTRY,
    calendar_id: CAL,
    entry_type: 'FLEXIBLE_ACTIVITY',
    title: 'بلوک',
    start_at: new Date('2026-12-09T10:00:00Z'),
    end_at: new Date('2026-12-09T11:00:00Z'),
    deleted_at: null,
    ...over,
  });

  beforeEach(() => {
    prisma = prismaMock();
    labels = { labelsFor: jest.fn().mockResolvedValue(new Map()), replaceMany: jest.fn(), assignMany: jest.fn() };
    // Block membership queries (attached task/note counts) run on every read.
    prisma.tasks.findMany.mockResolvedValue([]);
    prisma.entity_relations.findMany.mockResolvedValue([]);
    service = new CalendarService(prisma as never, labels as never);
  });

  afterEach(() => resetPrismaMock(prisma));

  describe('createCalendar timezone validation', () => {
    it('rejects an invalid IANA timezone before writing a calendar', async () => {
      await expect(service.createCalendar(USER, { name: 'Invalid zone', timezone: 'Mars/Olympus' }))
        .rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
      expect(prisma.calendars.create).not.toHaveBeenCalled();
    });

    it('uses a valid explicit timezone when creating a calendar', async () => {
      prisma.users.findUnique.mockResolvedValue({ timezone: 'Asia/Tehran' } as never);
      prisma.calendars.create.mockResolvedValue({ id: CAL, timezone: 'Europe/Berlin' } as never);

      await service.createCalendar(USER, { name: 'Work', timezone: 'Europe/Berlin' });

      expect(prisma.calendars.create).toHaveBeenCalledWith({
        data: { user_id: USER, name: 'Work', timezone: 'Europe/Berlin', default_view: 'week' },
      });
    });
  });

  describe('createEntry', () => {
    it('creates every entry_type the schema allows', async () => {
      prisma.calendars.findFirst.mockResolvedValue({ id: CAL, user_id: USER });
      prisma.calendar_entries.create.mockImplementation(async ({ data }: any) => ({ id: ENTRY, ...data }));
      prisma.calendar_entries.findFirst.mockResolvedValue(row());

      for (const type of ['FIXED_COMMITMENT', 'FLEXIBLE_ACTIVITY', 'PROTECTED_TIME', 'SHARED_COMMITMENT'] as const) {
        await service.createEntry(USER, {
          calendar_id: CAL,
          entry_type: type,
          title: `t-${type}`,
          start_at: new Date('2026-12-09T10:00:00Z'),
          end_at: new Date('2026-12-09T11:00:00Z'),
        });
        expect(prisma.calendar_entries.create.mock.calls.at(-1)![0].data.entry_type).toBe(type);
      }
    });

    it('rejects an entry that ends before it starts', async () => {
      prisma.calendars.findFirst.mockResolvedValue({ id: CAL, user_id: USER });

      await expect(
        service.createEntry(USER, {
          calendar_id: CAL,
          entry_type: 'FLEXIBLE_ACTIVITY',
          title: 'بد',
          start_at: new Date('2026-12-09T11:00:00Z'),
          end_at: new Date('2026-12-09T10:00:00Z'),
        }),
      ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
      expect(prisma.calendar_entries.create).not.toHaveBeenCalled();
    });

    it('refuses to write into a calendar owned by another user', async () => {
      prisma.calendars.findFirst.mockResolvedValue(null);

      await expect(
        service.createEntry(USER, {
          calendar_id: CAL,
          entry_type: 'FLEXIBLE_ACTIVITY',
          title: 'x',
          start_at: new Date('2026-12-09T10:00:00Z'),
          end_at: new Date('2026-12-09T11:00:00Z'),
        }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    });
  });

  describe('updateEntry — fixed commitments are protected', () => {
    it('refuses to move a FIXED_COMMITMENT without explicit confirmation', async () => {
      prisma.calendar_entries.findFirst.mockResolvedValue(row({ entry_type: 'FIXED_COMMITMENT' }));

      await expect(
        service.updateEntry(USER, ENTRY, { start_at: new Date('2026-12-09T12:00:00Z') }),
      ).rejects.toMatchObject({ code: 'AUTONOMY_VIOLATION', status: 422 });
      expect(prisma.calendar_entries.update).not.toHaveBeenCalled();
    });

    it('allows the same move when the user confirms it', async () => {
      prisma.calendar_entries.findFirst.mockResolvedValue(row({ entry_type: 'FIXED_COMMITMENT' }));
      prisma.calendar_entries.update.mockResolvedValue(row({ entry_type: 'FIXED_COMMITMENT' }));
      prisma.schedule_history.create.mockResolvedValue({ id: 'h1' });

      await service.updateEntry(USER, ENTRY, {
        start_at: new Date('2026-12-09T12:00:00Z'),
        end_at: new Date('2026-12-09T13:00:00Z'),
        requires_confirmation: true,
      });

      expect(prisma.calendar_entries.update).toHaveBeenCalledTimes(1);
      expect(prisma.schedule_history.create.mock.calls[0][0].data.action).toBe('MOVE');
    });

    it('moves a FLEXIBLE_ACTIVITY freely and records history', async () => {
      prisma.calendar_entries.findFirst.mockResolvedValue(row());
      prisma.calendar_entries.update.mockResolvedValue(row({ start_at: new Date('2026-12-09T12:00:00Z') }));
      prisma.schedule_history.create.mockResolvedValue({ id: 'h2' });

      await service.updateEntry(USER, ENTRY, {
        start_at: new Date('2026-12-09T12:00:00Z'),
        end_at: new Date('2026-12-09T13:00:00Z'),
      });

      expect(prisma.calendar_entries.update).toHaveBeenCalledTimes(1);
      expect(prisma.schedule_history.create).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ origin: 'user', action: 'MOVE' }) }),
      );
    });

    it('rejects a resulting range where end precedes start', async () => {
      prisma.calendar_entries.findFirst.mockResolvedValue(row());

      await expect(
        service.updateEntry(USER, ENTRY, { end_at: new Date('2026-12-09T09:00:00Z') }),
      ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    });
  });

  describe('undoLastChange (C-010)', () => {
    const previous = {
      title: 'بلوک',
      entry_type: 'FLEXIBLE_ACTIVITY',
      start_at: '2026-12-09T10:00:00.000Z',
      end_at: '2026-12-09T11:00:00.000Z',
      location: null,
    };

    it('restores the previous state and records the undo itself', async () => {
      prisma.calendar_entries.findFirst.mockResolvedValue(
        row({ start_at: new Date('2026-12-09T12:00:00Z'), end_at: new Date('2026-12-09T13:00:00Z') }),
      );
      prisma.schedule_history.findFirst.mockResolvedValue({ action: 'MOVE', previous_state: previous });
      prisma.calendar_entries.update.mockResolvedValue(row());
      prisma.schedule_history.create.mockResolvedValue({ id: 'h3' });

      await service.undoLastChange(USER, ENTRY);

      expect(prisma.calendar_entries.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            start_at: new Date('2026-12-09T10:00:00.000Z'),
            end_at: new Date('2026-12-09T11:00:00.000Z'),
          }),
        }),
      );
      expect(prisma.events.updateMany).toHaveBeenCalled();
      expect(prisma.schedule_history.create.mock.calls[0][0].data.action).toBe('UNDO');
    });

    it('refuses when the last change is the creation — nothing to undo', async () => {
      prisma.calendar_entries.findFirst.mockResolvedValue(row());
      prisma.schedule_history.findFirst.mockResolvedValue({ action: 'CREATE', previous_state: null });

      await expect(service.undoLastChange(USER, ENTRY)).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
      expect(prisma.calendar_entries.update).not.toHaveBeenCalled();
    });

    it('does not toggle: a second undo without a new change is refused', async () => {
      prisma.calendar_entries.findFirst.mockResolvedValue(row());
      prisma.schedule_history.findFirst.mockResolvedValue({ action: 'UNDO', previous_state: previous });

      await expect(service.undoLastChange(USER, ENTRY)).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
      expect(prisma.calendar_entries.update).not.toHaveBeenCalled();
    });

    it('refuses an entry that is not the caller’s', async () => {
      prisma.calendar_entries.findFirst.mockResolvedValue(null);

      await expect(service.undoLastChange(USER, ENTRY)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    });
  });

  describe('listEntries', () => {
    it('scopes results to the caller and excludes soft-deleted rows', async () => {
      prisma.calendar_entries.findMany.mockResolvedValue([]);

      await service.listEntries(USER, {});

      const where = prisma.calendar_entries.findMany.mock.calls[0][0].where;
      expect(where.calendars).toEqual({ user_id: USER });
      expect(where.deleted_at).toBeNull();
    });
  });
  describe('goals', () => {
    const goalRow = (over: Record<string, unknown> = {}) => ({
      id: ENTRY,
      title: 'هفتهٔ امتحان',
      description: null,
      entry_type: 'FIXED_COMMITMENT',
      start_at: new Date('2026-12-01T00:00:00Z'),
      end_at: new Date('2026-12-06T23:59:59Z'),
      ...over,
    });

    it('returns the period all-day entries with their label chips', async () => {
      prisma.calendar_entries.findMany.mockResolvedValue([goalRow()]);
      labels.labelsFor.mockResolvedValue(new Map([[ENTRY, [{ id: 'l1', name: 'تحصیل', color: '#C0392B' }]]]));

      const result = await service.goals(USER, { view: 'month', anchor: '2026-12-15' });

      expect(result.view).toBe('month');
      expect(result.label).toBe('2026-12');
      expect(result.goals).toHaveLength(1);
      expect(result.goals[0].title).toBe('هفتهٔ امتحان');
      expect(result.goals[0].labels).toHaveLength(1);
      // No tasks attached: progress is honestly null, not a fake zero.
      expect(result.goals[0].tasks).toBeNull();
      const where = prisma.calendar_entries.findMany.mock.calls[0][0].where;
      expect(where.all_day).toBe(true);
      expect(where.calendars).toEqual({ user_id: USER });
    });

    it('counts completed tasks scheduled into the goal block', async () => {
      prisma.calendar_entries.findMany.mockResolvedValue([goalRow()]);
      prisma.tasks.findMany.mockResolvedValue([
        { scheduled_slot_id: ENTRY, status: 'COMPLETED' },
        { scheduled_slot_id: ENTRY, status: 'READY' },
      ]);

      const result = await service.goals(USER, { view: 'month', anchor: '2026-12-15' });

      expect(result.goals[0].tasks).toEqual({ total: 2, completed: 1 });
    });

    it('rejects an unknown view', async () => {
      await expect(service.goals(USER, { view: 'decade' })).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    });

    it('resolves the Persian year the same way summary does', async () => {
      prisma.calendar_entries.findMany.mockResolvedValue([]);
      labels.labelsFor.mockResolvedValue(new Map());

      const result = await service.goals(USER, { view: 'year', anchor: '2026-03-21', calendar: 'persian' });

      expect(result.label).toBe('1405');
      expect(result.goals).toEqual([]);
    });
  });

  describe('summary ranges', () => {
    it('marks an all-day range so the view can print «تمام روز» instead of a UTC-midnight time', async () => {
      prisma.calendar_entries.findMany.mockResolvedValue([
        {
          id: ENTRY,
          entry_type: 'FLEXIBLE_ACTIVITY',
          title: 'هدف همه‌روزه',
          all_day: true,
          start_at: new Date('2026-12-15T00:00:00Z'),
          end_at: new Date('2026-12-16T00:00:00Z'),
        },
        {
          id: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
          entry_type: 'FIXED_COMMITMENT',
          title: 'جلسه',
          all_day: false,
          start_at: new Date('2026-12-15T09:00:00Z'),
          end_at: new Date('2026-12-15T10:00:00Z'),
        },
      ]);

      const result = await service.summary(USER, { view: 'month', anchor: '2026-12-15' });
      const bucket = result.buckets.find((row) => row.key === '2026-12-15');

      expect(result.buckets.length).toBeGreaterThanOrEqual(28);
      expect(bucket?.ranges).toHaveLength(2);
      expect(bucket?.ranges[0]).toMatchObject({ title: 'هدف همه‌روزه', all_day: true });
      expect(bucket?.ranges[1]).toMatchObject({ title: 'جلسه', all_day: false });
      // Goals remain visible commitments but do not consume clock-time capacity.
      expect(bucket?.busy_minutes).toBe(60);
      expect(result.totals.busy_minutes).toBe(60);
      expect(result.totals.entry_count).toBe(2);
    });
  });
  describe('timezone-aware aggregate buckets', () => {
    it('splits a multi-day timed entry over 23-hour DST day boundaries without losing minutes', async () => {
      prisma.calendars.findFirst.mockResolvedValue({ id: CAL, timezone: 'Europe/Berlin' });
      prisma.calendar_entries.findMany.mockResolvedValue([
        row({
          start_at: new Date('2026-03-28T22:00:00.000Z'),
          end_at: new Date('2026-03-30T22:00:00.000Z'),
          all_day: false,
        }),
      ]);

      const result = await service.summary(USER, { view: 'month', anchor: '2026-03-29', calendar_id: CAL });
      const byDay = new Map(result.buckets.map((bucket) => [bucket.key, bucket.busy_minutes]));

      expect(result.timezone).toBe('Europe/Berlin');
      expect(byDay.get('2026-03-28')).toBe(60);
      expect(byDay.get('2026-03-29')).toBe(1380);
      expect(byDay.get('2026-03-30')).toBe(1440);
      expect(result.totals.busy_minutes).toBe(2880);
      expect(prisma.calendar_entries.findMany.mock.calls[0][0].where.calendars).toEqual({ user_id: USER, id: CAL });
    });

    it('uses the same calendar timezone and exact half-open period for summary and goals', async () => {
      prisma.calendars.findFirst.mockResolvedValue({ id: CAL, timezone: 'Europe/Berlin' });
      prisma.calendar_entries.findMany.mockResolvedValue([]);

      const query = { view: 'month', anchor: '2026-03-29', calendar_id: CAL };
      const summary = await service.summary(USER, query);
      const goals = await service.goals(USER, query);

      expect(goals.range).toEqual(summary.range);
      expect(goals.timezone).toBe(summary.timezone);
      expect(goals.calendar_id).toBe(CAL);
      expect(summary.range).toEqual({
        start: '2026-02-28T23:00:00.000Z',
        end: '2026-03-31T22:00:00.000Z',
      });
    });

    it('falls back from an invalid calendar timezone to the user timezone', async () => {
      prisma.calendars.findFirst.mockResolvedValue({ id: CAL, timezone: 'Mars/Olympus' });
      prisma.users.findUnique.mockResolvedValue({ timezone: 'America/Los_Angeles' } as never);
      prisma.calendar_entries.findMany.mockResolvedValue([]);

      const result = await service.summary(USER, { view: 'month', anchor: '2026-01-15', calendar_id: CAL });

      expect(result.timezone).toBe('America/Los_Angeles');
      expect(result.timezone_source).toBe('user');
    });
  });

});
