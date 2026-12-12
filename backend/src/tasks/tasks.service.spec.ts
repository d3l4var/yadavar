import { TasksService } from './tasks.service';
import { prismaMock, resetPrismaMock, PrismaMock } from '../../test/helpers/prisma-mock';

/**
 * Unit tests for TasksService — Testing & QA Strategy §5.3 (Tasks Service).
 * No database: Prisma and the collaborating services are doubles.
 */
describe('TasksService', () => {
  let service: TasksService;
  let prisma: PrismaMock;
  let labels: { labelsFor: jest.Mock; assignMany: jest.Mock; replaceMany: jest.Mock };
  let calendar: { createEntry: jest.Mock; getEntry: jest.Mock; resolveBlockFor: jest.Mock };
  let ranking: { nextActions: jest.Mock };

  const USER = '11111111-1111-1111-1111-111111111111';
  const TASK = '22222222-2222-2222-2222-222222222222';

  beforeEach(() => {
    prisma = prismaMock();
    labels = {
      labelsFor: jest.fn().mockResolvedValue(new Map()),
      assignMany: jest.fn().mockResolvedValue(undefined),
      replaceMany: jest.fn().mockResolvedValue(undefined),
    };
    calendar = { createEntry: jest.fn(), getEntry: jest.fn(), resolveBlockFor: jest.fn().mockResolvedValue(null) };
    ranking = { nextActions: jest.fn().mockResolvedValue({ next_actions: [], blocked: [] }) };
    service = new TasksService(prisma as never, labels as never, calendar as never, ranking as never, { emit: jest.fn() } as never);
  });

  afterEach(() => resetPrismaMock(prisma));

  describe('create — Quick Capture (F01)', () => {
    it('creates an INBOX task from a title alone and requires no other field', async () => {
      // Arrange
      prisma.tasks.create.mockImplementation(async ({ data }: any) => ({ id: TASK, ...data }));
      prisma.tasks.findFirst.mockResolvedValue({ id: TASK, title: 'تماس با تأمین‌کننده', status: 'INBOX', description: null });
      prisma.tasks.findMany.mockResolvedValue([]);

      // Act
      const task = await service.create(USER, { title: 'تماس با تأمین‌کننده' });

      // Assert
      expect(task.status).toBe('INBOX');
      expect(task.title).toBe('تماس با تأمین‌کننده');
      expect(task.description).toBeNull();
      expect(prisma.tasks.create).toHaveBeenCalledTimes(1);
      const data = prisma.tasks.create.mock.calls[0][0].data;
      expect(data).toMatchObject({ user_id: USER, title: 'تماس با تأمین‌کننده', status: 'INBOX' });
    });

    it('rejects a subtask whose parent does not belong to the user', async () => {
      prisma.tasks.findFirst.mockResolvedValue(null);

      await expect(service.create(USER, { title: 'زیرکار', parent_task_id: TASK })).rejects.toMatchObject({
        code: 'NOT_FOUND',
        status: 404,
      });
      expect(prisma.tasks.create).not.toHaveBeenCalled();
    });

    it('assigns labels through LabelsService when label_ids are given', async () => {
      prisma.tasks.create.mockImplementation(async ({ data }: any) => ({ id: TASK, ...data }));
      prisma.tasks.findFirst.mockResolvedValue({ id: TASK, title: 'با لیبل', status: 'INBOX' });
      prisma.tasks.findMany.mockResolvedValue([]);
      const labelId = '33333333-3333-3333-3333-333333333333';

      await service.create(USER, { title: 'با لیبل', label_ids: [labelId] });

      expect(labels.assignMany).toHaveBeenCalledWith(USER, [labelId], 'TASK', TASK);
    });
  });

  describe('complete (F04 — Time Awareness)', () => {
    it('moves the task to COMPLETED and records the reported duration', async () => {
      prisma.tasks.findFirst
        .mockResolvedValueOnce({ id: TASK, title: 'کار', status: 'IN_PROGRESS', updated_at: new Date() })
        .mockResolvedValue({ id: TASK, title: 'کار', status: 'COMPLETED' });
      prisma.tasks.update.mockImplementation(async ({ data }: any) => ({ id: TASK, title: 'کار', ...data }));
      prisma.tasks.findMany.mockResolvedValue([]);

      const result = await service.complete(USER, TASK, 25);

      expect(result.status).toBe('COMPLETED');
      expect(prisma.tasks.update.mock.calls[0][0].data.actual_duration_minutes).toBe(25);
    });

    it('infers a duration of at least one minute when the user reports none', async () => {
      const startedAt = new Date(Date.now() - 7 * 60_000);
      prisma.tasks.findFirst
        .mockResolvedValueOnce({
          id: TASK,
          title: 'کار',
          status: 'IN_PROGRESS',
          updated_at: startedAt,
          actual_duration_minutes: null,
        })
        .mockResolvedValue({ id: TASK, title: 'کار', status: 'COMPLETED' });
      prisma.tasks.update.mockImplementation(async ({ data }: any) => ({ id: TASK, ...data }));
      prisma.tasks.findMany.mockResolvedValue([]);

      await service.complete(USER, TASK);

      expect(prisma.tasks.update.mock.calls[0][0].data.actual_duration_minutes).toBeGreaterThanOrEqual(7);
    });

    it('404s for a task owned by another user', async () => {
      prisma.tasks.findFirst.mockResolvedValue(null);
      await expect(service.complete(USER, TASK)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    });
  });

  describe('breakdown (F03 — Smart Breakdown)', () => {
    it('creates one subtask per manual step inside a transaction', async () => {
      prisma.tasks.findFirst.mockResolvedValue({ id: TASK, title: 'گزارش', context: 'work', energy_level: 'HIGH' });
      prisma.tasks.create.mockImplementation(async ({ data }: any) => ({ id: `sub-${data.title}`, ...data }));

      const result = await service.breakdown(USER, TASK, {
        mode: 'manual',
        subtasks: [{ title: 'جمع‌آوری داده' }, { title: 'نوشتن پیش‌نویس', estimated_duration_minutes: 15 }],
      });

      expect(result.mode).toBe('manual');
      expect(result.subtasks).toHaveLength(2);
      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
      expect(prisma.tasks.create.mock.calls[0][0].data).toMatchObject({ parent_task_id: TASK, status: 'INBOX' });
    });

    it('rejects manual mode with an empty step list', async () => {
      prisma.tasks.findFirst.mockResolvedValue({ id: TASK, title: 'گزارش' });
      await expect(service.breakdown(USER, TASK, { mode: 'manual', subtasks: [] })).rejects.toMatchObject({
        code: 'VALIDATION_ERROR',
      });
    });

    it('proposes steps without persisting anything in ai_suggested mode', async () => {
      prisma.tasks.findFirst.mockResolvedValue({ id: TASK, title: 'گزارش هفتگی', estimated_duration_minutes: 60 });

      const result = await service.breakdown(USER, TASK, { mode: 'ai_suggested' });

      expect(result.requires_confirmation).toBe(true);
      expect(result.proposed_subtasks?.length ?? 0).toBeGreaterThan(0);
      expect(prisma.tasks.create).not.toHaveBeenCalled();
    });
  });

  describe('quickWins (F13 — 2-Minute Rule)', () => {
    it('asks the database only for tasks of two minutes or less', async () => {
      prisma.tasks.findMany.mockResolvedValue([]);

      await service.quickWins(USER);

      const where = prisma.tasks.findMany.mock.calls[0][0].where;
      expect(where.estimated_duration_minutes).toEqual({ lte: 2 });
      expect(where.user_id).toBe(USER);
      expect(where.deleted_at).toBeNull();
    });
  });

  describe('nextActions (F09 — Context Awareness)', () => {
    // The filtering and ranking moved into RankingService (P2.1); the task
    // service only forwards the request. Behaviour is covered by
    // ranking.service.spec.ts and the HTTP probes.
    it('delegates to the adaptive ranking engine with the same filters', async () => {
      await service.nextActions(USER, { context: 'home', energy_level: 'LOW', limit: '5' });
      expect(ranking.nextActions).toHaveBeenCalledWith(USER, { context: 'home', energy_level: 'LOW', limit: '5' });
    });

    it('returns whatever the engine returns, unchanged', async () => {
      ranking.nextActions.mockResolvedValue({ next_actions: [{ id: TASK }], blocked: [] });
      const result = await service.nextActions(USER, {});
      expect(result.next_actions).toEqual([{ id: TASK }]);
    });
  });

  describe('block membership (auto-attach by time)', () => {
    it('files a new task under the block covering its due date', async () => {
      const due = new Date('2026-12-09T10:30:00Z');
      calendar.resolveBlockFor.mockResolvedValue({ id: 'block-1' });
      prisma.tasks.create.mockImplementation(async ({ data }: any) => ({ id: TASK, ...data }));
      prisma.tasks.findFirst.mockResolvedValue({ id: TASK, title: 'کار', status: 'INBOX' });
      prisma.tasks.findMany.mockResolvedValue([]);

      await service.create(USER, { title: 'کار', due_date: due });

      expect(calendar.resolveBlockFor).toHaveBeenCalledWith(USER, due);
      expect(prisma.tasks.create.mock.calls[0][0].data.scheduled_slot_id).toBe('block-1');
    });

    it('honours an explicit block_id over the time-based guess', async () => {
      calendar.resolveBlockFor.mockResolvedValue({ id: 'auto-block' });
      prisma.tasks.create.mockImplementation(async ({ data }: any) => ({ id: TASK, ...data }));
      prisma.tasks.findFirst.mockResolvedValue({ id: TASK, title: 'کار', status: 'INBOX' });
      prisma.tasks.findMany.mockResolvedValue([]);

      await service.create(USER, { title: 'کار', due_date: new Date(), block_id: 'chosen-block' });

      expect(calendar.resolveBlockFor).not.toHaveBeenCalled();
      expect(prisma.tasks.create.mock.calls[0][0].data.scheduled_slot_id).toBe('chosen-block');
    });

    it('detaches a task when block_id is null', async () => {
      prisma.tasks.create.mockImplementation(async ({ data }: any) => ({ id: TASK, ...data }));
      prisma.tasks.findFirst.mockResolvedValue({ id: TASK, title: 'کار', status: 'INBOX' });
      prisma.tasks.findMany.mockResolvedValue([]);

      await service.create(USER, { title: 'کار', due_date: new Date(), block_id: null });

      expect(prisma.tasks.create.mock.calls[0][0].data.scheduled_slot_id).toBeNull();
    });

    it('re-files a task when its time moves into another block', async () => {
      const moved = new Date('2026-12-10T14:00:00Z');
      prisma.tasks.findFirst
        .mockResolvedValueOnce({ id: TASK, title: 'کار', status: 'INBOX', due_date: new Date('2026-12-09T10:00:00Z') })
        .mockResolvedValue({ id: TASK, title: 'کار', status: 'INBOX' });
      prisma.tasks.update.mockImplementation(async ({ data }: any) => ({ id: TASK, ...data }));
      prisma.tasks.findMany.mockResolvedValue([]);
      calendar.resolveBlockFor.mockResolvedValue({ id: 'block-2' });

      await service.update(USER, TASK, { due_date: moved });

      expect(calendar.resolveBlockFor).toHaveBeenCalledWith(USER, moved);
      expect(prisma.tasks.update.mock.calls[0][0].data.scheduled_slot_id).toBe('block-2');
    });

    it('leaves the block untouched when only the title changes', async () => {
      prisma.tasks.findFirst
        .mockResolvedValueOnce({ id: TASK, title: 'کار', status: 'INBOX', scheduled_slot_id: 'block-1' })
        .mockResolvedValue({ id: TASK, title: 'کار جدید', status: 'INBOX' });
      prisma.tasks.update.mockImplementation(async ({ data }: any) => ({ id: TASK, ...data }));
      prisma.tasks.findMany.mockResolvedValue([]);

      await service.update(USER, TASK, { title: 'کار جدید' });

      expect(calendar.resolveBlockFor).not.toHaveBeenCalled();
      expect(prisma.tasks.update.mock.calls[0][0].data.scheduled_slot_id).toBeUndefined();
    });
  });

  describe('schedule (Task → Calendar)', () => {
    it('creates a calendar entry and links it back to the task', async () => {
      prisma.tasks.findFirst.mockResolvedValue({ id: TASK, title: 'کار', description: null });
      calendar.createEntry.mockResolvedValue({ id: 'entry-1' });
      prisma.calendar_entries.update.mockResolvedValue({ id: 'entry-1' });
      prisma.tasks.update.mockResolvedValue({ id: TASK, status: 'SCHEDULED', scheduled_slot_id: 'entry-1' });
      prisma.tasks.findFirst.mockResolvedValue({ id: TASK, title: 'کار', status: 'SCHEDULED', description: null });
      prisma.tasks.findMany.mockResolvedValue([]);
      calendar.getEntry.mockResolvedValue({ id: 'entry-1' });

      const result = await service.schedule(USER, TASK, {
        calendar_id: '44444444-4444-4444-4444-444444444444',
        start_at: new Date(),
        end_at: new Date(Date.now() + 30 * 60_000),
      });

      expect(calendar.createEntry).toHaveBeenCalledTimes(1);
      expect(prisma.calendar_entries.update).toHaveBeenCalledWith(
        expect.objectContaining({ data: { source_entity_type: 'TASK', source_entity_id: TASK } }),
      );
      expect(result.task.status).toBe('SCHEDULED');
    });
  });
});