import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { ResponseInterceptor } from '../src/common/http/response.interceptor';
import { AllExceptionsFilter } from '../src/common/http/all-exceptions.filter';
import { PrismaService } from '../src/common/prisma/prisma.service';

/**
 * AI-011 — the planning feedback loop on a real PostgreSQL.
 *
 * Feedback used to be written and never read. Three NO_TIME rejections in the
 * window are a pattern: the summary reports the shift, the stored operator
 * weights stay untouched, and the adapted weights still sum to 1.
 */
describe('Ranking feedback loop (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let http: any;
  let token = '';

  const auth = () => ({ Authorization: `Bearer ${token}` });
  const email = `e2e-feedback-${Date.now()}@yadavar.test`;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalInterceptors(new ResponseInterceptor());
    app.useGlobalFilters(new AllExceptionsFilter());
    await app.init();
    http = app.getHttpServer();
    prisma = app.get(PrismaService);

    const reg = await request(http)
      .post('/api/v1/auth/register')
      .send({ email, password: 'Passw0rd!123', display_name: 'Feedback', timezone: 'Asia/Tehran' })
      .expect(201);
    token = reg.body.data.access_token;
  });

  afterAll(async () => {
    await prisma.users.deleteMany({ where: { email } });
    await app.close();
  });

  it('turns repeated NO_TIME rejections into a bounded, reported weight shift', async () => {
    const ids: string[] = [];
    for (const title of ['کار اول', 'کار دوم', 'کار سوم']) {
      const created = await request(http)
        .post('/api/v1/tasks')
        .set(auth())
        .send({ title, estimated_duration_minutes: 30 })
        .expect(201);
      ids.push(created.body.data.id as string);
    }

    // No feedback yet: the stored weights are used as they are.
    const before = await request(http).get('/api/v1/ranking/feedback/summary').set(auth()).expect(200);
    expect(before.body.data.stats.total).toBe(0);
    expect(before.body.data.adaptive.applied).toBe(false);
    expect(before.body.data.adaptive.reason).toBe('not_enough_feedback');

    const snapshot = await request(http).get('/api/v1/tasks/next-actions?snapshot=true').set(auth()).expect(200);
    const snapshotId = snapshot.body.data.snapshot_id as string;
    expect(snapshotId).toBeTruthy();

    for (const taskId of ids) {
      await request(http)
        .post('/api/v1/ranking/feedback')
        .set(auth())
        .send({
          snapshot_id: snapshotId,
          task_id: taskId,
          action: 'REJECT',
          reason: 'NO_TIME',
          idempotency_key: randomUUID(),
        })
        .expect(201);
    }

    const after = await request(http).get('/api/v1/ranking/feedback/summary').set(auth()).expect(200);
    const data = after.body.data;
    expect(data.window_days).toBe(30);
    expect(data.stats).toEqual({ total: 3, accepted: 0, rejected: 3, reasons: { NO_TIME: 3 } });
    expect(data.adaptive.applied).toBe(true);
    expect(data.adaptive.reason).toBe('feedback_adapted');
    expect(data.adaptive.adjustments).toEqual({ c: 0.03 });
    expect(data.adaptive.weights.c).toBeGreaterThan(data.stored_weights.c);
    expect(data.adaptive.weights).not.toEqual(data.stored_weights);
    const sum = Object.values(data.adaptive.weights as Record<string, number>).reduce((total, value) => total + value, 0);
    expect(Math.abs(sum - 1)).toBeLessThan(1e-9);

    // Ranking still works with the adapted weights in place.
    const next = await request(http).get('/api/v1/tasks/next-actions').set(auth()).expect(200);
    expect((next.body.data.next_actions as unknown[]).length).toBeGreaterThan(0);
  });
});
