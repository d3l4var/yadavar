import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { ResponseInterceptor } from '../src/common/http/response.interceptor';
import { AllExceptionsFilter } from '../src/common/http/all-exceptions.filter';
import { PrismaService } from '../src/common/prisma/prisma.service';

/**
 * C-010 — Undo a calendar change on a real PostgreSQL.
 *
 * The schedule_history row written by the last MOVE already carries the
 * previous state, so undo restores it exactly and records the undo itself —
 * which is why a second undo without a new change is refused instead of
 * toggling the block back and forth.
 */
describe('Calendar entry undo (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let http: any;
  let token = '';
  let calendarId = '';

  const auth = () => ({ Authorization: `Bearer ${token}` });
  const email = `e2e-undo-${Date.now()}@yadavar.test`;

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
      .send({ email, password: 'Passw0rd!123', display_name: 'Undo', timezone: 'Asia/Tehran' })
      .expect(201);
    token = reg.body.data.access_token;
    const cals = await request(http).get('/api/v1/calendar/calendars').set(auth()).expect(200);
    calendarId = cals.body.data[0].id;
  });

  afterAll(async () => {
    await prisma.users.deleteMany({ where: { email } });
    await app.close();
  });

  it('restores the previous time after a move, and refuses a second undo', async () => {
    const start = new Date('2026-12-20T10:00:00.000Z');
    const end = new Date('2026-12-20T11:00:00.000Z');
    const created = await request(http)
      .post('/api/v1/calendar/entries')
      .set(auth())
      .send({
        calendar_id: calendarId,
        entry_type: 'FLEXIBLE_ACTIVITY',
        title: 'بلوک واگرد',
        start_at: start.toISOString(),
        end_at: end.toISOString(),
      })
      .expect(201);
    const id = created.body.data.id as string;

    // A block that has only been created has nothing to undo.
    await request(http).post(`/api/v1/calendar/entries/${id}/undo`).set(auth()).send({}).expect(400);

    // Move it two hours later.
    const moved = await request(http)
      .patch(`/api/v1/calendar/entries/${id}`)
      .set(auth())
      .send({
        start_at: new Date('2026-12-20T12:00:00.000Z').toISOString(),
        end_at: new Date('2026-12-20T13:00:00.000Z').toISOString(),
      })
      .expect(200);
    expect(new Date(moved.body.data.start_at).toISOString()).toBe('2026-12-20T12:00:00.000Z');

    const undone = await request(http).post(`/api/v1/calendar/entries/${id}/undo`).set(auth()).send({}).expect(201);
    expect(new Date(undone.body.data.start_at).toISOString()).toBe('2026-12-20T10:00:00.000Z');
    expect(new Date(undone.body.data.end_at).toISOString()).toBe('2026-12-20T11:00:00.000Z');
    expect(undone.body.data.title).toBe('بلوک واگرد');

    const history = await request(http).get(`/api/v1/calendar/entries/${id}/history`).set(auth()).expect(200);
    expect(history.body.data[0].action).toBe('UNDO');
    expect(history.body.data[1].action).toBe('MOVE');

    // No new change since the undo: a second undo is refused, not a toggle.
    await request(http).post(`/api/v1/calendar/entries/${id}/undo`).set(auth()).send({}).expect(400);
    const still = await request(http).get(`/api/v1/calendar/entries/${id}`).set(auth()).expect(200);
    expect(new Date(still.body.data.start_at).toISOString()).toBe('2026-12-20T10:00:00.000Z');
  });

  it('two concurrent undos restore once: one wins, one is refused, one UNDO row', async () => {
    const created = await request(http)
      .post('/api/v1/calendar/entries')
      .set(auth())
      .send({
        calendar_id: calendarId,
        entry_type: 'FLEXIBLE_ACTIVITY',
        title: 'بلوک هم‌زمان',
        start_at: new Date('2026-12-22T10:00:00.000Z').toISOString(),
        end_at: new Date('2026-12-22T11:00:00.000Z').toISOString(),
      })
      .expect(201);
    const id = created.body.data.id as string;

    await request(http)
      .patch(`/api/v1/calendar/entries/${id}`)
      .set(auth())
      .send({
        start_at: new Date('2026-12-22T12:00:00.000Z').toISOString(),
        end_at: new Date('2026-12-22T13:00:00.000Z').toISOString(),
      })
      .expect(200);

    // The row lock serialises the two undos: the first restores and writes the
    // UNDO row, the second then sees UNDO as the last change and is refused.
    const [first, second] = await Promise.all([
      request(http).post(`/api/v1/calendar/entries/${id}/undo`).set(auth()).send({}),
      request(http).post(`/api/v1/calendar/entries/${id}/undo`).set(auth()).send({}),
    ]);
    expect([first.status, second.status].sort()).toEqual([201, 400]);

    const history = await prisma.schedule_history.findMany({
      where: { calendar_entry_id: id },
      orderBy: { created_at: 'desc' },
    });
    expect(history.filter((row) => row.action === 'UNDO')).toHaveLength(1);
    expect(history[0].action).toBe('UNDO');

    const after = await request(http).get(`/api/v1/calendar/entries/${id}`).set(auth()).expect(200);
    expect(new Date(after.body.data.start_at).toISOString()).toBe('2026-12-22T10:00:00.000Z');
  });

  it('refuses an entry the caller does not own', async () => {
    const stranger = await request(http)
      .post('/api/v1/auth/register')
      .send({ email: `e2e-undo-stranger-${Date.now()}@yadavar.test`, password: 'Passw0rd!123', display_name: 'S', timezone: 'UTC' })
      .expect(201);
    const strangerToken = stranger.body.data.access_token as string;

    const created = await request(http)
      .post('/api/v1/calendar/entries')
      .set(auth())
      .send({
        calendar_id: calendarId,
        entry_type: 'FLEXIBLE_ACTIVITY',
        title: 'مال من',
        start_at: new Date('2026-12-21T10:00:00.000Z').toISOString(),
        end_at: new Date('2026-12-21T11:00:00.000Z').toISOString(),
      })
      .expect(201);

    await request(http)
      .post(`/api/v1/calendar/entries/${created.body.data.id}/undo`)
      .set({ Authorization: `Bearer ${strangerToken}` })
      .send({})
      .expect(404);
  });
});
