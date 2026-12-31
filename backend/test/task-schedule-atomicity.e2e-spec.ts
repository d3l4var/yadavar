import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { ResponseInterceptor } from '../src/common/http/response.interceptor';
import { AllExceptionsFilter } from '../src/common/http/all-exceptions.filter';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { TasksService } from '../src/tasks/tasks.service';

// setup-env already resolved DATABASE_URL from TEST_DATABASE_URL (or the local
// test-database fallback); never hardcode credentials here.
const TEST_DB = process.env.TEST_DATABASE_URL ?? (process.env.DATABASE_URL as string);

/**
 * Task ↔ calendar-block atomicity on a real PostgreSQL (issue #178).
 *
 * `schedule` and `unschedule` touch two aggregates — the task and its block —
 * and the link between them (`tasks.scheduled_slot_id` ↔
 * `calendar_entries.source_entity_id`). They now run in one transaction under a
 * row lock on the task. These tests prove what only the database can: a failure
 * at any write leaves no orphan block and no dangling slot, two racing calls
 * converge on one block, and the unique link index is really there.
 */
describe('Task schedule atomicity (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let http: any;
  let token = '';
  let userId = '';
  let calendarId = '';

  const auth = () => ({ Authorization: `Bearer ${token}` });
  const email = `e2e-schedule-${Date.now()}@yadavar.test`;

  const createTask = async (title: string) => {
    const res = await request(http).post('/api/v1/tasks').set(auth()).send({ title }).expect(201);
    return res.body.data.id as string;
  };
  const slot = () => {
    const start = new Date(Date.now() + 3_600_000);
    return { calendar_id: calendarId, start_at: start.toISOString(), end_at: new Date(start.getTime() + 30 * 60_000).toISOString() };
  };
  const schedule = async (id: string) => {
    const result = await request(http).post(`/api/v1/tasks/${id}/schedule`).set(auth()).send(slot()).expect(201);
    return result.body.data.calendar_entry.id as string;
  };
  const liveBlocksFor = (taskId: string) =>
    prisma.calendar_entries.findMany({ where: { source_entity_type: 'TASK', source_entity_id: taskId, deleted_at: null } });

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB;
    process.env.JWT_SECRET = 'e2e-secret-0123456789abcdef0123456789';
    process.env.REDIS_URL = process.env.REDIS_URL ?? 'redis://127.0.0.1:6379';

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api/v1', { exclude: ['health', 'internal/scheduler/tick'] });
    app.useGlobalInterceptors(new ResponseInterceptor());
    app.useGlobalFilters(new AllExceptionsFilter());
    await app.init();
    http = app.getHttpServer();
    prisma = app.get(PrismaService);

    const res = await request(http)
      .post('/api/v1/auth/register')
      .send({ email, password: 'Passw0rd!123', display_name: 'Schedule E2E' })
      .expect(201);
    token = res.body.data.access_token;
    userId = res.body.data.user.id;

    const calendars = await request(http).get('/api/v1/calendar/calendars').set(auth()).expect(200);
    calendarId = calendars.body.data[0].id;
  });

  afterAll(async () => {
    await app?.close();
  });

  it('creates the block, the back-pointer and the slot in one call', async () => {
    const id = await createTask('زمان‌بندی اتمیک');

    const scheduled = await request(http).post(`/api/v1/tasks/${id}/schedule`).set(auth()).send(slot()).expect(201);
    expect(scheduled.body.data.task.status).toBe('SCHEDULED');
    const entryId = scheduled.body.data.calendar_entry.id as string;

    const task = await prisma.tasks.findUnique({ where: { id } });
    expect(task?.scheduled_slot_id).toBe(entryId);
    const entry = await prisma.calendar_entries.findUnique({ where: { id: entryId } });
    expect(entry).toMatchObject({ source_entity_type: 'TASK', source_entity_id: id });
    expect(await liveBlocksFor(id)).toHaveLength(1);
  });

  it('rolls the whole schedule back when the back-pointer write fails', async () => {
    const id = await createTask('برگشت‌پذیری زمان‌بندی');

    // Failure injection at the back-pointer write — the step after the block was
    // created. Without one transaction the block would survive as an orphan.
    const tasksService = app.get(TasksService);
    const servicePrisma = (tasksService as unknown as { prisma: PrismaService }).prisma;
    const realTransaction = servicePrisma.$transaction.bind(servicePrisma);
    let armed = true;
    const wrapTxClient = (tx: unknown): unknown =>
      new Proxy(tx as object, {
        get(target, prop) {
          if (prop === 'calendar_entries') {
            const delegate = Reflect.get(target, prop) as Record<string, unknown>;
            return new Proxy(delegate, {
              get(inner, innerProp) {
                if (innerProp === 'update' && armed) {
                  return () => Promise.reject(new Error('injected: back-pointer failed'));
                }
                const value = Reflect.get(inner, innerProp);
                return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(inner) : value;
              },
            });
          }
          const value = Reflect.get(target, prop);
          return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(target) : value;
        },
      });
    const patchable = servicePrisma as unknown as { $transaction: unknown };
    patchable.$transaction = (fn: (tx: unknown) => unknown, options?: unknown) =>
      realTransaction((tx: unknown) => fn(wrapTxClient(tx)), options as never);

    try {
      await expect(tasksService.schedule(userId, id, slot() as never)).rejects.toThrow('injected: back-pointer failed');
    } finally {
      armed = false;
      patchable.$transaction = realTransaction as unknown;
    }

    // Nothing survived: no block, no slot, status unchanged.
    expect(await liveBlocksFor(id)).toHaveLength(0);
    const task = await prisma.tasks.findUnique({ where: { id } });
    expect(task?.scheduled_slot_id).toBeNull();
    expect(task?.status).toBe('INBOX');

    // The same schedule succeeds once the failure is gone.
    const retried = await request(http).post(`/api/v1/tasks/${id}/schedule`).set(auth()).send(slot()).expect(201);
    expect(retried.body.data.task.status).toBe('SCHEDULED');
    expect(await liveBlocksFor(id)).toHaveLength(1);
  });

  it('rolls the whole unschedule back when the last write fails', async () => {
    const id = await createTask('برگشت‌پذیری لغو زمان‌بندی');
    const scheduled = await request(http).post(`/api/v1/tasks/${id}/schedule`).set(auth()).send(slot()).expect(201);
    const entryId = scheduled.body.data.calendar_entry.id as string;

    // Failure injection at the schedule_history write — the last write of the
    // unschedule transaction. The block must still be live and the slot intact.
    const tasksService = app.get(TasksService);
    const servicePrisma = (tasksService as unknown as { prisma: PrismaService }).prisma;
    const realTransaction = servicePrisma.$transaction.bind(servicePrisma);
    let armed = true;
    const wrapTxClient = (tx: unknown): unknown =>
      new Proxy(tx as object, {
        get(target, prop) {
          if (prop === 'schedule_history') {
            const delegate = Reflect.get(target, prop) as Record<string, unknown>;
            return new Proxy(delegate, {
              get(inner, innerProp) {
                if (innerProp === 'create' && armed) {
                  return () => Promise.reject(new Error('injected: history failed'));
                }
                const value = Reflect.get(inner, innerProp);
                return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(inner) : value;
              },
            });
          }
          const value = Reflect.get(target, prop);
          return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(target) : value;
        },
      });
    const patchable = servicePrisma as unknown as { $transaction: unknown };
    patchable.$transaction = (fn: (tx: unknown) => unknown, options?: unknown) =>
      realTransaction((tx: unknown) => fn(wrapTxClient(tx)), options as never);

    try {
      await expect(tasksService.unschedule(userId, id)).rejects.toThrow('injected: history failed');
    } finally {
      armed = false;
      patchable.$transaction = realTransaction as unknown;
    }

    const entry = await prisma.calendar_entries.findUnique({ where: { id: entryId } });
    expect(entry?.deleted_at).toBeNull();
    const task = await prisma.tasks.findUnique({ where: { id } });
    expect(task?.scheduled_slot_id).toBe(entryId);
    expect(task?.status).toBe('SCHEDULED');

    // The unschedule succeeds once the failure is gone.
    const cleared = await request(http).delete(`/api/v1/tasks/${id}/schedule`).set(auth()).expect(200);
    expect(cleared.body.data.scheduled_slot_id).toBeNull();
    expect(cleared.body.data.status).toBe('READY');
    expect(await liveBlocksFor(id)).toHaveLength(0);
  });

  it('resolves two racing schedules to exactly one live block', async () => {
    const id = await createTask('مسابقهٔ زمان‌بندی');

    const fire = () => request(http).post(`/api/v1/tasks/${id}/schedule`).set(auth()).send(slot());
    const [first, second] = await Promise.all([fire(), fire()]);
    for (const response of [first, second]) expect(response.status).toBeLessThan(500);

    const blocks = await liveBlocksFor(id);
    expect(blocks).toHaveLength(1);
    const task = await prisma.tasks.findUnique({ where: { id } });
    expect(task?.scheduled_slot_id).toBe(blocks[0].id);
    expect(task?.status).toBe('SCHEDULED');
  });

  it('resolves a racing schedule and unschedule to a consistent state', async () => {
    const id = await createTask('مسابقهٔ زمان‌بندی و لغو');
    await request(http).post(`/api/v1/tasks/${id}/schedule`).set(auth()).send(slot()).expect(201);

    const [scheduled, cleared] = await Promise.all([
      request(http).post(`/api/v1/tasks/${id}/schedule`).set(auth()).send(slot()),
      request(http).delete(`/api/v1/tasks/${id}/schedule`).set(auth()),
    ]);
    for (const response of [scheduled, cleared]) expect(response.status).toBeLessThan(500);

    // Whatever the order, the two aggregates agree: either one live block the
    // task points at, or no block and no slot — never a dangling reference.
    const task = await prisma.tasks.findUnique({ where: { id } });
    const blocks = await liveBlocksFor(id);
    if (task?.scheduled_slot_id) {
      expect(blocks.map((block) => block.id)).toEqual([task.scheduled_slot_id]);
    } else {
      expect(blocks).toHaveLength(0);
    }
  });

  it('rejects a second live block claiming the same task (unique link index)', async () => {
    const id = await createTask('قید یگانگی پیوند');
    const scheduled = await request(http).post(`/api/v1/tasks/${id}/schedule`).set(auth()).send(slot()).expect(201);
    const entryId = scheduled.body.data.calendar_entry.id as string;

    // A second live entry with the same (TASK, task.id) pair is the shape the old
    // two-statement schedule could produce; the partial unique index refuses it.
    await expect(
      prisma.calendar_entries.create({
        data: {
          calendar_id: calendarId,
          entry_type: 'FLEXIBLE_ACTIVITY',
          title: 'تکراری',
          start_at: new Date(),
          end_at: new Date(Date.now() + 60_000),
          source_entity_type: 'TASK',
          source_entity_id: id,
        },
      }),
    ).rejects.toMatchObject({ code: 'P2002' });

    // A soft-deleted block does not compete: the index is partial.
    await prisma.calendar_entries.update({ where: { id: entryId }, data: { deleted_at: new Date() } });
    const replacement = await prisma.calendar_entries.create({
      data: {
        calendar_id: calendarId,
        entry_type: 'FLEXIBLE_ACTIVITY',
        title: 'جانشین',
        start_at: new Date(),
        end_at: new Date(Date.now() + 60_000),
        source_entity_type: 'TASK',
        source_entity_id: id,
      },
    });
    expect(replacement.id).toBeTruthy();
  });

  it('deletes a task-owned block with history in the same transaction', async () => {
    const id = await createTask('حذف بلوک اختصاصی');
    const entryId = await schedule(id);

    await request(http).delete(`/api/v1/tasks/${id}`).set(auth()).expect(200);

    const task = await prisma.tasks.findUnique({ where: { id } });
    const entry = await prisma.calendar_entries.findUnique({ where: { id: entryId } });
    expect(task?.deleted_at).not.toBeNull();
    expect(task?.scheduled_slot_id).toBeNull();
    expect(entry?.deleted_at).not.toBeNull();
    const history = await prisma.schedule_history.findMany({ where: { calendar_entry_id: entryId } });
    expect(history.filter((row) => row.action === 'DELETE')).toHaveLength(1);
  });

  it('preserves a task-owned block as shared while another active task references it', async () => {
    const ownerId = await createTask('مالک بلوک');
    const entryId = await schedule(ownerId);
    const survivorId = await createTask('استفاده‌کنندهٔ دیگر');
    await prisma.tasks.update({
      where: { id: survivorId },
      data: { scheduled_slot_id: entryId, status: 'SCHEDULED' },
    });

    await request(http).delete(`/api/v1/tasks/${ownerId}`).set(auth()).expect(200);

    const owner = await prisma.tasks.findUnique({ where: { id: ownerId } });
    const survivor = await prisma.tasks.findUnique({ where: { id: survivorId } });
    const entry = await prisma.calendar_entries.findUnique({ where: { id: entryId } });
    expect(owner?.deleted_at).not.toBeNull();
    expect(owner?.scheduled_slot_id).toBeNull();
    expect(survivor?.deleted_at).toBeNull();
    expect(survivor?.scheduled_slot_id).toBe(entryId);
    expect(survivor?.status).toBe('SCHEDULED');
    expect(entry?.deleted_at).toBeNull();
    expect(entry?.source_entity_type).toBeNull();
    expect(entry?.source_entity_id).toBeNull();
  });

  it('deletes bulk tasks and their owned blocks but does not touch foreign tasks', async () => {
    const firstId = await createTask('حذف گروهی اول');
    const secondId = await createTask('حذف گروهی دوم');
    const firstEntryId = await schedule(firstId);
    const secondEntryId = await schedule(secondId);
    const foreign = await prisma.users.create({
      data: { email: `e2e-schedule-foreign-${Date.now()}@yadavar.test`, password_hash: 'x' },
    });
    const foreignTask = await prisma.tasks.create({ data: { user_id: foreign.id, title: 'وظیفهٔ بیگانه' } });

    const result = await request(http).post('/api/v1/tasks/bulk').set(auth())
      .send({ action: 'delete', ids: [firstId, secondId, foreignTask.id] }).expect(201);
    expect(result.body.data).toMatchObject({ action: 'delete', requested: 3, affected: 2 });

    const [first, second, untouched, firstEntry, secondEntry] = await Promise.all([
      prisma.tasks.findUnique({ where: { id: firstId } }),
      prisma.tasks.findUnique({ where: { id: secondId } }),
      prisma.tasks.findUnique({ where: { id: foreignTask.id } }),
      prisma.calendar_entries.findUnique({ where: { id: firstEntryId } }),
      prisma.calendar_entries.findUnique({ where: { id: secondEntryId } }),
    ]);
    expect(first?.deleted_at).not.toBeNull();
    expect(second?.deleted_at).not.toBeNull();
    expect(first?.scheduled_slot_id).toBeNull();
    expect(second?.scheduled_slot_id).toBeNull();
    expect(firstEntry?.deleted_at).not.toBeNull();
    expect(secondEntry?.deleted_at).not.toBeNull();
    expect(untouched?.deleted_at).toBeNull();
    await prisma.users.delete({ where: { id: foreign.id } });
  });

  it('rolls task and block deletion back when schedule history cannot be written', async () => {
    const id = await createTask('برگشت حذف');
    const entryId = await schedule(id);
    const tasksService = app.get(TasksService);
    const servicePrisma = (tasksService as unknown as { prisma: PrismaService }).prisma;
    const realTransaction = servicePrisma.$transaction.bind(servicePrisma);
    const wrapTxClient = (tx: unknown): unknown => new Proxy(tx as object, {
      get(target, prop) {
        if (prop === 'schedule_history') {
          const delegate = Reflect.get(target, prop) as Record<string, unknown>;
          return new Proxy(delegate, {
            get(inner, innerProp) {
              if (innerProp === 'create') return () => Promise.reject(new Error('injected: delete history failed'));
              const value = Reflect.get(inner, innerProp);
              return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(inner) : value;
            },
          });
        }
        const value = Reflect.get(target, prop);
        return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(target) : value;
      },
    });
    const patchable = servicePrisma as unknown as { $transaction: unknown };
    patchable.$transaction = (fn: (tx: unknown) => unknown, options?: unknown) =>
      realTransaction((tx: unknown) => fn(wrapTxClient(tx)), options as never);

    try {
      await expect(tasksService.remove(userId, id)).rejects.toThrow('injected: delete history failed');
    } finally {
      patchable.$transaction = realTransaction as unknown;
    }

    const [taskAfterFailure, entryAfterFailure] = await Promise.all([
      prisma.tasks.findUnique({ where: { id } }),
      prisma.calendar_entries.findUnique({ where: { id: entryId } }),
    ]);
    expect(taskAfterFailure?.deleted_at).toBeNull();
    expect(taskAfterFailure?.scheduled_slot_id).toBe(entryId);
    expect(entryAfterFailure?.deleted_at).toBeNull();

    await request(http).delete(`/api/v1/tasks/${id}`).set(auth()).expect(200);
    const retry = await prisma.tasks.findUnique({ where: { id } });
    expect(retry?.deleted_at).not.toBeNull();
  });

  it('turns a previous task-owned block into a regular block when attaching elsewhere', async () => {
    const id = await createTask('انتقال به بلوک دیگر');
    const oldEntryId = await schedule(id);
    const start = new Date(Date.now() + 4 * 3_600_000);
    const created = await request(http).post('/api/v1/calendar/entries').set(auth()).send({
      calendar_id: calendarId,
      entry_type: 'FLEXIBLE_ACTIVITY',
      title: 'بلوک مقصد',
      start_at: start.toISOString(),
      end_at: new Date(start.getTime() + 30 * 60_000).toISOString(),
    }).expect(201);
    const targetId = created.body.data.id as string;

    await request(http).post(`/api/v1/calendar/entries/${targetId}/attach`).set(auth())
      .send({ entity_type: 'TASK', entity_id: id }).expect(201);

    const [task, oldEntry] = await Promise.all([
      prisma.tasks.findUnique({ where: { id } }),
      prisma.calendar_entries.findUnique({ where: { id: oldEntryId } }),
    ]);
    expect(task?.scheduled_slot_id).toBe(targetId);
    expect(oldEntry?.deleted_at).toBeNull();
    expect(oldEntry?.source_entity_type).toBeNull();
    expect(oldEntry?.source_entity_id).toBeNull();
  });

  it('detaches a scheduled task without deleting its calendar block', async () => {
    const id = await createTask('جدا کردن از بلوک');
    const entryId = await schedule(id);

    await request(http).delete(`/api/v1/calendar/entries/${entryId}/attach`)
      .query({ entity_type: 'TASK', entity_id: id }).set(auth()).expect(200);

    const [task, entry] = await Promise.all([
      prisma.tasks.findUnique({ where: { id } }),
      prisma.calendar_entries.findUnique({ where: { id: entryId } }),
    ]);
    expect(task?.scheduled_slot_id).toBeNull();
    expect(task?.status).toBe('READY');
    expect(entry?.deleted_at).toBeNull();
    expect(entry?.source_entity_type).toBeNull();
    expect(entry?.source_entity_id).toBeNull();
  });

  it('serializes attach against deletion so no task points at a deleted block', async () => {
    const ownerId = await createTask('مالک در مسابقه');
    const entryId = await schedule(ownerId);
    const joiningId = await createTask('عضو در مسابقه');

    const [deleted, attached] = await Promise.all([
      request(http).delete(`/api/v1/tasks/${ownerId}`).set(auth()),
      request(http).post(`/api/v1/calendar/entries/${entryId}/attach`).set(auth())
        .send({ entity_type: 'TASK', entity_id: joiningId }),
    ]);
    expect(deleted.status).toBe(200);
    expect(attached.status).toBeLessThan(500);

    const [joining, entry] = await Promise.all([
      prisma.tasks.findUnique({ where: { id: joiningId } }),
      prisma.calendar_entries.findUnique({ where: { id: entryId } }),
    ]);
    if (joining?.scheduled_slot_id === entryId) {
      expect(entry?.deleted_at).toBeNull();
      expect(entry?.source_entity_type).toBeNull();
      expect(entry?.source_entity_id).toBeNull();
    } else {
      expect(joining?.scheduled_slot_id).toBeNull();
      expect(entry?.deleted_at).not.toBeNull();
    }
  });

  it('cleans an owned orphan block even when the task slot back-reference is missing', async () => {
    const id = await createTask('مالک با پیوند ناقص');
    const entryId = await schedule(id);
    await prisma.tasks.update({ where: { id }, data: { scheduled_slot_id: null } });

    await request(http).delete(`/api/v1/tasks/${id}`).set(auth()).expect(200);

    const entry = await prisma.calendar_entries.findUnique({ where: { id: entryId } });
    expect(entry?.deleted_at).not.toBeNull();
    const history = await prisma.schedule_history.findMany({ where: { calendar_entry_id: entryId } });
    expect(history.filter((row) => row.action === 'DELETE')).toHaveLength(1);
  });
});
