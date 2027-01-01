import { Prisma } from '@prisma/client';
import { TasksService } from './tasks.service';
import { decodeCursor, encodeCursor } from '../common/pagination';
import { prismaMock, resetPrismaMock, PrismaMock } from '../../test/helpers/prisma-mock';

/**
 * Unit tests for TasksService — Testing & QA Strategy §5.3 (Tasks Service).
 * No database: Prisma and the collaborating services are doubles.
 */
describe('TasksService', () => {
  let service: TasksService;
  let prisma: PrismaMock;
  let labels: { labelsFor: jest.Mock; assignMany: jest.Mock; replaceMany: jest.Mock };
  let calendar: {
    createEntry: jest.Mock; createEntryWithClient: jest.Mock; getEntry: jest.Mock;
    resolveBlockFor: jest.Mock;
    updateEntry: jest.Mock; updateEntryWithClient: jest.Mock;
    deleteEntry: jest.Mock; deleteEntryWithClient: jest.Mock;
  };
  let ranking: { nextActions: jest.Mock };
  let bus: { emit: jest.Mock };

  const USER = '11111111-1111-1111-1111-111111111111';
  const TASK = '22222222-2222-2222-2222-222222222222';

  beforeEach(() => {
    prisma = prismaMock();
    labels = {
      labelsFor: jest.fn().mockResolvedValue(new Map()),
      assignMany: jest.fn().mockResolvedValue(undefined),
      replaceMany: jest.fn().mockResolvedValue(undefined),
    };
    calendar = {
      createEntry: jest.fn(), createEntryWithClient: jest.fn(), getEntry: jest.fn(),
      resolveBlockFor: jest.fn().mockResolvedValue(null),
      updateEntry: jest.fn(), updateEntryWithClient: jest.fn(),
      deleteEntry: jest.fn(), deleteEntryWithClient: jest.fn(),
    };
    ranking = { nextActions: jest.fn().mockResolvedValue({ next_actions: [], blocked: [] }) };
    bus = { emit: jest.fn() };
    service = new TasksService(prisma as never, labels as never, calendar as never, ranking as never, bus as never);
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
      prisma.tasks.findMany.mockResolvedValueOnce([{ id: TASK }]).mockResolvedValue([]);
      prisma.$queryRaw.mockResolvedValue([{ id: TASK, title: 'کار', status: 'IN_PROGRESS' }]);
      prisma.tasks.updateMany.mockResolvedValue({ count: 1 });

      const result = await service.complete(USER, TASK, 25);

      expect(result.status).toBe('COMPLETED');
      expect(prisma.tasks.updateMany.mock.calls[0][0].data.actual_duration_minutes).toBe(25);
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
      prisma.tasks.findMany.mockResolvedValueOnce([{ id: TASK }]).mockResolvedValue([]);
      prisma.$queryRaw.mockResolvedValue([{ id: TASK, title: 'کار', status: 'IN_PROGRESS' }]);
      prisma.tasks.updateMany.mockResolvedValue({ count: 1 });

      await service.complete(USER, TASK);

      expect(prisma.tasks.updateMany.mock.calls[0][0].data.actual_duration_minutes).toBeGreaterThanOrEqual(7);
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
    const CAL = '44444444-4444-4444-4444-444444444444';
    const link = (id: string, calendarId: string, taskId = TASK) => ({
      id, calendar_id: calendarId, source_entity_type: 'TASK', source_entity_id: taskId,
    });

    it('creates the block, the back-pointer and the slot in one transaction', async () => {
      prisma.tasks.findFirst
        .mockResolvedValueOnce({ id: TASK, title: 'کار', description: null, status: 'READY' })
        .mockResolvedValue({ id: TASK, title: 'کار', status: 'SCHEDULED', description: null });
      calendar.createEntryWithClient.mockResolvedValue({ id: 'entry-1' });
      prisma.calendar_entries.update.mockResolvedValue({ id: 'entry-1' });
      prisma.tasks.findMany.mockResolvedValueOnce([{ id: TASK }]).mockResolvedValue([]);
      prisma.$queryRaw.mockResolvedValue([{ id: TASK, title: 'کار', status: 'READY' }]);
      prisma.tasks.updateMany.mockResolvedValue({ count: 1 });
      calendar.getEntry.mockResolvedValue({ id: 'entry-1' });

      const result = await service.schedule(USER, TASK, {
        calendar_id: CAL,
        start_at: new Date(),
        end_at: new Date(Date.now() + 30 * 60_000),
      });

      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
      // The block is created on the transaction client, not on the plain one.
      expect(calendar.createEntryWithClient).toHaveBeenCalledWith(
        prisma,
        USER,
        expect.objectContaining({ calendar_id: CAL, entry_type: 'FLEXIBLE_ACTIVITY' }),
      );
      expect(prisma.calendar_entries.update).toHaveBeenCalledWith(
        expect.objectContaining({ data: { source_entity_type: 'TASK', source_entity_id: TASK } }),
      );
      expect(prisma.tasks.updateMany).toHaveBeenCalledWith(expect.objectContaining({
        data: expect.objectContaining({ status: 'SCHEDULED', scheduled_slot_id: 'entry-1' }),
      }));
      expect(result.task.status).toBe('SCHEDULED');
    });

    it('moves the linked block instead of stacking a second one when re-scheduled in the same calendar', async () => {
      const start = new Date(Date.now() + 3_600_000);
      const end = new Date(start.getTime() + 45 * 60_000);
      prisma.tasks.findFirst
        .mockResolvedValueOnce({ id: TASK, title: 'کار', description: null, status: 'SCHEDULED', scheduled_slot_id: 'entry-1' })
        .mockResolvedValue({ id: TASK, title: 'کار', status: 'SCHEDULED', scheduled_slot_id: 'entry-1', description: null });
      prisma.calendar_entries.findFirst.mockResolvedValue(link('entry-1', 'cal-1'));
      calendar.updateEntryWithClient.mockResolvedValue({ id: 'entry-1' });
      prisma.tasks.findMany.mockResolvedValueOnce([{ id: TASK }]).mockResolvedValue([]);
      prisma.$queryRaw.mockResolvedValue([{ id: TASK, title: 'کار', status: 'SCHEDULED' }]);
      calendar.getEntry.mockResolvedValue({ id: 'entry-1' });

      const result = await service.schedule(USER, TASK, { calendar_id: 'cal-1', start_at: start, end_at: end });

      expect(calendar.createEntryWithClient).not.toHaveBeenCalled();
      expect(calendar.deleteEntryWithClient).not.toHaveBeenCalled();
      expect(calendar.updateEntryWithClient).toHaveBeenCalledWith(
        prisma,
        USER,
        'entry-1',
        expect.objectContaining({ start_at: start, end_at: end, title: 'کار' }),
      );
      // Already SCHEDULED: no transition, but the slot still points at the block.
      expect(prisma.tasks.update).toHaveBeenCalledWith(expect.objectContaining({ data: { scheduled_slot_id: 'entry-1' } }));
      expect(result.calendar_entry).toMatchObject({ id: 'entry-1' });
    });

    it('moves the block to another calendar inside the same transaction', async () => {
      const start = new Date(Date.now() + 3_600_000);
      const end = new Date(start.getTime() + 30 * 60_000);
      prisma.tasks.findFirst
        .mockResolvedValueOnce({ id: TASK, title: 'کار', description: null, status: 'SCHEDULED', scheduled_slot_id: 'entry-1' })
        .mockResolvedValue({ id: TASK, title: 'کار', status: 'SCHEDULED', scheduled_slot_id: 'entry-2', description: null });
      prisma.calendar_entries.findFirst.mockResolvedValue(link('entry-1', 'cal-1'));
      calendar.deleteEntryWithClient.mockResolvedValue({ deleted: true });
      calendar.createEntryWithClient.mockResolvedValue({ id: 'entry-2' });
      prisma.calendar_entries.update.mockResolvedValue({ id: 'entry-2' });
      prisma.tasks.findMany.mockResolvedValueOnce([{ id: TASK }]).mockResolvedValue([]);
      prisma.$queryRaw.mockResolvedValue([{ id: TASK, title: 'کار', status: 'SCHEDULED' }]);
      calendar.getEntry.mockResolvedValue({ id: 'entry-2' });

      await service.schedule(USER, TASK, { calendar_id: 'cal-2', start_at: start, end_at: end });

      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
      expect(calendar.deleteEntryWithClient).toHaveBeenCalledWith(prisma, USER, 'entry-1');
      expect(calendar.createEntryWithClient).toHaveBeenCalledWith(
        prisma,
        USER,
        expect.objectContaining({ calendar_id: 'cal-2', entry_type: 'FLEXIBLE_ACTIVITY' }),
      );
      expect(prisma.calendar_entries.update).toHaveBeenCalledWith(
        expect.objectContaining({ where: { id: 'entry-2' }, data: { source_entity_type: 'TASK', source_entity_id: TASK } }),
      );
      expect(prisma.tasks.update).toHaveBeenCalledWith(expect.objectContaining({ data: { scheduled_slot_id: 'entry-2' } }));
    });

    it('does not touch a block it did not create (source_entity_id mismatch)', async () => {
      const start = new Date(Date.now() + 3_600_000);
      const end = new Date(start.getTime() + 30 * 60_000);
      prisma.tasks.findFirst
        .mockResolvedValueOnce({ id: TASK, title: 'کار', description: null, status: 'READY', scheduled_slot_id: 'entry-1' })
        .mockResolvedValue({ id: TASK, title: 'کار', status: 'SCHEDULED', scheduled_slot_id: 'entry-2', description: null });
      prisma.calendar_entries.findFirst.mockResolvedValue(link('entry-1', 'cal-1', 'another-task'));
      calendar.createEntryWithClient.mockResolvedValue({ id: 'entry-2' });
      prisma.calendar_entries.update.mockResolvedValue({ id: 'entry-2' });
      prisma.tasks.findMany.mockResolvedValueOnce([{ id: TASK }]).mockResolvedValue([]);
      prisma.$queryRaw.mockResolvedValue([{ id: TASK, title: 'کار', status: 'READY' }]);
      prisma.tasks.updateMany.mockResolvedValue({ count: 1 });
      calendar.getEntry.mockResolvedValue({ id: 'entry-2' });

      await service.schedule(USER, TASK, { calendar_id: 'cal-1', start_at: start, end_at: end });

      expect(calendar.deleteEntryWithClient).not.toHaveBeenCalled();
      expect(calendar.updateEntryWithClient).not.toHaveBeenCalled();
      expect(calendar.createEntryWithClient).toHaveBeenCalledTimes(1);
    });
  });

  describe('unschedule (Calendar → due date)', () => {
    it('deletes the linked block, clears the slot and returns a SCHEDULED task to READY in one transaction', async () => {
      prisma.tasks.findFirst
        .mockResolvedValueOnce({ id: TASK, title: 'کار', status: 'SCHEDULED', scheduled_slot_id: 'entry-1' })
        .mockResolvedValue({ id: TASK, title: 'کار', status: 'READY', scheduled_slot_id: null, description: null });
      prisma.calendar_entries.findFirst.mockResolvedValue({
        id: 'entry-1', calendar_id: 'cal-1', source_entity_type: 'TASK', source_entity_id: TASK,
      });
      calendar.deleteEntryWithClient.mockResolvedValue({ deleted: true });
      prisma.tasks.update.mockResolvedValue({ id: TASK, status: 'READY', scheduled_slot_id: null });
      prisma.tasks.findMany.mockResolvedValueOnce([{ id: TASK }]).mockResolvedValue([]);
      prisma.$queryRaw.mockResolvedValue([{ id: TASK, title: 'کار', status: 'SCHEDULED' }]);
      prisma.tasks.updateMany.mockResolvedValue({ count: 1 });

      const result = await service.unschedule(USER, TASK);

      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
      expect(calendar.deleteEntryWithClient).toHaveBeenCalledWith(prisma, USER, 'entry-1');
      expect(prisma.tasks.update).toHaveBeenCalledWith(
        expect.objectContaining({ data: { scheduled_slot_id: null } }),
      );
      // The status change goes through the shared lifecycle transition.
      expect(prisma.tasks.updateMany).toHaveBeenCalledWith(expect.objectContaining({
        where: expect.objectContaining({ id: TASK, status: 'SCHEDULED' }),
        data: expect.objectContaining({ status: 'READY' }),
      }));
      expect(result.scheduled_slot_id).toBeNull();
    });

    it('leaves a block the task does not own alone', async () => {
      prisma.tasks.findFirst
        .mockResolvedValueOnce({ id: TASK, title: 'کار', status: 'INBOX', scheduled_slot_id: 'block-1' })
        .mockResolvedValue({ id: TASK, title: 'کار', status: 'INBOX', scheduled_slot_id: null, description: null });
      prisma.calendar_entries.findFirst.mockResolvedValue(null);
      prisma.tasks.update.mockResolvedValue({ id: TASK, status: 'INBOX', scheduled_slot_id: null });
      prisma.tasks.findMany.mockResolvedValue([]);

      await service.unschedule(USER, TASK);

      expect(calendar.deleteEntryWithClient).not.toHaveBeenCalled();
      expect(prisma.tasks.update).toHaveBeenCalledWith(
        expect.objectContaining({ data: { scheduled_slot_id: null } }),
      );
      expect(prisma.tasks.updateMany).not.toHaveBeenCalled();
    });
  });

  describe('start and continue assist (F08)', () => {
    const STEP_ONE = '33333333-3333-4333-8333-333333333331';
    const STEP_TWO = '33333333-3333-4333-8333-333333333332';
    const step = (id: string, title: string, is_completed: boolean) => ({
      id, task_id: TASK, step_number: id === STEP_TWO ? 2 : 1, title, is_completed,
      completed_at: is_completed ? new Date() : null,
    });

    const loadTask = (progress_steps: ReturnType<typeof step>[], status = 'READY') => {
      prisma.tasks.findFirst.mockResolvedValue({
        id: TASK, title: 'گزارش', status, estimated_duration_minutes: 30,
        actual_duration_minutes: 0, progress_steps,
        task_progress_steps: progress_steps,
      });
      // transitionLifecycle: ownership filter first, then the row lock, then the
      // guarded write. The lock returns the row's current status.
      prisma.tasks.findMany.mockResolvedValueOnce([{ id: TASK }]).mockResolvedValue([]);
      prisma.$queryRaw.mockResolvedValue([{ id: TASK, title: 'گزارش', status }]);
      prisma.tasks.updateMany.mockResolvedValue({ count: 1 });
    };

    it('skips completed first steps and proposes the first incomplete real step', async () => {
      loadTask([step(STEP_ONE, 'جمع‌آوری منابع', true), step(STEP_TWO, 'نوشتن پیش‌نویس', false)]);
      const result = await service.startAssist(USER, TASK);
      expect(result.state).toBe('ready');
      expect(result.action).toMatchObject({
        kind: 'progress_step', source: 'existing_step', progress_step_id: STEP_TWO,
        title: 'نوشتن پیش‌نویس', requires_confirmation: false,
      });
    });

    it('labels a no-step fallback as a suggested micro-start requiring confirmation', async () => {
      loadTask([]);
      const result = await service.startAssist(USER, TASK);
      expect(result.action).toMatchObject({
        kind: 'micro_start', source: 'suggested_micro_start', requires_confirmation: true,
      });
      expect(prisma.task_progress_steps.create).not.toHaveBeenCalled();
    });

    it('returns an explicit all-complete state instead of inventing another step', async () => {
      loadTask([step(STEP_ONE, 'تمام شد', true)]);
      const result = await service.continueAssist(USER, TASK);
      expect(result.state).toBe('all_complete');
      expect(result.next_action).toBeNull();
    });

    it('resumes the previously selected incomplete step after interruption', async () => {
      loadTask([step(STEP_ONE, 'گام قبلی', true), step(STEP_TWO, 'گام جاری', false)], 'IN_PROGRESS');
      prisma.task_execution_events.findFirst.mockResolvedValue({
        note: `progress_step:${STEP_TWO}`, occurred_at: new Date(),
      });
      const result = await service.continueAssist(USER, TASK);
      expect(result.last_completed_step).toBe('گام قبلی');
      expect(result.next_action).toMatchObject({ progress_step_id: STEP_TWO, title: 'گام جاری' });
    });

    it('starts from an explicitly selected existing step and records the step in execution history', async () => {
      const steps = [step(STEP_TWO, 'گام دوم', false)];
      prisma.tasks.findFirst
        // 1st: the transaction's row read; 2nd: this.get() re-read after commit.
        .mockResolvedValueOnce({ id: TASK, title: 'گزارش', status: 'READY', progress_steps: steps, task_progress_steps: steps, estimated_duration_minutes: 30 })
        .mockResolvedValueOnce({ id: TASK, title: 'گزارش', status: 'IN_PROGRESS', progress_steps: steps, task_progress_steps: steps });
      prisma.tasks.updateMany.mockResolvedValue({ count: 1 });
      prisma.tasks.findMany.mockResolvedValueOnce([{ id: TASK }]).mockResolvedValue([]);
      prisma.$queryRaw.mockResolvedValue([{ id: TASK, title: 'گزارش', status: 'READY' }]);
      const result = await service.startFromAssist(USER, TASK, { progress_step_id: STEP_TWO });
      expect(result.started_step_id).toBe(STEP_TWO);
      expect(prisma.task_execution_events.create).toHaveBeenCalledWith(expect.objectContaining({
        data: expect.objectContaining({ task_id: TASK, user_id: USER, kind: 'STARTED', note: `progress_step:${STEP_TWO}` }),
      }));
    });

    it('does not persist or start a generated micro-start unless the user confirms it', async () => {
      loadTask([]);
      await expect(service.startFromAssist(USER, TASK, {} as never)).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
      expect(prisma.task_progress_steps.create).not.toHaveBeenCalled();
      expect(prisma.tasks.updateMany).not.toHaveBeenCalled();

      for (const status of ['BLOCKED', 'COMPLETED', 'CANCELED', 'ARCHIVED']) {
        prisma.tasks.findFirst.mockReset();
        loadTask([], status);
        await expect(service.startFromAssist(USER, TASK, { confirm_micro_start: true }))
          .rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
      }
      expect(prisma.task_progress_steps.create).not.toHaveBeenCalled();
      expect(prisma.tasks.updateMany).not.toHaveBeenCalled();
    });

    it('creates the micro-start step, transitions the status and records the event in one transaction', async () => {
      loadTask([]);
      prisma.tasks.updateMany.mockResolvedValue({ count: 1 });
      prisma.task_progress_steps.findFirst.mockResolvedValue(null);
      prisma.task_progress_steps.create.mockResolvedValue({ id: STEP_ONE });
      prisma.tasks.findFirst.mockResolvedValueOnce({
        id: TASK, title: 'گزارش', status: 'READY', estimated_duration_minutes: 30,
        actual_duration_minutes: 0, progress_steps: [], task_progress_steps: [],
      });
      prisma.tasks.findFirst.mockResolvedValue({
        id: TASK, title: 'گزارش', status: 'IN_PROGRESS', estimated_duration_minutes: 30,
        actual_duration_minutes: 0, progress_steps: [{ id: STEP_ONE, title: 'Open the relevant material and identify the first concrete action.', is_completed: false }],
        task_progress_steps: [],
      });
      prisma.tasks.findMany.mockResolvedValueOnce([{ id: TASK }]).mockResolvedValue([]);
      prisma.$queryRaw.mockResolvedValue([{ id: TASK, title: 'گزارش', status: 'READY' }]);

      const result = await service.startFromAssist(USER, TASK, { confirm_micro_start: true });

      expect(result.started_step_id).toBe(STEP_ONE);
      // One transaction wraps all three writes.
      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
      // Guarded transition → step creation → execution event, in that order.
      const transitionOrder = prisma.tasks.updateMany.mock.invocationCallOrder[0];
      const stepOrder = prisma.task_progress_steps.create.mock.invocationCallOrder[0];
      const eventOrder = prisma.task_execution_events.create.mock.invocationCallOrder[0];
      expect(transitionOrder).toBeLessThan(stepOrder);
      expect(stepOrder).toBeLessThan(eventOrder);
      expect(prisma.tasks.updateMany).toHaveBeenCalledWith(expect.objectContaining({
        where: expect.objectContaining({ id: TASK, user_id: USER, status: 'READY' }),
        data: expect.objectContaining({ status: 'IN_PROGRESS' }),
      }));
      // A real transition publishes the domain event once, after commit.
      expect(bus.emit).toHaveBeenCalledTimes(1);
      expect(bus.emit).toHaveBeenCalledWith(expect.objectContaining({
        type: 'task.started',
        payload: expect.objectContaining({ task_id: TASK, previous_status: 'READY', status: 'IN_PROGRESS' }),
      }));
    });

    it('loses the guarded transition race cleanly: conflict, no step, no event', async () => {
      loadTask([]);
      prisma.tasks.updateMany.mockResolvedValue({ count: 0 });

      await expect(service.startFromAssist(USER, TASK, { confirm_micro_start: true }))
        .rejects.toMatchObject({ code: 'CONFLICT', status: 409 });
      expect(prisma.task_progress_steps.create).not.toHaveBeenCalled();
      expect(prisma.task_execution_events.create).not.toHaveBeenCalled();
      expect(bus.emit).not.toHaveBeenCalled();
    });

    it('maps a duplicate micro-start step (P2002) to a conflict instead of a raw 500', async () => {
      loadTask([]);
      prisma.tasks.updateMany.mockResolvedValue({ count: 1 });
      prisma.task_progress_steps.findFirst.mockResolvedValue(null);
      prisma.task_progress_steps.create.mockRejectedValue(
        new Prisma.PrismaClientKnownRequestError('Unique constraint failed on task_progress_steps', { code: 'P2002', clientVersion: 'test' }),
      );

      await expect(service.startFromAssist(USER, TASK, { confirm_micro_start: true }))
        .rejects.toMatchObject({ code: 'CONFLICT', status: 409 });
      expect(prisma.task_execution_events.create).not.toHaveBeenCalled();
      expect(bus.emit).not.toHaveBeenCalled();
    });

    it('publishes nothing when a write inside the transaction fails', async () => {
      loadTask([]);
      prisma.tasks.updateMany.mockResolvedValue({ count: 1 });
      prisma.task_progress_steps.findFirst.mockResolvedValue(null);
      prisma.task_progress_steps.create.mockResolvedValue({ id: STEP_ONE });
      prisma.task_execution_events.create.mockRejectedValueOnce(new Error('injected: event insert failed'));

      await expect(service.startFromAssist(USER, TASK, { confirm_micro_start: true }))
        .rejects.toThrow('injected');
      // The step creation and status transition were attempted, but the event
      // failed — with all three writes in one transaction the caller sees the
      // whole thing roll back (the real-PostgreSQL e2e proves the rows are
      // gone), and no subscriber is told a start happened.
      expect(prisma.task_progress_steps.create).toHaveBeenCalled();
      expect(bus.emit).not.toHaveBeenCalled();
    });

    it('resumes an in-progress task as RESUMED without re-firing task.started', async () => {
      loadTask([], 'IN_PROGRESS');
      prisma.tasks.updateMany.mockResolvedValue({ count: 1 });
      prisma.task_progress_steps.findFirst.mockResolvedValue({ id: STEP_ONE, step_number: 1 });
      prisma.task_progress_steps.create.mockResolvedValue({ id: STEP_ONE });
      prisma.tasks.findFirst.mockResolvedValue({
        id: TASK, title: 'گزارش', status: 'IN_PROGRESS', estimated_duration_minutes: 30,
        actual_duration_minutes: 0, progress_steps: [], task_progress_steps: [],
      });
      prisma.tasks.findMany.mockResolvedValue([]);

      const result = await service.startFromAssist(USER, TASK, { confirm_micro_start: true });

      expect(result.started_step_id).toBe(STEP_ONE);
      expect(prisma.task_execution_events.create).toHaveBeenCalledWith(expect.objectContaining({
        data: expect.objectContaining({ kind: 'RESUMED' }),
      }));
      expect(bus.emit).not.toHaveBeenCalled();
    });

    it('refuses a second resume on the same step instead of recording a duplicate RESUMED event', async () => {
      loadTask([step(STEP_TWO, 'گام جاری', false)], 'IN_PROGRESS');
      prisma.task_execution_events.findFirst.mockResolvedValue({
        kind: 'RESUMED', note: `progress_step:${STEP_TWO}`, occurred_at: new Date(),
      });

      await expect(service.startFromAssist(USER, TASK, { progress_step_id: STEP_TWO }))
        .rejects.toMatchObject({ code: 'CONFLICT', status: 409 });
      expect(prisma.tasks.updateMany).not.toHaveBeenCalled();
      expect(prisma.task_execution_events.create).not.toHaveBeenCalled();
      expect(bus.emit).not.toHaveBeenCalled();
    });

    it('resumes after a pause: a PAUSED latest event is not a running step', async () => {
      loadTask([step(STEP_TWO, 'گام جاری', false)], 'IN_PROGRESS');
      prisma.tasks.updateMany.mockResolvedValue({ count: 1 });
      prisma.task_execution_events.findFirst.mockResolvedValue({
        kind: 'PAUSED', note: `progress_step:${STEP_TWO}`, occurred_at: new Date(),
      });

      const result = await service.startFromAssist(USER, TASK, { progress_step_id: STEP_TWO });

      expect(result.started_step_id).toBe(STEP_TWO);
      expect(prisma.task_execution_events.create).toHaveBeenCalledWith(expect.objectContaining({
        data: expect.objectContaining({ kind: 'RESUMED', note: `progress_step:${STEP_TWO}` }),
      }));
    });

    it('takes a row lock on the task before reading it, so two resumes serialize', async () => {
      loadTask([], 'READY');
      prisma.tasks.updateMany.mockResolvedValue({ count: 1 });
      prisma.task_progress_steps.findFirst.mockResolvedValue(null);
      prisma.task_progress_steps.create.mockResolvedValue({ id: STEP_ONE });

      await service.startFromAssist(USER, TASK, { confirm_micro_start: true });

      // One lock before the step read (the service) and one inside the shared
      // lifecycle transition — both are `SELECT … FOR UPDATE` on the task row.
      expect(prisma.$queryRaw.mock.calls.length).toBeGreaterThanOrEqual(2);
    });
  });

  describe('update — transaction boundary and event ordering', () => {
    it('runs the field patch and label replacement in one transaction', async () => {
      prisma.tasks.findFirst
        .mockResolvedValueOnce({ id: TASK, title: 'کار', status: 'INBOX' })
        .mockResolvedValue({ id: TASK, title: 'کار', status: 'READY' });
      prisma.tasks.update.mockImplementation(async ({ data }: any) => ({ id: TASK, title: 'کار', ...data }));
      prisma.tasks.findMany.mockResolvedValueOnce([{ id: TASK }]).mockResolvedValue([]);
      prisma.$queryRaw.mockResolvedValue([{ id: TASK, title: 'کار', status: 'INBOX' }]);
      prisma.tasks.updateMany.mockResolvedValue({ count: 1 });
      const labelId = '44444444-4444-4444-8444-444444444444';

      await service.update(USER, TASK, { status: 'READY', label_ids: [labelId] });

      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
      // The label replacement ran against the transaction, not the plain client.
      expect(labels.replaceMany).toHaveBeenCalledWith(USER, [labelId], 'TASK', TASK, prisma);
      // INBOX → READY is not an execution transition: no history row, no domain event.
      expect(prisma.task_execution_events.create).not.toHaveBeenCalled();
      expect(bus.emit).not.toHaveBeenCalled();
    });

    it('records PAUSED when PATCH reopens a task that was running', async () => {
      prisma.tasks.findFirst
        .mockResolvedValueOnce({ id: TASK, title: 'کار', status: 'IN_PROGRESS' })
        .mockResolvedValue({ id: TASK, title: 'کار', status: 'READY' });
      prisma.tasks.update.mockImplementation(async ({ data }: any) => ({ id: TASK, title: 'کار', ...data }));
      prisma.tasks.findMany.mockResolvedValueOnce([{ id: TASK }]).mockResolvedValue([]);
      prisma.$queryRaw.mockResolvedValue([{ id: TASK, title: 'کار', status: 'IN_PROGRESS' }]);
      prisma.tasks.updateMany.mockResolvedValue({ count: 1 });

      await service.update(USER, TASK, { status: 'READY' });

      expect(prisma.task_execution_events.create).toHaveBeenCalledWith(expect.objectContaining({
        data: expect.objectContaining({ task_id: TASK, kind: 'PAUSED' }),
      }));
    });

    it('refuses a status that has its own route on the general PATCH', async () => {
      for (const status of ['IN_PROGRESS', 'COMPLETED', 'SCHEDULED'] as const) {
        await expect(service.update(USER, TASK, { status }))
          .rejects.toMatchObject({ code: 'VALIDATION_ERROR', status: 400 });
      }
      // Refused before any transaction or write: a field edit cannot start, finish or schedule a task.
      expect(prisma.$transaction).not.toHaveBeenCalled();
      expect(prisma.tasks.update).not.toHaveBeenCalled();
    });

    it('records BLOCKED when PATCH blocks a task (a state with no dedicated route)', async () => {
      prisma.tasks.findFirst
        .mockResolvedValueOnce({ id: TASK, title: 'کار', status: 'READY' })
        .mockResolvedValue({ id: TASK, title: 'کار', status: 'BLOCKED' });
      prisma.tasks.update.mockImplementation(async ({ data }: any) => ({ id: TASK, title: 'کار', ...data }));
      prisma.tasks.findMany.mockResolvedValueOnce([{ id: TASK }]).mockResolvedValue([]);
      prisma.$queryRaw.mockResolvedValue([{ id: TASK, title: 'کار', status: 'READY' }]);
      prisma.tasks.updateMany.mockResolvedValue({ count: 1 });

      await service.update(USER, TASK, { status: 'BLOCKED' });

      expect(prisma.task_execution_events.create).toHaveBeenCalledWith(expect.objectContaining({
        data: expect.objectContaining({ task_id: TASK, kind: 'BLOCKED' }),
      }));
    });

    it('emits no event and keeps no writes observable when the label replacement fails', async () => {
      prisma.tasks.findFirst.mockResolvedValue({ id: TASK, title: 'کار', status: 'INBOX' });
      prisma.tasks.update.mockImplementation(async ({ data }: any) => ({ id: TASK, title: 'کار', ...data }));
      labels.replaceMany.mockRejectedValue(new Error('labels exploded'));

      await expect(service.update(USER, TASK, { status: 'READY', label_ids: [] })).rejects.toThrow('labels exploded');
      expect(bus.emit).not.toHaveBeenCalled();
      expect(prisma.task_execution_events.create).not.toHaveBeenCalled();
    });
  });

  describe('lifecycle transitions (start / complete / bulk)', () => {
    it('starts a READY task: guarded write, one STARTED event, one domain event', async () => {
      prisma.tasks.findFirst
        .mockResolvedValueOnce({ id: TASK, title: 'کار', status: 'READY' })
        .mockResolvedValue({ id: TASK, title: 'کار', status: 'IN_PROGRESS' });
      prisma.tasks.findMany.mockResolvedValueOnce([{ id: TASK }]).mockResolvedValue([]);
      prisma.$queryRaw.mockResolvedValue([{ id: TASK, title: 'کار', status: 'READY' }]);
      prisma.tasks.updateMany.mockResolvedValue({ count: 1 });

      const result = await service.start(USER, TASK);

      expect(result.status).toBe('IN_PROGRESS');
      expect(prisma.tasks.updateMany).toHaveBeenCalledWith(expect.objectContaining({
        where: expect.objectContaining({ id: TASK, user_id: USER, status: 'READY' }),
        data: expect.objectContaining({ status: 'IN_PROGRESS' }),
      }));
      expect(prisma.task_execution_events.create).toHaveBeenCalledWith(expect.objectContaining({
        data: expect.objectContaining({ task_id: TASK, kind: 'STARTED' }),
      }));
      expect(bus.emit).toHaveBeenCalledTimes(1);
      expect(bus.emit).toHaveBeenCalledWith(expect.objectContaining({
        type: 'task.started',
        payload: expect.objectContaining({ task_id: TASK, previous_status: 'READY', status: 'IN_PROGRESS' }),
      }));
    });

    it('is idempotent: starting an already running task records no second event', async () => {
      prisma.tasks.findFirst.mockResolvedValue({ id: TASK, title: 'کار', status: 'IN_PROGRESS' });
      prisma.tasks.findMany.mockResolvedValueOnce([{ id: TASK }]).mockResolvedValue([]);
      prisma.$queryRaw.mockResolvedValue([{ id: TASK, title: 'کار', status: 'IN_PROGRESS' }]);

      const result = await service.start(USER, TASK);

      expect(result.status).toBe('IN_PROGRESS');
      expect(prisma.tasks.updateMany).not.toHaveBeenCalled();
      expect(prisma.task_execution_events.create).not.toHaveBeenCalled();
      expect(bus.emit).not.toHaveBeenCalled();
    });

    it('refuses to start a COMPLETED task instead of silently reopening it', async () => {
      prisma.tasks.findFirst.mockResolvedValue({ id: TASK, title: 'کار', status: 'COMPLETED' });
      await expect(service.start(USER, TASK)).rejects.toMatchObject({ code: 'VALIDATION_ERROR', status: 400 });
      expect(prisma.tasks.updateMany).not.toHaveBeenCalled();
    });

    it('starts a SCHEDULED task: it owns a block but is still actionable work', async () => {
      prisma.tasks.findFirst
        .mockResolvedValueOnce({ id: TASK, title: 'کار', status: 'SCHEDULED' })
        .mockResolvedValue({ id: TASK, title: 'کار', status: 'IN_PROGRESS' });
      prisma.tasks.findMany.mockResolvedValueOnce([{ id: TASK }]).mockResolvedValue([]);
      prisma.$queryRaw.mockResolvedValue([{ id: TASK, title: 'کار', status: 'SCHEDULED' }]);
      prisma.tasks.updateMany.mockResolvedValue({ count: 1 });

      const result = await service.start(USER, TASK);

      expect(result.status).toBe('IN_PROGRESS');
      expect(prisma.tasks.updateMany).toHaveBeenCalledWith(expect.objectContaining({
        where: expect.objectContaining({ id: TASK, user_id: USER, status: 'SCHEDULED' }),
        data: expect.objectContaining({ status: 'IN_PROGRESS' }),
      }));
      expect(prisma.task_execution_events.create).toHaveBeenCalledWith(expect.objectContaining({
        data: expect.objectContaining({ task_id: TASK, kind: 'STARTED' }),
      }));
    });

    it('refuses to start CANCELED or ARCHIVED tasks instead of resurrecting them', async () => {
      for (const status of ['CANCELED', 'ARCHIVED']) {
        prisma.tasks.findFirst.mockReset();
        prisma.tasks.findFirst.mockResolvedValue({ id: TASK, title: 'کار', status });
        await expect(service.start(USER, TASK)).rejects.toMatchObject({ code: 'VALIDATION_ERROR', status: 400 });
      }
      expect(prisma.tasks.updateMany).not.toHaveBeenCalled();
    });

    it('completes a task: COMPLETED event with the measured duration, and is idempotent', async () => {
      prisma.tasks.findFirst
        .mockResolvedValueOnce({ id: TASK, title: 'کار', status: 'IN_PROGRESS', updated_at: new Date(), actual_duration_minutes: null })
        .mockResolvedValue({ id: TASK, title: 'کار', status: 'COMPLETED' });
      prisma.tasks.findMany.mockResolvedValueOnce([{ id: TASK }]).mockResolvedValue([]);
      prisma.$queryRaw.mockResolvedValue([{ id: TASK, title: 'کار', status: 'IN_PROGRESS' }]);
      prisma.tasks.updateMany.mockResolvedValue({ count: 1 });

      await service.complete(USER, TASK, 25);

      expect(prisma.tasks.updateMany).toHaveBeenCalledWith(expect.objectContaining({
        data: expect.objectContaining({ status: 'COMPLETED', actual_duration_minutes: 25 }),
      }));
      expect(prisma.task_execution_events.create).toHaveBeenCalledWith(expect.objectContaining({
        data: expect.objectContaining({ kind: 'COMPLETED' }),
      }));
      expect(bus.emit).toHaveBeenCalledWith(expect.objectContaining({ type: 'task.completed' }));

      // Second call on an already COMPLETED task: no write, no event.
      prisma.task_execution_events.create.mockClear();
      prisma.tasks.updateMany.mockClear();
      bus.emit.mockClear();
      prisma.$queryRaw.mockResolvedValue([{ id: TASK, title: 'کار', status: 'COMPLETED' }]);
      await service.complete(USER, TASK, 25);
      expect(prisma.tasks.updateMany).not.toHaveBeenCalled();
      expect(prisma.task_execution_events.create).not.toHaveBeenCalled();
      expect(bus.emit).not.toHaveBeenCalled();
    });

    it('bulk status counts only real changes and records one event per changed task', async () => {
      const SECOND = '55555555-5555-4555-8555-555555555555';
      prisma.tasks.findMany.mockResolvedValueOnce([{ id: TASK }, { id: SECOND }]).mockResolvedValue([]);
      prisma.$queryRaw
        .mockResolvedValueOnce([{ id: TASK, title: 'الف', status: 'INBOX' }])
        .mockResolvedValueOnce([{ id: SECOND, title: 'ب', status: 'COMPLETED' }]);
      prisma.tasks.updateMany.mockResolvedValueOnce({ count: 1 });

      const result = await service.bulk(USER, { action: 'status', ids: [TASK, SECOND], status: 'COMPLETED' } as never);

      // The second task was already COMPLETED: not written, not counted, no event.
      expect(result).toMatchObject({ action: 'status', requested: 2, affected: 1 });
      expect(prisma.tasks.updateMany).toHaveBeenCalledTimes(1);
      expect(prisma.task_execution_events.create).toHaveBeenCalledTimes(1);
      expect(prisma.task_execution_events.create).toHaveBeenCalledWith(expect.objectContaining({
        data: expect.objectContaining({ task_id: TASK, kind: 'COMPLETED' }),
      }));
      expect(bus.emit).toHaveBeenCalledTimes(1);
    });

    it('refuses to schedule in bulk: a SCHEDULED task needs a calendar block', async () => {
      await expect(service.bulk(USER, { action: 'status', ids: [TASK], status: 'SCHEDULED' } as never))
        .rejects.toMatchObject({ code: 'VALIDATION_ERROR', status: 400 });
      expect(prisma.$transaction).not.toHaveBeenCalled();
      expect(prisma.tasks.updateMany).not.toHaveBeenCalled();
      expect(prisma.task_execution_events.create).not.toHaveBeenCalled();
    });

    it('bulk re-status runs in one transaction with a row lock per task', async () => {
      prisma.tasks.findMany.mockResolvedValueOnce([{ id: TASK }]).mockResolvedValue([]);
      prisma.$queryRaw.mockResolvedValue([{ id: TASK, title: 'کار', status: 'INBOX' }]);
      prisma.tasks.updateMany.mockResolvedValue({ count: 1 });

      await service.bulk(USER, { action: 'status', ids: [TASK], status: 'READY' } as never);

      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
      expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
      // INBOX → READY is not an execution transition: no history row.
      expect(prisma.task_execution_events.create).not.toHaveBeenCalled();
    });

    it('records nothing and emits nothing when the guarded write loses the race', async () => {
      prisma.tasks.findMany.mockResolvedValueOnce([{ id: TASK }]).mockResolvedValue([]);
      prisma.$queryRaw.mockResolvedValue([{ id: TASK, title: 'کار', status: 'READY' }]);
      prisma.tasks.updateMany.mockResolvedValue({ count: 0 });

      const result = await service.bulk(USER, { action: 'status', ids: [TASK], status: 'IN_PROGRESS' } as never);

      expect(result.affected).toBe(0);
      expect(prisma.task_execution_events.create).not.toHaveBeenCalled();
      expect(bus.emit).not.toHaveBeenCalled();
    });
  });


  describe('list — keyset pagination (#123 P2)', () => {
    const row = (id: string, rank: string | null, created: string) => ({
      id,
      title: id,
      status: 'READY',
      system_ranking: rank === null ? null : new Prisma.Decimal(rank),
      created_at: new Date(created),
    });

    it('returns has_more and a cursor when the page is full, and drops the probe row', async () => {
      prisma.tasks.findMany.mockResolvedValue([
        row('a', '80', '2026-12-30T10:00:00Z'),
        row('b', '70', '2026-12-30T09:00:00Z'),
        row('c', '60', '2026-12-30T08:00:00Z'),
      ]);

      const page = await service.list(USER, { limit: '2' });

      expect(page.data).toHaveLength(2);
      expect(page.meta.pagination.has_more).toBe(true);
      expect(decodeCursor(page.meta.pagination.cursor)).toEqual({
        rank: '70',
        created_at: '2026-12-30T09:00:00.000Z',
        id: 'b',
      });
      expect(prisma.tasks.findMany.mock.calls[0][0].take).toBe(3);
    });

    it('orders ranked tasks first (nulls last) and breaks ties by id', async () => {
      prisma.tasks.findMany.mockResolvedValue([]);

      const page = await service.list(USER, {});

      expect(page.meta.pagination).toEqual({ cursor: null, has_more: false, total_estimate: null });
      expect(prisma.tasks.findMany.mock.calls[0][0].orderBy).toEqual([
        { system_ranking: { sort: 'desc', nulls: 'last' } },
        { created_at: 'desc' },
        { id: 'desc' },
      ]);
    });

    it('asks for rows after a ranked cursor, including every unranked row', async () => {
      prisma.tasks.findMany.mockResolvedValue([]);
      const cursor = encodeCursor({ rank: '70', created_at: '2026-12-30T09:00:00.000Z', id: 'b' });

      await service.list(USER, { cursor });

      const where = prisma.tasks.findMany.mock.calls[0][0].where;
      expect(where.AND[0].user_id).toBe(USER);
      expect(where.AND[1].OR).toContainEqual({ system_ranking: null });
      expect(where.AND[1].OR).toContainEqual({
        system_ranking: new Prisma.Decimal('70'),
        created_at: { gte: new Date('2026-12-30T09:00:00.000Z'), lt: new Date('2026-12-30T09:00:00.001Z') },
        id: { lt: 'b' },
      });
    });

    it('keeps an unranked cursor inside the unranked tail', async () => {
      prisma.tasks.findMany.mockResolvedValue([]);
      const cursor = encodeCursor({ rank: null, created_at: '2026-12-30T09:00:00.000Z', id: 'b' });

      await service.list(USER, { cursor });

      expect(prisma.tasks.findMany.mock.calls[0][0].where.AND[1]).toEqual({
        OR: [
          { system_ranking: null, created_at: { lt: new Date('2026-12-30T09:00:00.000Z') } },
          {
            system_ranking: null,
            created_at: { gte: new Date('2026-12-30T09:00:00.000Z'), lt: new Date('2026-12-30T09:00:00.001Z') },
            id: { lt: 'b' },
          },
        ],
      });
    });
  });
});
