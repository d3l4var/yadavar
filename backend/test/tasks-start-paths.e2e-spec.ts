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
 * One execution history, whichever path starts the task (issue #177).
 *
 * The list (`POST /tasks/:id/start`), the assist card
 * (`POST /tasks/:id/assist/start`), the agent tool and bulk all go through
 * `transitionLifecycle`, so a task started from the list looks the same to
 * Continue Assist and to `/planning/patterns` as one started from the card.
 * These tests prove it on real PostgreSQL: a race between the two paths leaves
 * exactly one STARTED event, Continue Assist finds the right step for a task
 * started from the list, the pattern counter sees both, and a failed event write
 * rolls the completion back.
 */
describe('Task start paths share one execution history (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let http: any;
  let token = '';
  let userId = '';

  const auth = () => ({ Authorization: `Bearer ${token}` });
  const email = `e2e-start-paths-${Date.now()}@yadavar.test`;

  const createTask = async (title: string) => {
    const res = await request(http).post('/api/v1/tasks').set(auth()).send({ title }).expect(201);
    return res.body.data.id as string;
  };
  const addStep = async (taskId: string, title: string) => {
    const res = await request(http).post(`/api/v1/tasks/${taskId}/progress-steps`).set(auth()).send({ title }).expect(201);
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
      .send({ email, password: 'Passw0rd!123', display_name: 'Start Paths E2E' })
      .expect(201);
    token = res.body.data.access_token;
    userId = res.body.data.user.id;
  });

  afterAll(async () => {
    await app?.close();
  });

  it('records exactly one STARTED when the list and the assist card race on one task', async () => {
    const id = await createTask('مسابقهٔ دو مسیر شروع');

    const [fromList, fromAssist] = await Promise.all([
      request(http).post(`/api/v1/tasks/${id}/start`).set(auth()),
      request(http).post(`/api/v1/tasks/${id}/assist/start`).set(auth()).send({ confirm_micro_start: true }),
    ]);
    for (const response of [fromList, fromAssist]) expect(response.status).toBeLessThan(500);
    // At least one path wins; the other is either an idempotent repeat (201) or a
    // conflict (409) — never a crash and never a second history entry.
    expect([fromList.status, fromAssist.status].some((status) => status === 201)).toBe(true);

    const after = await request(http).get(`/api/v1/tasks/${id}`).set(auth()).expect(200);
    expect(after.body.data.status).toBe('IN_PROGRESS');
    const started = (await eventsFor(id)).filter((event) => event.kind === 'STARTED');
    expect(started).toHaveLength(1);
  });

  it('Continue Assist finds the right step for a task started from the list', async () => {
    const id = await createTask('شروع از فهرست با گام‌ها');
    const first = await addStep(id, 'جمع‌آوری منابع');
    const second = await addStep(id, 'نوشتن پیش‌نویس');
    await request(http).patch(`/api/v1/tasks/${id}/progress-steps/${first}`).set(auth())
      .send({ is_completed: true }).expect(200);

    // The list path records no step — only the STARTED event.
    await request(http).post(`/api/v1/tasks/${id}/start`).set(auth()).expect(201);
    const events = await eventsFor(id);
    expect(events.map((event) => event.kind)).toEqual(['STARTED']);
    expect(events[0].note).toBeNull();

    const resume = await request(http).get(`/api/v1/tasks/${id}/continue-assist`).set(auth()).expect(200);
    expect(resume.body.data.state).toBe('ready');
    expect(resume.body.data.next_action).toMatchObject({
      kind: 'progress_step',
      progress_step_id: second,
      title: 'نوشتن پیش‌نویس',
    });
    expect(resume.body.data.last_completed_step).toBe('جمع‌آوری منابع');
  });

  it('counts a start from either path in /planning/patterns', async () => {
    const before = await request(http).get('/api/v1/planning/patterns').set(auth()).expect(200);
    const beforeSamples = before.body.data.start_delay_minutes.samples as number;

    const viaList = await createTask('شروع از فهرست برای الگو');
    await request(http).post(`/api/v1/tasks/${viaList}/start`).set(auth()).expect(201);

    const viaAssist = await createTask('شروع از کارت برای الگو');
    await request(http).post(`/api/v1/tasks/${viaAssist}/assist/start`).set(auth())
      .send({ confirm_micro_start: true }).expect(201);

    const after = await request(http).get('/api/v1/planning/patterns').set(auth()).expect(200);
    // Both tasks have a STARTED event, so both feed the start-delay samples.
    expect(after.body.data.start_delay_minutes.samples).toBeGreaterThanOrEqual(beforeSamples + 2);
  });

  it('rolls a completion back when the COMPLETED event cannot be written', async () => {
    const id = await createTask('برگشت‌پذیری تکمیل');
    await request(http).post(`/api/v1/tasks/${id}/start`).set(auth()).expect(201);

    // Failure injection at the event insert of complete(): the status must stay
    // IN_PROGRESS and no COMPLETED event may exist.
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
      await expect(tasksService.complete(userId, id, 10)).rejects.toThrow('injected: event insert failed');
    } finally {
      armed = false;
      patchable.$transaction = realTransaction as unknown;
    }

    const after = await request(http).get(`/api/v1/tasks/${id}`).set(auth()).expect(200);
    expect(after.body.data.status).toBe('IN_PROGRESS');
    expect(after.body.data.completed_at).toBeNull();
    expect((await eventsFor(id)).map((event) => event.kind)).toEqual(['STARTED']);

    // The same completion succeeds once the failure is gone.
    const done = await request(http).post(`/api/v1/tasks/${id}/complete`).set(auth()).send({}).expect(201);
    expect(done.body.data.status).toBe('COMPLETED');
    expect((await eventsFor(id)).map((event) => event.kind).sort()).toEqual(['COMPLETED', 'STARTED']);
  });
});
