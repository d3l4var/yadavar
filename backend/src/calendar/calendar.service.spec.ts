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

  describe('listEntries', () => {
    it('scopes results to the caller and excludes soft-deleted rows', async () => {
      prisma.calendar_entries.findMany.mockResolvedValue([]);

      await service.listEntries(USER, {});

      const where = prisma.calendar_entries.findMany.mock.calls[0][0].where;
      expect(where.calendars).toEqual({ user_id: USER });
      expect(where.deleted_at).toBeNull();
    });
  });
});
