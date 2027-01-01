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
 * Task lifecycle on a real PostgreSQL.
 *
 * Every status writer goes through `transitionLifecycle`: one guarded write and
 * one execution event per real change. The unit tests pin the mapping and the
 * order with doubles; these tests pin what only the database can prove — that a
 * race resolves to exactly one event, that repeating a request is a no-op
 * instead of a second history row, that the general PATCH cannot move the
 * lifecycle, and that a failure after the write rolls the whole transition back.
 */
describe('Task lifecycle transitions (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let http: any;
  let token = '';
  let userId = '';
  let strangerId = '';

  const auth = () => ({ Authorization: `Bearer ${token}` });
  const email = `e2e-lifecycle-${Date.now()}@yadavar.test`;

  const createTask = async (title: string) => {
    const res = await request(http).post('/api/v1/tasks').set(auth()).send({ title }).expect(201);
    return res.body.data.id as string;
  };
  const eventsFor = (taskId: string) => prisma.task_execution_events.findMany({ where: { task_id: taskId } });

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
      .send({ email, password: 'Passw0rd!123', display_name: 'Lifecycle E2E' })
      .expect(201);
    token = res.body.data.access_token;
    userId = res.body.data.user.id;

    // A second account written straight to the database: `/auth/*` allows ten
    // registrations a minute and the suite already spends most of them.
    const stranger = await prisma.users.create({
      data: { email: `e2e-lifecycle-stranger-${Date.now()}@yadavar.test`, password_hash: 'x' },
    });
    strangerId = stranger.id;
  });

  afterAll(async () => {
    await app?.close();
  });

  it('records one STARTED event for a start and none for the repeat', async () => {
    const id = await createTask('شروع از فهرست اصلی');

    const started = await request(http).post(`/api/v1/tasks/${id}/start`).set(auth()).expect(201);
    expect(started.body.data.status).toBe('IN_PROGRESS');
    await request(http).post(`/api/v1/tasks/${id}/start`).set(auth()).expect(201);

    const events = await eventsFor(id);
    expect(events.map((event) => event.kind)).toEqual(['STARTED']);
  });

  it('starts a SCHEDULED task and refuses to start a canceled or archived one', async () => {
    const id = await createTask('شروع تسک زمان‌بندی‌شده');
    const cals = await request(http).get('/api/v1/calendar/calendars').set(auth()).expect(200);
    let calendarId = Array.isArray(cals.body.data) ? cals.body.data[0]?.id : null;
    if (!calendarId) {
      const created = await request(http).post('/api/v1/calendar/calendars').set(auth())
        .send({ name: `تقویم چرخه ${Date.now()}`, timezone: 'Asia/Tehran' }).expect(201);
      calendarId = created.body.data.id;
    }
    const start = new Date(Date.now() + 3_600_000);
    await request(http).post(`/api/v1/tasks/${id}/schedule`).set(auth())
      .send({
        calendar_id: calendarId,
        start_at: start.toISOString(),
        end_at: new Date(start.getTime() + 1_800_000).toISOString(),
      })
      .expect(201);
    const scheduled = await request(http).get(`/api/v1/tasks/${id}`).set(auth()).expect(200);
    expect(scheduled.body.data.status).toBe('SCHEDULED');

    const started = await request(http).post(`/api/v1/tasks/${id}/start`).set(auth()).expect(201);
    expect(started.body.data.status).toBe('IN_PROGRESS');
    expect((await eventsFor(id)).map((event) => event.kind)).toEqual(['STARTED']);

    for (const status of ['CANCELED', 'ARCHIVED']) {
      const closed = await createTask(`شروع تسک ${status}`);
      await request(http).patch(`/api/v1/tasks/${closed}`).set(auth()).send({ status }).expect(200);
      const refused = await request(http).post(`/api/v1/tasks/${closed}/start`).set(auth()).expect(400);
      expect(refused.body.error.code).toBe('VALIDATION_ERROR');
    }
  });

  it('resolves two racing starts to exactly one STARTED event', async () => {
    const id = await createTask('مسابقهٔ شروع');

    const fire = () => request(http).post(`/api/v1/tasks/${id}/start`).set(auth());
    const [first, second] = await Promise.all([fire(), fire()]);
    for (const response of [first, second]) expect(response.status).toBeLessThan(500);

    const after = await request(http).get(`/api/v1/tasks/${id}`).set(auth()).expect(200);
    expect(after.body.data.status).toBe('IN_PROGRESS');
    const started = (await eventsFor(id)).filter((event) => event.kind === 'STARTED');
    expect(started).toHaveLength(1);
  });

  it('completes once: COMPLETED event with the duration, and a repeat adds nothing', async () => {
    const id = await createTask('تکمیل یک‌بار');
    await request(http).post(`/api/v1/tasks/${id}/start`).set(auth()).expect(201);

    const done = await request(http).post(`/api/v1/tasks/${id}/complete`).set(auth())
      .send({ actual_duration_minutes: 12 }).expect(201);
    expect(done.body.data.status).toBe('COMPLETED');
    expect(done.body.data.completed_at).toBeTruthy();
    expect(done.body.data.actual_duration_minutes).toBe(12);

    await request(http).post(`/api/v1/tasks/${id}/complete`).set(auth()).send({}).expect(201);

    const kinds = (await eventsFor(id)).map((event) => event.kind).sort();
    expect(kinds).toEqual(['COMPLETED', 'STARTED']);
  });

  it('refuses a lifecycle status on the general PATCH and records PAUSED on a reopen', async () => {
    const id = await createTask('محدودیت PATCH');
    await request(http).post(`/api/v1/tasks/${id}/start`).set(auth()).expect(201);

    for (const status of ['IN_PROGRESS', 'COMPLETED', 'SCHEDULED']) {
      const refused = await request(http).patch(`/api/v1/tasks/${id}`).set(auth()).send({ status }).expect(400);
      expect(refused.body.error.code).toBe('VALIDATION_ERROR');
    }
    const unchanged = await request(http).get(`/api/v1/tasks/${id}`).set(auth()).expect(200);
    expect(unchanged.body.data.status).toBe('IN_PROGRESS');

    // READY is allowed: reopening a running task is a pause in the history.
    const reopened = await request(http).patch(`/api/v1/tasks/${id}`).set(auth()).send({ status: 'READY' }).expect(200);
    expect(reopened.body.data.status).toBe('READY');
    // BLOCKED has no dedicated route, so PATCH may set it — and it is recorded.
    const blocked = await request(http).patch(`/api/v1/tasks/${id}`).set(auth()).send({ status: 'BLOCKED' }).expect(200);
    expect(blocked.body.data.status).toBe('BLOCKED');
    const kinds = (await eventsFor(id)).map((event) => event.kind).sort();
    expect(kinds).toEqual(['BLOCKED', 'PAUSED', 'STARTED']);
  });

  it('bulk status counts real changes only, records one event each, and is idempotent', async () => {
    const [a, b] = await Promise.all([createTask('گروهی الف'), createTask('گروهی ب')]);
    const ids = [a, b];

    const first = await request(http).post('/api/v1/tasks/bulk').set(auth())
      .send({ action: 'status', ids, status: 'COMPLETED' }).expect(201);
    expect(first.body.data).toMatchObject({ action: 'status', requested: 2, affected: 2 });

    const second = await request(http).post('/api/v1/tasks/bulk').set(auth())
      .send({ action: 'status', ids, status: 'COMPLETED' }).expect(201);
    expect(second.body.data.affected).toBe(0);

    for (const id of ids) {
      const kinds = (await eventsFor(id)).map((event) => event.kind);
      expect(kinds).toEqual(['COMPLETED']);
    }
  });

  it('refuses a bulk SCHEDULED status: scheduling needs a calendar block', async () => {
    const id = await createTask('زمان‌بندی گروهی');
    const refused = await request(http).post('/api/v1/tasks/bulk').set(auth())
      .send({ action: 'status', ids: [id], status: 'SCHEDULED' }).expect(400);
    expect(refused.body.error.code).toBe('VALIDATION_ERROR');
    const after = await request(http).get(`/api/v1/tasks/${id}`).set(auth()).expect(200);
    expect(after.body.data.status).toBe('INBOX');
    expect(after.body.data.scheduled_slot_id).toBeNull();
    expect(await eventsFor(id)).toHaveLength(0);
  });

  it('never touches a foreign task and records no event for it', async () => {
    const mine = await createTask('مال من');
    const foreign = await prisma.tasks.create({ data: { user_id: strangerId, title: 'کار غریبه' } });

    const res = await request(http).post('/api/v1/tasks/bulk').set(auth())
      .send({ action: 'status', ids: [mine, foreign.id], status: 'COMPLETED' }).expect(201);

    expect(res.body.data).toMatchObject({ requested: 2, affected: 1 });
    expect(await eventsFor(foreign.id)).toHaveLength(0);
    const untouched = await prisma.tasks.findUnique({ where: { id: foreign.id } });
    expect(untouched?.status).toBe('INBOX');
  });

  it('rolls the status change back when the execution event cannot be written', async () => {
    const id = await createTask('برگشت‌پذیری گذار');

    // Failure injection at the transaction boundary: the event insert — the
    // last write of the transition — throws once. The real PostgreSQL
    // transaction must undo the status change; a status that moved without a
    // history row is exactly what this round exists to prevent.
    const tasksService = app.get(TasksService);
    const servicePrisma = (tasksService as unknown as { prisma: PrismaService }).prisma;
    const realTransaction = servicePrisma.$transaction.bind(servicePrisma);
    let armed = true;
    const wrapTxClient = (tx: unknown): unknown =>
      new Proxy(tx as object, {
        get(target, prop) {
          if (prop === 'task_execution_events') {
            const delegate = Reflect.get(target, prop) as Record<string, unknown>;
            return new Proxy(delegate, {
              get(inner, innerProp) {
                if (innerProp === 'create' && armed) {
                  return () => Promise.reject(new Error('injected: event insert failed'));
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
      await expect(tasksService.start(userId, id)).rejects.toThrow('injected: event insert failed');
    } finally {
      armed = false;
      patchable.$transaction = realTransaction as unknown;
    }

    const after = await request(http).get(`/api/v1/tasks/${id}`).set(auth()).expect(200);
    expect(after.body.data.status).toBe('INBOX');
    expect(await eventsFor(id)).toHaveLength(0);

    // The same start succeeds once the failure is gone.
    await request(http).post(`/api/v1/tasks/${id}/start`).set(auth()).expect(201);
    expect((await eventsFor(id)).map((event) => event.kind)).toEqual(['STARTED']);
  });
});
