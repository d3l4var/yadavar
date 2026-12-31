import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { ResponseInterceptor } from '../src/common/http/response.interceptor';
import { AllExceptionsFilter } from '../src/common/http/all-exceptions.filter';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { dateKeyAt, zonedStartOfDay } from '../src/calendar/calendar-timezone';

/**
 * A-009 — Learning Center on a real PostgreSQL.
 *
 * The lesson is chosen from what the day is actually showing: a brand-new
 * account gets the tour; an account whose scheduled tasks exceed the declared
 * minutes gets the overload lesson instead.
 */
describe('Learning Center (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let http: any;
  let token = '';
  let calendarId = '';

  const auth = () => ({ Authorization: `Bearer ${token}` });
  const email = `e2e-learning-${Date.now()}@yadavar.test`;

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
      .send({ email, password: 'Passw0rd!123', display_name: 'Learning', timezone: 'Asia/Tehran' })
      .expect(201);
    token = reg.body.data.access_token;
    const cals = await request(http).get('/api/v1/calendar/calendars').set(auth()).expect(200);
    calendarId = cals.body.data[0].id;
  });

  afterAll(async () => {
    await prisma.users.deleteMany({ where: { email } });
    await app.close();
  });

  it('gives a new account the tour, then the overload lesson once the plan exceeds the day', async () => {
    const fresh = await request(http).get('/api/v1/learning/lessons').set(auth()).expect(200);
    expect((fresh.body.data.lessons as Array<{ topic: string }>).map((lesson) => lesson.topic)).toEqual(['first_steps']);
    expect(fresh.body.data.signals.open_task_count).toBe(0);
    expect(fresh.body.data.lessons[0].title_key).toBe('learning.lessons.first_steps.title');
    expect(fresh.body.data.context.local_date).toMatch(/^\d{4}-\d{2}-\d{2}$/);

    // Three open tasks and a 60-minute day: the plan no longer fits.
    await request(http)
      .post('/api/v1/checkins')
      .set(auth())
      .send({ energy: 'MEDIUM', minutes_available: 60 })
      .expect(201);
    // Anchor the block inside today's *local* day (Asia/Tehran), not "now + 2h":
    // after ~22:00 Tehran the fixed offset crosses local midnight and the block
    // lands on tomorrow, so OVERLOAD (which counts today's blocks) vanished and
    // this test failed late in the evening. Local 01:00–04:00 is always today
    // and the schedule endpoint accepts a block earlier in the day.
    const start = new Date(zonedStartOfDay(dateKeyAt(new Date(), 'Asia/Tehran'), 'Asia/Tehran').getTime() + 36e5);
    const end = new Date(start.getTime() + 3 * 36e5);
    for (const title of ['کار اول', 'کار دوم', 'کار سوم']) {
      const created = await request(http)
        .post('/api/v1/tasks')
        .set(auth())
        .send({ title, estimated_duration_minutes: 60 })
        .expect(201);
      if (title !== 'کار سوم') {
        await request(http)
          .post(`/api/v1/tasks/${created.body.data.id}/schedule`)
          .set(auth())
          .send({ calendar_id: calendarId, start_at: start.toISOString(), end_at: end.toISOString() })
          .expect(201);
      }
    }

    const overloaded = await request(http).get('/api/v1/learning/lessons').set(auth()).expect(200);
    const topics = (overloaded.body.data.lessons as Array<{ topic: string }>).map((lesson) => lesson.topic);
    expect(topics[0]).toBe('overload');
    expect(topics).not.toContain('first_steps');
    expect(overloaded.body.data.signals.kinds).toContain('OVERLOAD');
    expect(overloaded.body.data.signals.open_task_count).toBe(3);
    expect(overloaded.body.data.lessons[0].action_path).toBe('/tasks');
  });
});
