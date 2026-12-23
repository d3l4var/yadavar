import { FollowupService } from './followup.service';

/**
 * Detail follow-ups: the sweep remembers gaps, the list re-checks the live
 * entity, and answers apply through the entity's own service.
 */
describe('FollowupService', () => {
  const USER = '11111111-1111-4111-8111-111111111111';
  const TASK = '22222222-2222-4222-8222-222222222222';

  let prisma: Record<string, jest.Mock | Record<string, jest.Mock>>;
  let tasks: { update: jest.Mock };
  let notes: { update: jest.Mock };
  let calendar: { updateEntry: jest.Mock };
  let service: FollowupService;

  const taskRow = (overrides: Record<string, unknown> = {}) => ({
    id: TASK,
    user_id: USER,
    due_date: null,
    scheduled_slot_id: null,
    estimated_duration_minutes: null,
    energy_level: null,
    user_priority: null,
    context: null,
    ...overrides,
  });

  beforeEach(() => {
    const gaps = {
      findMany: jest.fn(async () => []),
      create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => ({ id: 'gap-1', ...data })),
      findFirst: jest.fn(async () => null),
      update: jest.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => ({ id: where.id, ...data })),
    };
    prisma = {
      tasks: {
        findMany: jest.fn(async () => [taskRow()]),
        findFirst: jest.fn(async () => taskRow()),
        update: jest.fn(),
      },
      notes: { findMany: jest.fn(async () => []), findFirst: jest.fn(async () => null), update: jest.fn() },
      calendar_entries: { findMany: jest.fn(async () => []), findFirst: jest.fn(async () => null) },
      note_folders: { findMany: jest.fn(async () => []) },
      activity_detail_gaps: gaps,
      notifications: {
        create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => ({ id: 'n-1', ...data })),
        updateMany: jest.fn(async () => ({ count: 1 })),
      },
      $queryRaw: jest.fn(async () => []),
    };
    tasks = { update: jest.fn(async () => ({})) };
    notes = { update: jest.fn(async () => ({})) };
    calendar = { updateEntry: jest.fn(async () => ({})) };
    service = new FollowupService(
      prisma as never,
      tasks as never,
      notes as never,
      calendar as never,
    );
  });

  it('sweep records the bare task gaps and drops one DETAIL_REQUEST notification each', async () => {
    const report = await service.sweep();

    expect(report).toEqual({ entities: 1, created: 3, notifications: 3 });
    const gaps = prisma.activity_detail_gaps as Record<string, jest.Mock>;
    expect(gaps.create).toHaveBeenCalledTimes(3);
    expect(gaps.create.mock.calls.map((call) => call[0].data.field)).toEqual(['when', 'duration', 'energy']);
    const notifications = prisma.notifications as Record<string, jest.Mock>;
    expect(notifications.create).toHaveBeenCalledTimes(3);
    expect(notifications.create.mock.calls[0][0].data).toMatchObject({
      notification_type: 'DETAIL_REQUEST',
      entity_type: 'ACTIVITY_GAP',
      status: 'SENT',
    });
  });

  it('sweep skips a field that already has a gap row (asked once)', async () => {
    const gaps = prisma.activity_detail_gaps as Record<string, jest.Mock>;
    gaps.findMany.mockResolvedValue([{ field: 'when' }]);

    const report = await service.sweep();

    expect(report.created).toBe(2);
    expect(gaps.create.mock.calls.map((call) => call[0].data.field)).toEqual(['duration', 'energy']);
  });

  it('sweep keeps a per-user budget (5 per sweep)', async () => {
    const tasksFindMany = (prisma.tasks as Record<string, jest.Mock>).findMany;
    tasksFindMany.mockResolvedValue([
      taskRow({ id: 't1' }),
      taskRow({ id: 't2' }),
      taskRow({ id: 't3' }),
    ]);

    const report = await service.sweep();

    expect(report.created).toBe(5);
  });

  it('list re-checks the live entity and settles gaps whose detail was filled elsewhere', async () => {
    const gaps = prisma.activity_detail_gaps as Record<string, jest.Mock>;
    (prisma.$queryRaw as jest.Mock).mockResolvedValue([
      { id: 'gap-when', entity_type: 'TASK', entity_id: TASK, field: 'when', question_key: 'agent.gapWhen', source: 'SWEEP', asked_at: new Date(), entity_title: 'کار' },
      { id: 'gap-duration', entity_type: 'TASK', entity_id: TASK, field: 'duration', question_key: 'agent.gapDuration', source: 'SWEEP', asked_at: new Date(), entity_title: 'کار' },
    ]);
    // The task has a duration now but still no due date / block.
    (prisma.tasks as Record<string, jest.Mock>).findFirst.mockResolvedValue(
      taskRow({ estimated_duration_minutes: 30 }),
    );

    const list = await service.list(USER);

    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ id: 'gap-when', field: 'when', kind: 'date', entity_title: 'کار' });
    expect(gaps.update).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'gap-duration' }, data: expect.objectContaining({ status: 'ANSWERED' }) }),
    );
    // The bell must not keep the question card: its notification is closed too.
    expect((prisma.notifications as Record<string, jest.Mock>).updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ entity_id: 'gap-duration' }),
        data: expect.objectContaining({ status: 'READ' }),
      }),
    );
  });

  it('list dismisses the gap and its notification when the entity is gone', async () => {
    const gaps = prisma.activity_detail_gaps as Record<string, jest.Mock>;
    (prisma.$queryRaw as jest.Mock).mockResolvedValue([
      { id: 'gap-gone', entity_type: 'TASK', entity_id: TASK, field: 'when', question_key: 'agent.gapWhen', source: 'SWEEP', asked_at: new Date(), entity_title: null },
    ]);
    (prisma.tasks as Record<string, jest.Mock>).findFirst.mockResolvedValue(null);

    const list = await service.list(USER);

    expect(list).toEqual([]);
    expect(gaps.update).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'gap-gone' }, data: expect.objectContaining({ status: 'DISMISSED' }) }),
    );
    expect((prisma.notifications as Record<string, jest.Mock>).updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ status: 'DISMISSED' }) }),
    );
  });

  it('list expires a stale gap and its notification after 14 days', async () => {
    const gaps = prisma.activity_detail_gaps as Record<string, jest.Mock>;
    (prisma.$queryRaw as jest.Mock).mockResolvedValue([
      {
        id: 'gap-stale',
        entity_type: 'TASK',
        entity_id: TASK,
        field: 'when',
        question_key: 'agent.gapWhen',
        source: 'SWEEP',
        asked_at: new Date(Date.now() - 15 * 86_400_000),
        entity_title: 'کار',
      },
    ]);

    const list = await service.list(USER);

    expect(list).toEqual([]);
    expect(gaps.update).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'gap-stale' }, data: expect.objectContaining({ status: 'DISMISSED' }) }),
    );
    expect((prisma.notifications as Record<string, jest.Mock>).updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ status: 'DISMISSED' }) }),
    );
  });

  it('list maps a folder gap to the user folders as options', async () => {
    (prisma.$queryRaw as jest.Mock).mockResolvedValue([
      { id: 'gap-folder', entity_type: 'NOTE', entity_id: '33333333-3333-4333-8333-333333333333', field: 'folder', question_key: 'agent.gapFolder', source: 'SWEEP', asked_at: new Date(), entity_title: 'یادداشت' },
    ]);
    (prisma.notes as Record<string, jest.Mock>).findFirst.mockResolvedValue({ title: null, folder_id: null });
    (prisma.note_folders as Record<string, jest.Mock>).findMany.mockResolvedValue([{ id: 'folder-1', name: 'کار' }]);

    const list = await service.list(USER);

    expect(list[0]).toMatchObject({ field: 'folder', kind: 'folder', options: [{ value: 'folder-1', label: 'کار' }] });
  });

  it('answer applies the value through the task service and settles the gap', async () => {
    const gaps = prisma.activity_detail_gaps as Record<string, jest.Mock>;
    gaps.findFirst.mockResolvedValue({ id: 'gap-1', entity_type: 'TASK', entity_id: TASK, field: 'duration', status: 'OPEN' });

    const result = await service.answer(USER, 'gap-1', 45);

    expect(tasks.update).toHaveBeenCalledWith(USER, TASK, { estimated_duration_minutes: 45 });
    expect(result).toMatchObject({ id: 'gap-1', status: 'ANSWERED', field: 'duration', entity_id: TASK });
    expect((prisma.notifications as Record<string, jest.Mock>).updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ status: 'READ' }) }),
    );
    expect(gaps.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: 'ANSWERED' }) }));
  });

  it('answer "when" parses the ISO date into due_date, and a bad value changes nothing', async () => {
    const gaps = prisma.activity_detail_gaps as Record<string, jest.Mock>;
    gaps.findFirst.mockResolvedValue({ id: 'gap-1', entity_type: 'TASK', entity_id: TASK, field: 'when', status: 'OPEN' });

    await service.answer(USER, 'gap-1', '2026-12-24T09:00:00.000Z');
    expect(tasks.update).toHaveBeenCalledWith(USER, TASK, { due_date: new Date('2026-12-24T09:00:00.000Z') });

    tasks.update.mockClear();
    gaps.update.mockClear();
    await expect(service.answer(USER, 'gap-1', 'not a date')).rejects.toMatchObject({ status: 400 });
    expect(tasks.update).not.toHaveBeenCalled();
    expect(gaps.update).not.toHaveBeenCalled();
  });

  it('answer rejects a closed gap (not found) and an unknown energy value', async () => {
    const gaps = prisma.activity_detail_gaps as Record<string, jest.Mock>;
    gaps.findFirst.mockResolvedValue(null);
    await expect(service.answer(USER, 'gap-x', 'LOW')).rejects.toMatchObject({ status: 404 });

    gaps.findFirst.mockResolvedValue({ id: 'gap-e', entity_type: 'TASK', entity_id: TASK, field: 'energy', status: 'OPEN' });
    await expect(service.answer(USER, 'gap-e', 'EXTREME')).rejects.toMatchObject({ status: 400 });
    await service.answer(USER, 'gap-e', 'high');
    expect(tasks.update).toHaveBeenCalledWith(USER, TASK, { energy_level: 'HIGH' });
  });

  it('dismiss is final for the field and closes the notification', async () => {
    const gaps = prisma.activity_detail_gaps as Record<string, jest.Mock>;
    gaps.findFirst.mockResolvedValue({ id: 'gap-1', entity_type: 'TASK', entity_id: TASK, field: 'energy', status: 'OPEN' });

    const result = await service.dismiss(USER, 'gap-1');

    expect(result).toMatchObject({ id: 'gap-1', status: 'DISMISSED' });
    expect(gaps.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: 'DISMISSED' }) }));
    expect((prisma.notifications as Record<string, jest.Mock>).updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ status: 'DISMISSED' }) }),
    );
  });

  it('recordCreated records the top two remaining details of a fresh task as source CHAT, with notifications', async () => {
    const gaps = prisma.activity_detail_gaps as Record<string, jest.Mock>;
    gaps.findFirst.mockResolvedValue(null);
    (prisma.tasks as Record<string, jest.Mock>).findFirst.mockResolvedValue(
      taskRow({ due_date: new Date('2026-12-24T09:00:00.000Z') }),
    );

    const created = await service.recordCreated(USER, 'TASK', TASK);

    expect(created).toBe(2);
    expect(gaps.create.mock.calls.map((call) => call[0].data)).toEqual([
      expect.objectContaining({ field: 'duration', source: 'CHAT', status: 'OPEN', question_key: 'agent.gapDuration' }),
      expect.objectContaining({ field: 'energy', source: 'CHAT', status: 'OPEN', question_key: 'agent.gapEnergy' }),
    ]);
    expect((prisma.notifications as Record<string, jest.Mock>).create).toHaveBeenCalledTimes(2);
  });

  it('recordCreated does not duplicate a gap that already exists', async () => {
    const gaps = prisma.activity_detail_gaps as Record<string, jest.Mock>;
    gaps.findFirst.mockResolvedValue({ id: 'gap-old' });
    (prisma.tasks as Record<string, jest.Mock>).findFirst.mockResolvedValue(taskRow());

    const created = await service.recordCreated(USER, 'TASK', TASK);

    expect(created).toBe(0);
    expect(gaps.create).not.toHaveBeenCalled();
  });
});
