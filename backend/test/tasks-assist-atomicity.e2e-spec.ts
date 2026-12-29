import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { ResponseInterceptor } from '../src/common/http/response.interceptor';
import { AllExceptionsFilter } from '../src/common/http/all-exceptions.filter';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { TasksService } from '../src/tasks/tasks.service';

const TEST_DB = process.env.TEST_DATABASE_URL ?? 'postgresql://yadavar:yadavar_dev_pw@127.0.0.1:5432/yadavar_test';

/**
 * F08 — assist start atomicity on a real PostgreSQL.
 *
 * Start-from-assist makes three writes that must stand or fall together: the
 * optional micro-start step, the status transition and the execution event.
 * The unit tests pin the ordering and the event-after-commit rule with doubles;
 * these two tests pin the part only a real database can prove — that a failure
 * after the first writes leaves no half-started state behind, and that two
 * racing starts converge on exactly one micro-start step.
 */
describe('Task assist atomicity (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let http: any;
  let token = '';
  let userId = '';

  const auth = () => ({ Authorization: `Bearer ${token}` });
  const email = `e2e-assist-${Date.now()}@yadavar.test`;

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
      .send({ email, password: 'Passw0rd!123', display_name: 'Assist E2E' })
      .expect(201);
    token = res.body.data.access_token;
    userId = res.body.data.user.id;
  });

  afterAll(async () => {
    await app?.close();
  });

  it('rolls back the micro-start, the status transition and the execution event together when a write fails', async () => {
    const created = await request(http).post('/api/v1/tasks').set(auth()).send({ title: 'برگشت‌پذیری استارت کمکی' }).expect(201);
    const id = created.body.data.id;

    // Failure injection at the transaction boundary: the execution-event
    // insert — the third of the three writes — throws once. The real
    // PostgreSQL transaction must undo the micro-start step and the status
    // transition made before it; a partial start would break every recovery
    // flow built on top of the execution history.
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
      await expect(
        tasksService.startFromAssist(userId, id, { confirm_micro_start: true }),
      ).rejects.toThrow('injected: event insert failed');
    } finally {
      armed = false;
      patchable.$transaction = realTransaction as unknown;
    }

    // Nothing survived: no step, no status move, no execution event.
    const after = await request(http).get(`/api/v1/tasks/${id}`).set(auth()).expect(200);
    expect(after.body.data.status).toBe('INBOX');
    expect(after.body.data.progress_steps).toHaveLength(0);
    expect(await prisma.task_execution_events.findMany({ where: { task_id: id } })).toHaveLength(0);

    // The same start succeeds once the failure is gone.
    const retried = await request(http).post(`/api/v1/tasks/${id}/assist/start`).set(auth())
      .send({ confirm_micro_start: true }).expect(201);
    expect(retried.body.data.task.status).toBe('IN_PROGRESS');
    expect(retried.body.data.task.progress_steps).toHaveLength(1);
  });

  it('never creates two micro-start steps when two starts race', async () => {
    const created = await request(http).post('/api/v1/tasks').set(auth()).send({ title: 'مسابقهٔ شروع کمکی' }).expect(201);
    const id = created.body.data.id;

    const fire = () => request(http).post(`/api/v1/tasks/${id}/assist/start`).set(auth()).send({ confirm_micro_start: true });
    const [first, second] = await Promise.all([fire(), fire()]);

    // A race is resolved, never crashed: one of 201 (winner), 400 (the
    // suggestion was already materialised) or 409 (guarded transition lost).
    for (const response of [first, second]) expect(response.status).toBeLessThan(500);

    const after = await request(http).get(`/api/v1/tasks/${id}`).set(auth()).expect(200);
    expect(after.body.data.status).toBe('IN_PROGRESS');
    // Exactly one micro-start step, no matter how the interleaving went.
    expect(after.body.data.progress_steps).toHaveLength(1);
    const started = await prisma.task_execution_events.findMany({ where: { task_id: id, kind: 'STARTED' } });
    expect(started).toHaveLength(1);
  });
});
