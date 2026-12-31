import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { ResponseInterceptor } from '../src/common/http/response.interceptor';
import { AllExceptionsFilter } from '../src/common/http/all-exceptions.filter';
import { PrismaService } from '../src/common/prisma/prisma.service';

/**
 * C-008 — compare plans on a real PostgreSQL.
 *
 * One snapshot of the day (free windows from the working-hours rule, the ranked
 * ready tasks, the learned estimates) is shaped by each requested method and
 * returned side by side; nothing is written. The shaping itself is pinned by
 * compare.spec.ts — this pins the wiring: the requested methods come back in
 * order, a profile with no methods compares all six, and every method reports
 * its own count/minutes/skipped.
 */
describe('Plan comparison (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let http: any;
  let token = '';

  const auth = () => ({ Authorization: `Bearer ${token}` });
  const email = `e2e-compare-${Date.now()}@yadavar.test`;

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
      .send({ email, password: 'Passw0rd!123', display_name: 'Compare', timezone: 'Asia/Tehran' })
      .expect(201);
    token = reg.body.data.access_token;

    // Working hours for every day, so the snapshot has free time whenever the
    // test runs (a fixed 09:00–17:00 window would be empty in the evening).
    const days = Object.fromEntries(
      ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'].map((day) => [day, [{ start: '00:00', end: '23:59' }]]),
    );
    await request(http)
      .post('/api/v1/calendar/planning-profiles')
      .set(auth())
      .send({
        name: 'ساعت کاری',
        is_active: true,
        rules: [{ rule_type: 'WORKING_HOURS', rule_value: { timezone: 'Asia/Tehran', days, daily_max_minutes: 1440 } }],
      })
      .expect(201);

    for (const title of ['کار اول', 'کار دوم', 'کار سوم']) {
      await request(http)
        .post('/api/v1/tasks')
        .set(auth())
        .send({ title, estimated_duration_minutes: 30 })
        .expect(201);
    }
  });

  afterAll(async () => {
    await prisma.users.deleteMany({ where: { email } });
    await app.close();
  });

  it('returns the requested methods in order, each with its own numbers', async () => {
    const res = await request(http)
      .post('/api/v1/planning/compare')
      .set(auth())
      .send({ methods: ['MIT', 'POMODORO', 'FLEXIBLE'] })
      .expect(201);

    const comparisons = res.body.data.comparisons as Array<{
      method: { type: string } | null;
      scheduled_count: number;
      scheduled_minutes: number;
      skipped_count: number;
      items: Array<{ task_id: string; title: string; start_at: string; end_at: string; minutes: number }>;
      skipped: Array<{ task_id: string; reason: string }>;
    }>;
    expect(comparisons.map((row) => row.method?.type)).toEqual(['MIT', 'POMODORO', 'FLEXIBLE']);
    expect(res.body.data.context.candidate_count).toBe(3);
    expect(res.body.data.context.local_date).toMatch(/^\\d{4}-\\d{2}-\\d{2}$/);

    for (const row of comparisons) {
      expect(row.scheduled_count).toBe(row.items.length);
      expect(row.scheduled_minutes).toBe(row.items.reduce((total, item) => total + item.minutes, 0));
      expect(row.skipped_count).toBe(row.skipped.length);
      for (const item of row.items) {
        expect(item.title).toBeTruthy();
        expect(item.minutes).toBeGreaterThan(0);
        expect(new Date(item.end_at).getTime()).toBeGreaterThan(new Date(item.start_at).getTime());
      }
    }

    // A non-empty window is not necessarily schedulable: near midnight it
    // may be shorter than the 30-minute minimum candidate. Assert scheduling
    // only when at least one returned window can actually fit that candidate.
    const hasThirtyMinuteWindow = (
      res.body.data.context.free_windows as Array<{ start: string; end: string }>
    ).some((window) => Date.parse(window.end) - Date.parse(window.start) >= 30 * 60_000);
    if (hasThirtyMinuteWindow) {
      expect(comparisons.some((row) => row.scheduled_count > 0)).toBe(true);
    } else {
      expect(comparisons.every((row) => row.scheduled_count === 0)).toBe(true);
    }
  });

  it('compares the profile enabled methods when nothing is requested', async () => {
    // A new account is created with TIME_BLOCKING, MIT and FLEXIBLE enabled, and
    // a new profile inherits them — so the default comparison is those three.
    const res = await request(http).post('/api/v1/planning/compare').set(auth()).send({}).expect(201);
    const types = (res.body.data.comparisons as Array<{ method: { type: string } | null }>).map((row) => row.method?.type);
    expect(types).toEqual(['TIME_BLOCKING', 'MIT', 'FLEXIBLE']);
  });

  it('rejects a method it does not know', async () => {
    await request(http)
      .post('/api/v1/planning/compare')
      .set(auth())
      .send({ methods: ['NOT_A_METHOD'] })
      .expect(400);
  });
});
