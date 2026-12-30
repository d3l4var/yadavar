import { ReentryService, REENTRY_AFTER_DAYS } from './reentry.service';
import { prismaMock, resetPrismaMock, PrismaMock } from '../../test/helpers/prisma-mock';

/** Unit tests for ReentryService (A-010 — Re-entry Flow). */
describe('ReentryService', () => {
  let service: ReentryService;
  let prisma: PrismaMock;

  const USER = '11111111-1111-1111-1111-111111111111';
  const NOW = new Date('2026-12-30T12:00:00.000Z');
  const daysAgo = (days: number) => new Date(NOW.getTime() - days * 86_400_000);

  const openTask = (id: string, minutes: number | null) => ({
    id,
    title: `کار ${id}`,
    estimated_duration_minutes: minutes,
    status: 'READY',
  });

  beforeEach(() => {
    prisma = prismaMock();
    prisma.note_folders.findFirst.mockResolvedValue({ id: 'daily-folder' });
    prisma.task_execution_events.findFirst.mockResolvedValue(null);
    prisma.tasks.findFirst.mockResolvedValue(null);
    prisma.notes.findFirst.mockResolvedValue(null);
    prisma.tasks.findMany.mockResolvedValue([]);
    service = new ReentryService(prisma as never);
  });

  afterEach(() => resetPrismaMock(prisma));

  it('offers a re-entry after the quiet window when something is still open', async () => {
    prisma.tasks.findFirst.mockResolvedValue({ created_at: daysAgo(5) });
    prisma.tasks.findMany.mockResolvedValue([openTask('a', 5), openTask('b', 15), openTask('c', 30)]);

    const report = await service.report(USER, NOW);

    expect(report.needs_reentry).toBe(true);
    expect(report.days_away).toBe(5);
    expect(report.last_activity_at).toBe(daysAgo(5).toISOString());
    expect(report.suggestions.map((row) => row.id)).toEqual(['a', 'b', 'c']);
  });

  it('counts the latest execution event as activity even when tasks are old', async () => {
    prisma.tasks.findFirst.mockResolvedValue({ created_at: daysAgo(10) });
    prisma.task_execution_events.findFirst.mockResolvedValue({ occurred_at: daysAgo(1) });
    prisma.tasks.findMany.mockResolvedValue([openTask('a', 5)]);

    const report = await service.report(USER, NOW);

    expect(report.needs_reentry).toBe(false);
    expect(report.days_away).toBe(1);
    expect(report.suggestions).toEqual([]);
  });

  it('stays quiet just inside the window', async () => {
    prisma.tasks.findFirst.mockResolvedValue({ created_at: daysAgo(REENTRY_AFTER_DAYS - 1) });
    prisma.tasks.findMany.mockResolvedValue([openTask('a', 5)]);

    const report = await service.report(USER, NOW);

    expect(report.needs_reentry).toBe(false);
    expect(report.suggestions).toEqual([]);
  });

  it('does not nudge an account with nothing open', async () => {
    prisma.tasks.findFirst.mockResolvedValue({ created_at: daysAgo(9) });
    prisma.tasks.findMany.mockResolvedValue([]);

    const report = await service.report(USER, NOW);

    expect(report.needs_reentry).toBe(false);
    expect(report.days_away).toBe(9);
    expect(report.suggestions).toEqual([]);
  });

  it('treats a brand-new account as having nothing to re-enter', async () => {
    const report = await service.report(USER, NOW);

    expect(report).toEqual({ needs_reentry: false, days_away: null, last_activity_at: null, suggestions: [] });
  });

  it('does not count the auto-created daily note as activity', async () => {
    prisma.tasks.findFirst.mockResolvedValue({ created_at: daysAgo(6) });
    prisma.notes.findFirst.mockResolvedValue(null);
    prisma.tasks.findMany.mockResolvedValue([openTask('a', 5)]);

    const report = await service.report(USER, NOW);

    const noteQuery = prisma.notes.findFirst.mock.calls[0][0];
    expect(noteQuery.where.OR).toEqual([{ folder_id: null }, { folder_id: { not: 'daily-folder' } }]);
    expect(report.needs_reentry).toBe(true);
    expect(report.days_away).toBe(6);
  });

  it('asks for the smallest open tasks first, excluding finished ones', async () => {
    prisma.tasks.findFirst.mockResolvedValue({ created_at: daysAgo(4) });
    prisma.tasks.findMany.mockResolvedValue([openTask('a', 5)]);

    await service.report(USER, NOW);

    const args = prisma.tasks.findMany.mock.calls[0][0];
    expect(args.where.status).toEqual({ notIn: ['COMPLETED', 'ARCHIVED', 'CANCELED'] });
    expect(args.orderBy[0]).toEqual({ estimated_duration_minutes: { sort: 'asc', nulls: 'last' } });
    expect(args.take).toBe(3);
  });
});
