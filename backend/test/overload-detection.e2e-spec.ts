import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { ResponseInterceptor } from '../src/common/http/response.interceptor';
import { AllExceptionsFilter } from '../src/common/http/all-exceptions.filter';
import { PrismaService } from '../src/common/prisma/prisma.service';

/**
 * A-011 — Overload Detection on a real PostgreSQL.
 *
 * The system built the load, so it is the system that says so first: when the
 * tasks scheduled into today's blocks ask for more minutes than the user
 * declared at check-in, GET /planning/disruptions carries an OVERLOAD entry
 * with the numbers that made it true.
 */
describe('Overload detection (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let http: any;
  let token = '';
  let calendarId = '';

  const auth = () => ({ Authorization: `Bearer ${token}` });
  const email = `e2e-overload-${Date.now()}@yadavar.test`;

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
      .send({ email, password: 'Passw0rd!123', display_name: 'Overload', timezone: 'Asia/Tehran' })
      .expect(201);
    token = reg.body.data.access_token;
    const cals = await request(http).get('/api/v1/calendar/calendars').set(auth()).expect(200);
    calendarId = cals.body.data[0].id;
  });

  afterAll(async () => {
    await prisma.users.deleteMany({ where: { email } });
    await app.close();
  });

  it('reports OVERLOAD when the scheduled tasks exceed the declared minutes, and clears when they fit', async () => {
    const start = new Date(Date.now() + 2 * 36e5);
    const end = new Date(start.getTime() + 3 * 36e5);

    // The user says the day has 60 minutes.
    await request(http)
      .post('/api/v1/checkins')
      .set(auth())
      .send({ energy: 'MEDIUM', minutes_available: 60 })
      .expect(201);

    // Two 60-minute tasks scheduled into today's window: 120 minutes of plan.
    const ids: string[] = [];
    for (const title of ['کار اول', 'کار دوم']) {
      const created = await request(http)
        .post('/api/v1/tasks')
        .set(auth())
        .send({ title, estimated_duration_minutes: 60 })
        .expect(201);
      const id = created.body.data.id as string;
      ids.push(id);
      await request(http)
        .post(`/api/v1/tasks/${id}/schedule`)
        .set(auth())
        .send({ calendar_id: calendarId, start_at: start.toISOString(), end_at: end.toISOString() })
        .expect(201);
    }

    const overloaded = await request(http).get('/api/v1/planning/disruptions').set(auth()).expect(200);
    const overload = overloaded.body.data.disruptions.find((item: any) => item.kind === 'OVERLOAD');
    expect(overload).toBeDefined();
    expect(overload.message_key).toBe('disruption.overload');
    expect(overload.detail.planned_minutes).toBe(120);
    expect(overload.detail.available_minutes).toBe(60);
    expect(overload.detail.over_by_minutes).toBe(60);
    expect(overload.detail.task_ids.sort()).toEqual([...ids].sort());

    // The user now says the day has 240 minutes: the plan fits, the flag goes.
    await request(http)
      .post('/api/v1/checkins')
      .set(auth())
      .send({ energy: 'MEDIUM', minutes_available: 240 })
      .expect(201);

    const fits = await request(http).get('/api/v1/planning/disruptions').set(auth()).expect(200);
    expect(fits.body.data.disruptions.find((item: any) => item.kind === 'OVERLOAD')).toBeUndefined();
  });
});
