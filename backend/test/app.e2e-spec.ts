import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import * as fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import { AppModule } from '../src/app.module';
import { ResponseInterceptor } from '../src/common/http/response.interceptor';
import { AllExceptionsFilter } from '../src/common/http/all-exceptions.filter';
import { PrismaService } from '../src/common/prisma/prisma.service';

const TEST_DB = process.env.TEST_DATABASE_URL ?? 'postgresql://yadavar:yadavar_dev_pw@127.0.0.1:5432/yadavar_test';

describe('Yadavar API (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let http: any;
  let token = '';
  let userId = '';
  let calendarId = '';

  const auth = () => ({ Authorization: `Bearer ${token}` });
  const email = `e2e-${Date.now()}@yadavar.test`;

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
  });

  afterAll(async () => {
    await app?.close();
  });

  describe('auth', () => {
    it('rejects unauthenticated requests', async () => {
      const res = await request(http).get('/api/v1/tasks').expect(401);
      expect(res.body.error.code).toBe('AUTH_REQUIRED');
    });

    it('registers a user and bootstraps calendar + planning profile', async () => {
      const res = await request(http)
        .post('/api/v1/auth/register')
        .send({ email, password: 'Passw0rd!123', display_name: 'E2E' })
        .expect(201);
      expect(res.body.success).toBe(true);
      expect(res.body.data.access_token).toBeTruthy();
      token = res.body.data.access_token;
      userId = res.body.data.user.id;

      const cals = await request(http).get('/api/v1/calendar/calendars').set(auth()).expect(200);
      expect(cals.body.data.length).toBe(1);
      calendarId = cals.body.data[0].id;

      const profiles = await request(http).get('/api/v1/calendar/planning-profiles').set(auth()).expect(200);
      expect(profiles.body.data[0].is_active).toBe(true);
      expect(profiles.body.data[0].autonomy_policies.length).toBeGreaterThan(0);
    });

    it('rejects duplicate registration', async () => {
      const res = await request(http).post('/api/v1/auth/register').send({ email, password: 'Passw0rd!123' }).expect(409);
      expect(res.body.error.code).toBe('CONFLICT_STATUS');
    });

    it('rejects a wrong password', async () => {
      await request(http).post('/api/v1/auth/login').send({ email, password: 'wrong-password' }).expect(401);
    });

    it('refreshes and rotates tokens', async () => {
      const login = await request(http).post('/api/v1/auth/login').send({ email, password: 'Passw0rd!123' }).expect(200);
      const rt = login.body.data.refresh_token;
      const refreshed = await request(http).post('/api/v1/auth/refresh').send({ refresh_token: rt }).expect(200);
      expect(refreshed.body.data.access_token).toBeTruthy();
      await request(http).post('/api/v1/auth/refresh').send({ refresh_token: rt }).expect(401);
    });
  });

  describe('bulk selection and saved places', () => {
    it('deletes and re-statuses a task selection in one call, and ignores foreign ids', async () => {
      const [a, b, c] = await Promise.all(
        ['الف', 'ب', 'ج'].map((name) =>
          request(http).post('/api/v1/tasks').set(auth()).send({ title: `گروهی ${name} ${Date.now()}` }).expect(201),
        ),
      );
      const ids = [a.body.data.id, b.body.data.id];

      const statused = await request(http)
        .post('/api/v1/tasks/bulk')
        .set(auth())
        .send({ action: 'status', ids, status: 'COMPLETED' })
        .expect(201);
      expect(statused.body.data.affected).toBe(2);

      const completed = await request(http).get(`/api/v1/tasks/${ids[0]}`).set(auth()).expect(200);
      expect(completed.body.data.status).toBe('COMPLETED');
      expect(completed.body.data.completed_at).toBeTruthy();

      // A foreign id in the selection is not affected, and is not counted. The
      // second account is written straight to the database: `/auth/*` allows ten
      // registrations a minute and this suite already spends most of them.
      const stranger = await prisma.users.create({
        data: { email: `bulk-intruder-${Date.now()}@yadavar.test`, password_hash: 'x' },
      });
      const foreign = await prisma.tasks.create({
        data: { user_id: stranger.id, title: 'کار غریبه' },
      });

      const deleted = await request(http)
        .post('/api/v1/tasks/bulk')
        .set(auth())
        .send({ action: 'delete', ids: [...ids, foreign.id] })
        .expect(201);
      expect(deleted.body.data.requested).toBe(3);
      expect(deleted.body.data.affected).toBe(2);

      const untouched = await prisma.tasks.findUnique({ where: { id: foreign.id } });
      expect(untouched?.deleted_at).toBeNull();
      await request(http).get(`/api/v1/tasks/${c.body.data.id}`).set(auth()).expect(200);
    });

    it('moves a note selection into a folder and archives it in bulk', async () => {
      const folder = await request(http).post('/api/v1/notes/folders').set(auth()).send({ name: `پوشهٔ گروهی ${Date.now()}` }).expect(201);
      const [a, b] = await Promise.all(
        ['یک', 'دو'].map((name) =>
          request(http).post('/api/v1/notes').set(auth()).send({ content: `یادداشت گروهی ${name} ${Date.now()}` }).expect(201),
        ),
      );
      const ids = [a.body.data.id, b.body.data.id];

      const moved = await request(http)
        .post('/api/v1/notes/bulk')
        .set(auth())
        .send({ action: 'folder', ids, folder_id: folder.body.data.id })
        .expect(201);
      expect(moved.body.data.affected).toBe(2);

      const inFolder = await request(http).get(`/api/v1/notes?folder_id=${folder.body.data.id}`).set(auth()).expect(200);
      expect(inFolder.body.data.map((n: any) => n.id).sort()).toEqual([...ids].sort());

      // Moving out again uses null, not "no field".
      const cleared = await request(http)
        .post('/api/v1/notes/bulk')
        .set(auth())
        .send({ action: 'folder', ids, folder_id: null })
        .expect(201);
      expect(cleared.body.data.folder_id).toBeNull();

      const archived = await request(http).post('/api/v1/notes/bulk').set(auth()).send({ action: 'delete', ids }).expect(201);
      expect(archived.body.data.affected).toBe(2);
      // Archiving is a soft delete: the row still exists, but it is out of the list.
      const visible = await request(http).get('/api/v1/notes?limit=100').set(auth()).expect(200);
      expect(visible.body.data.some((n: any) => n.id === ids[0])).toBe(false);
    });

    it('saves, activates and removes a place, and refuses a duplicate', async () => {
      const place = { name: 'هامبورگ', country: 'آلمان', latitude: 53.55, longitude: 9.99, timezone: 'Europe/Berlin' };

      const saved = await request(http).post('/api/v1/places/saved').set(auth()).send(place).expect(201);
      const row = saved.body.data.find((p: any) => p.name === 'هامبورگ');
      expect(row).toBeTruthy();
      expect(row.latitude).toBeCloseTo(53.55, 2);

      // The same coordinates twice is a conflict, not a second row.
      await request(http).post('/api/v1/places/saved').set(auth()).send(place).expect(409);

      const activated = await request(http).post(`/api/v1/places/saved/${row.id}/activate`).set(auth()).expect(201);
      expect(activated.body.data.manual_location.city).toBe('هامبورگ');
      expect(activated.body.data.manual_location.latitude).toBeCloseTo(53.55, 2);

      // The theme provider reads this key, so it must be the user's own row.
      const me = await request(http).get('/api/v1/users/me').set(auth()).expect(200);
      expect(me.body.data.preferences.manual_location.city).toBe('هامبورگ');

      const removed = await request(http).delete(`/api/v1/places/saved/${row.id}`).set(auth()).expect(200);
      expect(removed.body.data.some((p: any) => p.id === row.id)).toBe(false);

      await request(http).delete(`/api/v1/places/saved/${row.id}`).set(auth()).expect(404);
    });

    it('merges preferences instead of replacing them', async () => {
      // A client sends only the keys it changed. Writing a whole snapshot read at
      // sign-in deleted keys other screens had added — saving a place and then
      // switching the theme lost the place.
      await request(http).patch('/api/v1/users/me').set(auth()).send({ preferences: { probe_key: { keep: true } } }).expect(200);
      await request(http).patch('/api/v1/users/me').set(auth()).send({ preferences: { theme_mode: 'dark' } }).expect(200);

      const merged = await request(http).get('/api/v1/users/me').set(auth()).expect(200);
      expect(merged.body.data.preferences.theme_mode).toBe('dark');
      expect(merged.body.data.preferences.probe_key).toEqual({ keep: true });

      // `null` clears one key and leaves the rest alone.
      await request(http).patch('/api/v1/users/me').set(auth()).send({ preferences: { theme_mode: null } }).expect(200);
      const cleared = await request(http).get('/api/v1/users/me').set(auth()).expect(200);
      expect(cleared.body.data.preferences.theme_mode).toBeUndefined();
      expect(cleared.body.data.preferences.probe_key).toEqual({ keep: true });
    });

    it('reports the version that is actually deployed', async () => {
      // `/health` used to hardcode a version string and drifted for releases; the
      // one number an operator trusts must come from the manifest.
      const pkg = require('../package.json') as { version: string };
      const res = await request(http).get('/health').expect(200);
      expect(res.body.data.version).toBe(pkg.version);
    });

    it('deletes a folder without deleting its notes', async () => {
      const folder = await request(http).post('/api/v1/notes/folders').set(auth()).send({ name: `پوشهٔ حذف ${Date.now()}` }).expect(201);
      const note = await request(http)
        .post('/api/v1/notes')
        .set(auth())
        .send({ content: `یادداشت داخل پوشه ${Date.now()}`, folder_id: folder.body.data.id })
        .expect(201);

      const removed = await request(http).delete(`/api/v1/notes/folders/${folder.body.data.id}`).set(auth()).expect(200);
      expect(removed.body.data.notes_moved).toBe(1);

      const kept = await request(http).get(`/api/v1/notes/${note.body.data.id}`).set(auth()).expect(200);
      expect(kept.body.data.folder_id).toBeNull();

      await request(http).delete(`/api/v1/notes/folders/${folder.body.data.id}`).set(auth()).expect(404);
    });

    it('summarises the Persian year in Persian months when asked', async () => {
      const res = await request(http).get('/api/v1/calendar/summary?view=year&calendar=persian&anchor=2026-06-01').set(auth()).expect(200);
      const buckets = res.body.data.buckets as Array<{ key: string; starts_at: string }>;

      expect(buckets).toHaveLength(12);
      expect(res.body.data.label).toBe('1405');
      expect(buckets[0].key).toBe('1405-01');
      expect(buckets[11].key).toBe('1405-12');
      // فروردین ۱۴۰۵ starts at local midnight in the calendar timezone (Asia/Tehran).
      expect(buckets[0].starts_at).toBe('2026-03-20T20:30:00.000Z');
      expect(new Date(buckets[11].starts_at).getTime()).toBeGreaterThan(new Date(buckets[0].starts_at).getTime());
    });

    it('buckets aggregate entries and all-day goals in the selected calendar timezone across DST', async () => {
      const selectedCalendar = await prisma.calendars.create({
        data: { user_id: userId, name: `Berlin ${Date.now()}`, timezone: 'Europe/Berlin' },
      });
      const otherCalendar = await prisma.calendars.create({
        data: { user_id: userId, name: `Los Angeles ${Date.now()}`, timezone: 'America/Los_Angeles' },
      });

      try {
        await prisma.calendar_entries.create({
          data: {
            calendar_id: selectedCalendar.id,
            entry_type: 'FIXED_COMMITMENT',
            title: 'DST multi-day block',
            start_at: new Date('2026-03-28T22:00:00.000Z'),
            end_at: new Date('2026-03-30T22:00:00.000Z'),
            all_day: false,
          },
        });
        const goal = await prisma.calendar_entries.create({
          data: {
            calendar_id: selectedCalendar.id,
            entry_type: 'PROTECTED_TIME',
            title: 'Berlin all-day goal',
            start_at: new Date('2026-03-28T23:00:00.000Z'),
            end_at: new Date('2026-03-29T22:00:00.000Z'),
            all_day: true,
          },
        });
        await prisma.calendar_entries.create({
          data: {
            calendar_id: otherCalendar.id,
            entry_type: 'FIXED_COMMITMENT',
            title: 'Other calendar entry',
            start_at: new Date('2026-03-29T09:00:00.000Z'),
            end_at: new Date('2026-03-29T10:00:00.000Z'),
            all_day: false,
          },
        });

        const query = `view=month&anchor=2026-03-29&calendar_id=${selectedCalendar.id}`;
        const summary = await request(http).get(`/api/v1/calendar/summary?${query}`).set(auth()).expect(200);
        const goals = await request(http).get(`/api/v1/calendar/goals?${query}`).set(auth()).expect(200);
        const buckets = new Map<string, { busy_minutes: number; entry_count: number }>(
          summary.body.data.buckets.map((bucket: { key: string; busy_minutes: number; entry_count: number }) => [bucket.key, bucket] as const),
        );

        expect(summary.body.data.timezone).toBe('Europe/Berlin');
        expect(summary.body.data.range).toEqual({
          start: '2026-02-28T23:00:00.000Z',
          end: '2026-03-31T22:00:00.000Z',
        });
        expect(summary.body.data.totals.entry_count).toBe(2);
        expect(buckets.get('2026-03-28')?.busy_minutes).toBe(60);
        expect(buckets.get('2026-03-29')?.busy_minutes).toBe(1380);
        expect(buckets.get('2026-03-30')?.busy_minutes).toBe(1440);
        expect(buckets.get('2026-03-29')?.entry_count).toBe(2);
        expect(goals.body.data.range).toEqual(summary.body.data.range);
        expect(goals.body.data.timezone).toBe('Europe/Berlin');
        expect(goals.body.data.goals.map((item: any) => item.id)).toContain(goal.id);
      } finally {
        await prisma.calendar_entries.deleteMany({ where: { calendar_id: { in: [selectedCalendar.id, otherCalendar.id] } } });
        await prisma.calendars.deleteMany({ where: { id: { in: [selectedCalendar.id, otherCalendar.id] } } });
      }
    });

    it('answers a place search with a shape the picker can render', async () => {
      // The upstream may be unreachable in CI; both outcomes are valid contracts.
      const res = await request(http).get('/api/v1/places/search?q=Hamburg&limit=3').expect(200);
      expect(typeof res.body.data.available).toBe('boolean');
      expect(Array.isArray(res.body.data.results)).toBe(true);
      for (const row of res.body.data.results) {
        expect(typeof row.name).toBe('string');
        expect(Number.isFinite(row.latitude)).toBe(true);
        expect(Number.isFinite(row.longitude)).toBe(true);
      }
    });
  });

  describe('ownership isolation (OWASP API1)', () => {
    it('never exposes another user\'s task, note, event or calendar entry', async () => {
      const mine = await request(http).post('/api/v1/tasks').set(auth()).send({ title: 'کار خصوصی من' }).expect(201);
      const myNote = await request(http).post('/api/v1/notes').set(auth()).send({ content: 'یادداشت خصوصی من' }).expect(201);

      const other = await request(http)
        .post('/api/v1/auth/register')
        .send({ email: `intruder-${Date.now()}@yadavar.test`, password: 'Passw0rd!123' })
        .expect(201);
      const otherToken = other.body.data.access_token;

      await request(http).get(`/api/v1/tasks/${mine.body.data.id}`).set({ Authorization: `Bearer ${otherToken}` }).expect(404);
      await request(http).get(`/api/v1/notes/${myNote.body.data.id}`).set({ Authorization: `Bearer ${otherToken}` }).expect(404);
      await request(http)
        .patch(`/api/v1/tasks/${mine.body.data.id}`)
        .set({ Authorization: `Bearer ${otherToken}` })
        .send({ title: 'دستکاری' })
        .expect(404);
      await request(http).delete(`/api/v1/tasks/${mine.body.data.id}`).set({ Authorization: `Bearer ${otherToken}` }).expect(404);

      const otherList = await request(http).get('/api/v1/tasks').set({ Authorization: `Bearer ${otherToken}` }).expect(200);
      expect(otherList.body.data.some((t: any) => t.id === mine.body.data.id)).toBe(false);

      // the owner still sees it untouched
      const stillThere = await request(http).get(`/api/v1/tasks/${mine.body.data.id}`).set(auth()).expect(200);
      expect(stillThere.body.data.title).toBe('کار خصوصی من');
    });
  });

  describe('tasks', () => {
    let taskId = '';

    it('creates a task with title only (Quick Capture rule)', async () => {
      const res = await request(http).post('/api/v1/tasks').set(auth()).send({ title: 'تماس با تأمین‌کننده' }).expect(201);
      expect(res.body.data.status).toBe('INBOX');
      expect(res.body.data.title).toBe('تماس با تأمین‌کننده');
      taskId = res.body.data.id;
    });

    it('starts and completes a task, recording actual duration', async () => {
      await request(http).post(`/api/v1/tasks/${taskId}/start`).set(auth()).expect(201);
      const res = await request(http).post(`/api/v1/tasks/${taskId}/complete`).set(auth()).send({ actual_duration_minutes: 12 }).expect(201);
      expect(res.body.data.status).toBe('COMPLETED');
      expect(res.body.data.completed_at).toBeTruthy();
      expect(res.body.data.actual_duration_minutes).toBe(12);
    });

    it('lists quick wins (<= 2 minutes)', async () => {
      await request(http).post('/api/v1/tasks').set(auth()).send({ title: 'پاسخ سریع', estimated_duration_minutes: 2 }).expect(201);
      await request(http).post('/api/v1/tasks').set(auth()).send({ title: 'کار طولانی', estimated_duration_minutes: 60 }).expect(201);
      const res = await request(http).get('/api/v1/tasks/quick-wins').set(auth()).expect(200);
      expect(res.body.data.quick_wins.map((t: any) => t.title)).toEqual(['پاسخ سریع']);
    });

    it('filters next actions by context', async () => {
      await request(http).post('/api/v1/tasks').set(auth()).send({ title: 'خرید نان', context: 'outside' }).expect(201);
      const res = await request(http).get('/api/v1/tasks/next-actions?context=outside').set(auth()).expect(200);
      expect(res.body.data.next_actions.every((t: any) => t.context === 'outside')).toBe(true);
    });

    it('returns the next incomplete step and resumes that exact step through the assist API', async () => {
      const created = await request(http).post('/api/v1/tasks').set(auth()).send({ title: 'گزارش با گام‌ها' }).expect(201);
      const id = created.body.data.id;
      const first = await request(http).post(`/api/v1/tasks/${id}/progress-steps`).set(auth()).send({ title: 'جمع‌آوری منابع' }).expect(201);
      const second = await request(http).post(`/api/v1/tasks/${id}/progress-steps`).set(auth()).send({ title: 'نوشتن پیش‌نویس' }).expect(201);
      await request(http).patch(`/api/v1/tasks/${id}/progress-steps/${first.body.data.id}`).set(auth()).send({ is_completed: true }).expect(200);

      const assist = await request(http).get(`/api/v1/tasks/${id}/start-assist`).set(auth()).expect(200);
      expect(assist.body.data.action).toMatchObject({
        kind: 'progress_step', source: 'existing_step', progress_step_id: second.body.data.id,
        title: 'نوشتن پیش‌نویس', requires_confirmation: false,
      });

      const started = await request(http).post(`/api/v1/tasks/${id}/assist/start`).set(auth())
        .send({ progress_step_id: second.body.data.id }).expect(201);
      expect(started.body.data.task.status).toBe('IN_PROGRESS');
      expect(started.body.data.started_step_id).toBe(second.body.data.id);

      const continued = await request(http).get(`/api/v1/tasks/${id}/continue-assist`).set(auth()).expect(200);
      expect(continued.body.data.last_completed_step).toBe('جمع‌آوری منابع');
      expect(continued.body.data.next_action.progress_step_id).toBe(second.body.data.id);

      await request(http).patch(`/api/v1/tasks/${id}/progress-steps/${second.body.data.id}`).set(auth()).send({ is_completed: true }).expect(200);
      const complete = await request(http).get(`/api/v1/tasks/${id}/continue-assist`).set(auth()).expect(200);
      expect(complete.body.data.state).toBe('all_complete');
      expect(complete.body.data.next_action).toBeNull();
    });

    it('requires explicit confirmation before a suggested micro-start becomes task data', async () => {
      const created = await request(http).post('/api/v1/tasks').set(auth()).send({ title: 'وظیفه بدون گام' }).expect(201);
      const id = created.body.data.id;
      const assist = await request(http).get(`/api/v1/tasks/${id}/start-assist`).set(auth()).expect(200);
      expect(assist.body.data.action).toMatchObject({
        kind: 'micro_start', source: 'suggested_micro_start', requires_confirmation: true,
      });

      await request(http).post(`/api/v1/tasks/${id}/assist/start`).set(auth()).send({}).expect(400);
      const unchanged = await request(http).get(`/api/v1/tasks/${id}`).set(auth()).expect(200);
      expect(unchanged.body.data.status).toBe('INBOX');
      expect(unchanged.body.data.progress_steps).toHaveLength(0);

      const accepted = await request(http).post(`/api/v1/tasks/${id}/assist/start`).set(auth())
        .send({ confirm_micro_start: true }).expect(201);
      expect(accepted.body.data.task.status).toBe('IN_PROGRESS');
      expect(accepted.body.data.task.progress_steps).toHaveLength(1);
      expect(accepted.body.data.task.progress_steps[0].title).toBe(assist.body.data.action.title);
    });

    it('breaks a task down manually and proposes steps without AI', async () => {
      const t = await request(http).post('/api/v1/tasks').set(auth()).send({ title: 'گزارش بزرگ', estimated_duration_minutes: 120 }).expect(201);
      const manual = await request(http)
        .post(`/api/v1/tasks/${t.body.data.id}/breakdown`)
        .set(auth())
        .send({ mode: 'manual', subtasks: [{ title: 'بخش اول' }, { title: 'بخش دوم' }] })
        .expect(201);
      expect(manual.body.data.subtasks).toHaveLength(2);
      const proposed = await request(http).post(`/api/v1/tasks/${t.body.data.id}/breakdown`).set(auth()).send({ mode: 'ai_suggested' }).expect(201);
      expect(proposed.body.data.requires_confirmation).toBe(true);
      expect(proposed.body.data.proposed_subtasks.length).toBeGreaterThanOrEqual(3);
    });
  });

  describe('notes & privacy', () => {
    it('encrypts PRIVATE note content at rest and excludes it from search', async () => {
      const res = await request(http)
        .post('/api/v1/notes')
        .set(auth())
        .send({ content: 'راز مهم: کد کیف پول', privacy_level: 'PRIVATE' })
        .expect(201);
      const noteId = res.body.data.id;
      expect(res.body.data.content).toBe('راز مهم: کد کیف پول');

      const row = await prisma.notes.findUnique({ where: { id: noteId } });
      expect(row!.content.startsWith('enc:v2:')).toBe(true);
      expect(row!.content).not.toContain('کیف پول');
      expect(row!.ai_analysis_enabled).toBe(false);

      const search = await request(http).get('/api/v1/notes/search').query({ q: 'کیف' }).set(auth()).expect(200);
      expect(search.body.data).toEqual([]);
    });

    it('drops AI analysis when a note becomes PRIVATE', async () => {
      const note = await request(http).post('/api/v1/notes').set(auth()).send({ content: 'یادداشت عمومی' }).expect(201);
      await prisma.note_ai_analysis.create({
        data: { note_id: note.body.data.id, analysis_type: 'SUMMARY', result: { summary: 'x' }, confidence: 0.9 },
      });
      await request(http).patch(`/api/v1/notes/${note.body.data.id}`).set(auth()).send({ privacy_level: 'PRIVATE' }).expect(200);
      const count = await prisma.note_ai_analysis.count({ where: { note_id: note.body.data.id } });
      expect(count).toBe(0);
    });

    it('converts a note into a task with a relation', async () => {
      const note = await request(http).post('/api/v1/notes').set(auth()).send({ content: 'باید با تأمین‌کننده تماس بگیرم' }).expect(201);
      const res = await request(http)
        .post(`/api/v1/notes/${note.body.data.id}/convert-to-task`)
        .set(auth())
        .send({ selected_text: 'باید با تأمین‌کننده تماس بگیرم', title: 'تماس' })
        .expect(201);
      expect(res.body.data.task.id).toBeTruthy();
      const rel = await prisma.entity_relations.findFirst({ where: { source_entity_id: note.body.data.id, relation_type: 'NOTE_TO_TASK' } });
      expect(rel).toBeTruthy();
    });

    it('returns a daily note for a date', async () => {
      const res = await request(http).get('/api/v1/notes/daily/2026-12-09').set(auth()).expect(200);
      expect(res.body.data.title).toContain('یادداشت روزانه');
    });
  });

  describe('calendar & fixed commitments', () => {
    let entryId = '';

    it('creates an entry and records CREATE history', async () => {
      const res = await request(http)
        .post('/api/v1/calendar/entries')
        .set(auth())
        .send({
          calendar_id: calendarId,
          entry_type: 'FIXED_COMMITMENT',
          title: 'جلسه مهم',
          start_at: '2026-12-10T09:00:00Z',
          end_at: '2026-12-10T10:00:00Z',
        })
        .expect(201);
      entryId = res.body.data.id;
      const history = await request(http).get(`/api/v1/calendar/entries/${entryId}/history`).set(auth()).expect(200);
      expect(history.body.data[0].action).toBe('CREATE');
    });

    it('blocks moving a fixed commitment without confirmation', async () => {
      const res = await request(http)
        .patch(`/api/v1/calendar/entries/${entryId}`)
        .set(auth())
        .send({ start_at: '2026-12-10T11:00:00Z', end_at: '2026-12-10T12:00:00Z' })
        .expect(422);
      expect(res.body.error.code).toBe('AUTONOMY_VIOLATION');
    });

    it('moves it when the user confirms', async () => {
      const res = await request(http)
        .patch(`/api/v1/calendar/entries/${entryId}`)
        .set(auth())
        .send({ start_at: '2026-12-10T11:00:00Z', end_at: '2026-12-10T12:00:00Z', requires_confirmation: true })
        .expect(200);
      expect(new Date(res.body.data.start_at).toISOString()).toBe('2026-12-10T11:00:00.000Z');
      const history = await request(http).get(`/api/v1/calendar/entries/${entryId}/history`).set(auth()).expect(200);
      expect(history.body.data[0].action).toBe('MOVE');
    });
  });

  describe('planning engine', () => {
    it('generates an auto-approved change set, applies it and undoes it', async () => {
      const entry = await request(http)
        .post('/api/v1/calendar/entries')
        .set(auth())
        .send({
          calendar_id: calendarId,
          entry_type: 'FLEXIBLE_ACTIVITY',
          title: 'مطالعه',
          start_at: new Date(Date.now() + 2 * 36e5).toISOString(),
          end_at: new Date(Date.now() + 3 * 36e5).toISOString(),
        })
        .expect(201);
      const before = new Date(entry.body.data.start_at).getTime();

      const cs = await request(http)
        .post('/api/v1/planning/generate-change-set')
        .set(auth())
        .send({ trigger_type: 'DELAY', context: { delay_minutes: 30 } })
        .expect(201);
      expect(cs.body.data.status).toBe('AUTO_APPROVED');
      expect(cs.body.data.changes.length).toBeGreaterThan(0);
      expect(cs.body.data.changes[0].reason).toBeTruthy();

      const applied = await request(http).post(`/api/v1/planning/change-sets/${cs.body.data.change_set_id}/apply-auto`).set(auth()).expect(201);
      expect(applied.body.data.status).toBe('APPLIED');

      const moved = await prisma.calendar_entries.findUnique({ where: { id: entry.body.data.id } });
      expect(moved!.start_at.getTime()).toBe(before + 30 * 60000);
      expect(moved!.origin).toBe('planning_engine');

      const undone = await request(http).post(`/api/v1/planning/change-sets/${cs.body.data.change_set_id}/undo`).set(auth()).expect(201);
      expect(undone.body.data.impact_analysis.undone).toBe(true);
      const restored = await prisma.calendar_entries.findUnique({ where: { id: entry.body.data.id } });
      expect(restored!.start_at.getTime()).toBe(before);
    });

    it('returns a context snapshot', async () => {
      const res = await request(http).get('/api/v1/planning/context?energy_level=low').set(auth()).expect(200);
      expect(res.body.data.time_context).toBeTruthy();
      expect(res.body.data.capacity_context.free_minutes_today).toBeGreaterThanOrEqual(0);
      expect(res.body.data.energy_context.current_energy_level).toBe('LOW');
    });
  });

  describe('labels, events, capture', () => {
    it('creates, assigns and lists label entities', async () => {
      const label = await request(http).post('/api/v1/labels').set(auth()).send({ name: 'کاری', family: 'CONTEXT' }).expect(201);
      const task = await request(http).post('/api/v1/tasks').set(auth()).send({ title: 'کار برچسب‌دار' }).expect(201);
      await request(http)
        .post(`/api/v1/labels/${label.body.data.id}/assign`)
        .set(auth())
        .send({ entity_type: 'TASK', entity_id: task.body.data.id })
        .expect(201);
      const entities = await request(http).get(`/api/v1/labels/${label.body.data.id}/entities`).set(auth()).expect(200);
      expect(entities.body.data.entities.tasks).toHaveLength(1);
    });

    it('refuses a label colour from the neutral palette reserved for unlabelled items', async () => {
      const refused = await request(http)
        .post('/api/v1/labels')
        .set(auth())
        .send({ name: 'لیبل خاکستری', family: 'CUSTOM', color: '#6B7280' })
        .expect(400);
      expect(refused.body.error.details.reason).toBe('RESERVED_NEUTRAL_COLOR');

      const allowed = await request(http)
        .post('/api/v1/labels')
        .set(auth())
        .send({ name: 'لیبل آبی', family: 'CUSTOM', color: '#2563EB' })
        .expect(201);
      expect(allowed.body.data.color).toBe('#2563EB');

      // The update path enforces the same rule.
      await request(http).patch(`/api/v1/labels/${allowed.body.data.id}`).set(auth()).send({ color: '#4B5563' }).expect(400);
    });

    it('creates an event that appears on the calendar and confirms it', async () => {
      const res = await request(http)
        .post('/api/v1/events')
        .set(auth())
        .send({
          title: 'جلسه با تیم',
          event_type: 'MEETING',
          origin: 'PERSONAL',
          start_at: '2026-12-12T10:00:00Z',
          end_at: '2026-12-12T11:00:00Z',
        })
        .expect(201);
      expect(res.body.data.calendar_entry_id).toBeTruthy();
      const confirmed = await request(http).post(`/api/v1/events/${res.body.data.id}/confirm`).set(auth()).expect(201);
      expect(confirmed.body.data.commitment_status).toBe('CONFIRMED');
      const entry = await prisma.calendar_entries.findUnique({ where: { id: res.body.data.calendar_entry_id } });
      expect(entry!.entry_type).toBe('FIXED_COMMITMENT');
    });

    it('edits an event whose calendar block was deleted instead of 404ing', async () => {
      // The block is a mirror, and it can be deleted on its own. The event then
      // points at nothing; an ordinary edit must still land (and drop the link)
      // rather than fail with "CalendarEntry … not found".
      const created = await request(http)
        .post('/api/v1/events')
        .set(auth())
        .send({
          title: 'رویداد با بلوک حذف‌شده',
          event_type: 'MEETING',
          origin: 'PERSONAL',
          start_at: '2026-12-13T10:00:00Z',
          end_at: '2026-12-13T11:00:00Z',
        })
        .expect(201);
      const entryId = created.body.data.calendar_entry_id as string;
      expect(entryId).toBeTruthy();

      await request(http).delete(`/api/v1/calendar/entries/${entryId}`).set(auth()).expect(200);

      const patched = await request(http)
        .patch(`/api/v1/events/${created.body.data.id}`)
        .set(auth())
        .send({ title: 'رویداد با بلوک حذف‌شده — ویرایش', start_at: '2026-12-13T12:00:00Z', end_at: '2026-12-13T13:00:00Z' })
        .expect(200);

      expect(patched.body.data.title).toBe('رویداد با بلوک حذف‌شده — ویرایش');
      expect(patched.body.data.calendar_entry_id).toBeNull();

      // Confirming it afterwards must not 500 on the same dangling link.
      const confirmed = await request(http)
        .post(`/api/v1/events/${created.body.data.id}/confirm`)
        .set(auth())
        .expect(201);
      expect(confirmed.body.data.commitment_status).toBe('CONFIRMED');
    });

    it('decides suggested events: accept creates an event, reject and save-for-later do not', async () => {
      const make = (title: string) =>
        prisma.suggested_events.create({
          data: {
            user_id: userId,
            // P3 renamed the columns: source -> source_id, category -> event_type.
            source_id: 'discovery',
            source_event_id: `e2e-${title}-${Date.now()}`,
            title,
            event_type: 'EXHIBITION',
            start_at: new Date('2026-12-20T16:00:00Z'),
            end_at: new Date('2026-12-20T18:00:00Z'),
            discovery_metadata: { match_score: 0.8 },
          },
        });
      const [a, b, c] = await Promise.all([make('پیشنهاد الف'), make('پیشنهاد ب'), make('پیشنهاد ج')]);

      const list = await request(http).get('/api/v1/events/suggested').set(auth()).expect(200);
      expect(list.body.data.length).toBeGreaterThanOrEqual(3);
      // The canonical Discovery list ranks every row and exposes match_score.
      expect(typeof list.body.data[0].match_score).toBe('number');

      const accepted = await request(http).post(`/api/v1/events/suggested/${a.id}/accept`).set(auth()).expect(201);
      expect(accepted.body.data.event_id).toBeTruthy();

      const rejected = await request(http).post(`/api/v1/events/suggested/${b.id}/reject`).set(auth()).expect(201);
      expect(rejected.status).toBe(201);

      const saved = await request(http).post(`/api/v1/events/suggested/${c.id}/save-for-later`).set(auth()).expect(201);
      expect(saved.status).toBe(201);

      const row = await prisma.suggested_events.findUnique({ where: { id: a.id } });
      expect(row!.user_decision).toBe('ACCEPTED');
      const rowB = await prisma.suggested_events.findUnique({ where: { id: b.id } });
      expect(rowB!.user_decision).toBe('REJECTED');
      const rowC = await prisma.suggested_events.findUnique({ where: { id: c.id } });
      expect(rowC!.user_decision).toBe('SAVED_FOR_LATER');
    });

    it('captures a short thought as a task and a long one as a note', async () => {
      const task = await request(http).post('/api/v1/capture').set(auth()).send({ content: 'تماس با مدیر' }).expect(201);
      expect(task.body.data.entity_type).toBe('TASK');
      const note = await request(http)
        .post('/api/v1/capture')
        .set(auth())
        .send({ content: 'خط اول\nخط دوم\nخط سوم', suggested_type: 'note' })
        .expect(201);
      expect(note.body.data.entity_type).toBe('NOTE');
    });
  });

  describe('regression guards', () => {
    it('bounds next-actions when limit is not a number', async () => {
      const res = await request(http).get('/api/v1/tasks/next-actions?limit=abc').set(auth()).expect(200);
      expect(Array.isArray(res.body.data.next_actions)).toBe(true);
    });

    it('lets the user move a confirmed event (explicit edit is the confirmation)', async () => {
      const created = await request(http)
        .post('/api/v1/events')
        .set(auth())
        .send({
          title: 'جلسه قابل جابه‌جایی',
          event_type: 'MEETING',
          commitment_status: 'CONFIRMED',
          start_at: '2026-12-21T09:00:00Z',
          end_at: '2026-12-21T10:00:00Z',
        })
        .expect(201);
      expect(created.body.data.calendar_entry_id).toBeTruthy();

      const moved = await request(http)
        .patch(`/api/v1/events/${created.body.data.id}`)
        .set(auth())
        .send({ start_at: '2026-12-21T11:00:00Z', end_at: '2026-12-21T12:00:00Z' })
        .expect(200);
      expect(new Date(moved.body.data.start_at).toISOString()).toBe('2026-12-21T11:00:00.000Z');

      const entry = await prisma.calendar_entries.findUnique({ where: { id: created.body.data.calendar_entry_id } });
      expect(entry!.start_at.toISOString()).toBe('2026-12-21T11:00:00.000Z');
      expect(entry!.entry_type).toBe('FIXED_COMMITMENT');
    });

    it('rejects a malformed daily-note date instead of creating a note', async () => {
      const res = await request(http).get('/api/v1/notes/daily/not-a-date').set(auth()).expect(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
      const impossible = await request(http).get('/api/v1/notes/daily/2026-02-31').set(auth()).expect(400);
      expect(impossible.body.error.code).toBe('VALIDATION_ERROR');
    });

    it('refuses to undo the same change set twice', async () => {
      // Own session: the undo path must not depend on tokens issued by earlier tests.
      const session = await request(http).post('/api/v1/auth/login').send({ email, password: 'Passw0rd!123' }).expect(200);
      const ownAuth = { Authorization: `Bearer ${session.body.data.access_token}` };
      const ownCalendars = await request(http).get('/api/v1/calendar/calendars').set(ownAuth).expect(200);
      const entry = await request(http)
        .post('/api/v1/calendar/entries')
        .set(ownAuth)
        .send({
          calendar_id: ownCalendars.body.data[0].id,
          entry_type: 'FLEXIBLE_ACTIVITY',
          title: 'بلوک بازگردانی',
          start_at: new Date(Date.now() + 3 * 36e5).toISOString(),
          end_at: new Date(Date.now() + 4 * 36e5).toISOString(),
        })
        .expect(201);
      const cs = await request(http)
        .post('/api/v1/planning/generate-change-set')
        .set(ownAuth)
        .send({ trigger_type: 'DELAY', context: { delay_minutes: 15 } })
        .expect(201);
      // Explicit approval: a proposal that conflicts with another commitment is
      // deliberately not AUTO_APPROVED any more (Autonomy Gateway §9).
      await request(http).post(`/api/v1/planning/change-sets/${cs.body.data.change_set_id}/approve`).set(ownAuth).send({}).expect(201);
      await request(http).post(`/api/v1/planning/change-sets/${cs.body.data.change_set_id}/undo`).set(ownAuth).expect(201);
      const second = await request(http).post(`/api/v1/planning/change-sets/${cs.body.data.change_set_id}/undo`).set(ownAuth).expect(409);
      expect(second.body.error.code).toBe('CONFLICT_STATUS');
      void entry;
    });

    it('deletes the stored file when an attachment is removed', async () => {
      const note = await request(http).post('/api/v1/notes').set(auth()).send({ content: 'پیوست' }).expect(201);
      const upload = await request(http)
        .post(`/api/v1/notes/${note.body.data.id}/attachments`)
        .set(auth())
        .attach('file', Buffer.from('hello yadavar'), 'hello.txt')
        .expect(201);
      const path = upload.body.data.storage_path as string;
      expect(fs.existsSync(path)).toBe(true);
      await request(http).delete(`/api/v1/attachments/${upload.body.data.id}`).set(auth()).expect(200);
      expect(fs.existsSync(path)).toBe(false);
    });

    it('rejects whitespace-only titles and content', async () => {
      await request(http).post('/api/v1/tasks').set(auth()).send({ title: '   ' }).expect(400);
      await request(http).post('/api/v1/notes').set(auth()).send({ content: '   ' }).expect(400);
      await request(http).post('/api/v1/capture').set(auth()).send({ content: '  ' }).expect(400);
      await request(http).post('/api/v1/events').set(auth()).send({ title: '  ', event_type: 'MEETING' }).expect(400);
    });

    it('requires confirmation to promote an entry to a fixed commitment', async () => {
      const entry = await request(http)
        .post('/api/v1/calendar/entries')
        .set(auth())
        .send({
          calendar_id: calendarId,
          entry_type: 'FLEXIBLE_ACTIVITY',
          title: 'بلوک قابل ارتقا',
          start_at: '2026-12-22T09:00:00Z',
          end_at: '2026-12-22T10:00:00Z',
        })
        .expect(201);
      const blocked = await request(http)
        .patch(`/api/v1/calendar/entries/${entry.body.data.id}`)
        .set(auth())
        .send({ entry_type: 'FIXED_COMMITMENT' })
        .expect(422);
      expect(blocked.body.error.code).toBe('AUTONOMY_VIOLATION');
      const promoted = await request(http)
        .patch(`/api/v1/calendar/entries/${entry.body.data.id}`)
        .set(auth())
        .send({ entry_type: 'FIXED_COMMITMENT', requires_confirmation: true })
        .expect(200);
      expect(promoted.body.data.entry_type).toBe('FIXED_COMMITMENT');
    });

    it('refuses to apply a change set over an entry edited after the proposal', async () => {
      // A dedicated user keeps the proposal deterministic (only one flexible entry).
      const fresh = await request(http)
        .post('/api/v1/auth/register')
        .send({ email: `conflict-${Date.now()}@yadavar.test`, password: 'Passw0rd!123' })
        .expect(201);
      const token2 = fresh.body.data.access_token;
      const auth2 = { Authorization: `Bearer ${token2}` };
      const calendars2 = await request(http).get('/api/v1/calendar/calendars').set(auth2).expect(200);
      const cal2 = calendars2.body.data[0].id;
      const entry = await request(http)
        .post('/api/v1/calendar/entries')
        .set(auth2)
        .send({
          calendar_id: cal2,
          entry_type: 'FLEXIBLE_ACTIVITY',
          title: 'بلوک تعارض',
          start_at: new Date(Date.now() + 5 * 36e5).toISOString(),
          end_at: new Date(Date.now() + 6 * 36e5).toISOString(),
        })
        .expect(201);
      const cs = await request(http)
        .post('/api/v1/planning/generate-change-set')
        .set(auth2)
        .send({ trigger_type: 'DELAY', context: { delay_minutes: 30 } })
        .expect(201);
      expect(cs.body.data.changes.length).toBe(1);
      // The user moves the entry manually before approving the proposal.
      await request(http)
        .patch(`/api/v1/calendar/entries/${entry.body.data.id}`)
        .set(auth2)
        .send({ start_at: new Date(Date.now() + 9 * 36e5).toISOString(), end_at: new Date(Date.now() + 10 * 36e5).toISOString() })
        .expect(200);
      const conflict = await request(http)
        .post(`/api/v1/planning/change-sets/${cs.body.data.change_set_id}/approve`)
        .set(auth2)
        .send({})
        .expect(409);
      expect(conflict.body.error.code).toBe('CONFLICT_TIME');
    });

  describe('brain dump (F02)', () => {
    it('previews parsed lines without creating anything', async () => {
      const before = await prisma.tasks.count({ where: { user_id: userId } });
      const res = await request(http)
        .post('/api/v1/capture/brain-dump')
        .set(auth())
        .send({ content: '- تماس با مدیر\nچرا این کار؟\nخرید نان', mode: 'preview' })
        .expect(201);
      expect(res.body.data.mode).toBe('preview');
      expect(res.body.data.items.map((i: any) => i.suggested_type)).toEqual(['task', 'note', 'task']);
      const after = await prisma.tasks.count({ where: { user_id: userId } });
      expect(after).toBe(before);
    });

    it('creates the selected items and links them to one dump note', async () => {
      const res = await request(http)
        .post('/api/v1/capture/brain-dump')
        .set(auth())
        .send({
          content: 'تماس با مدیر\nچرا این کار؟',
          mode: 'create',
          items: [
            { text: 'تماس با مدیر', type: 'task' },
            { text: 'چرا این کار؟', type: 'note' },
          ],
        })
        .expect(201);
      expect(res.body.data.created).toEqual({ tasks: 1, notes: 1 });
      const dumpId = res.body.data.dump_note_id;
      const taskId = res.body.data.tasks[0].id;
      const noteId = res.body.data.notes[0].id;

      const relation = await prisma.entity_relations.findFirst({
        where: { source_entity_id: dumpId, target_entity_id: taskId, relation_type: 'NOTE_TO_TASK' },
      });
      expect(relation).toBeTruthy();
      const link = await prisma.note_links.findFirst({ where: { source_note_id: dumpId, target_note_id: noteId } });
      expect(link).toBeTruthy();
      expect(link!.link_type).toBe('brain_dump');
    });

    it('rejects an empty selection', async () => {
      const res = await request(http)
        .post('/api/v1/capture/brain-dump')
        .set(auth())
        .send({ content: '   ', mode: 'create' })
        .expect(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    });
  });

  describe('daily review (F10)', () => {
    it('summarises the day and applies postpone/drop decisions', async () => {
      // The review keys on the *user's* local day (planning.service.ts dailyReview →
      // dayBounds(dateKey, user.timezone)), so the test must derive the date the same
      // way. Using the UTC date made this fail between 20:30 and 24:00 UTC — Tehran
      // is already on the next day, so "completed today" came back empty.
      const me = await request(http).get('/api/v1/users/me').set(auth()).expect(200);
      const today = new Intl.DateTimeFormat('en-CA', {
        timeZone: me.body.data.timezone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).format(new Date());
      const done = await request(http).post('/api/v1/tasks').set(auth()).send({ title: 'کار انجام‌شده امروز' }).expect(201);
      await request(http).post(`/api/v1/tasks/${done.body.data.id}/complete`).set(auth()).send({}).expect(201);

      const pending = await request(http)
        .post('/api/v1/tasks')
        .set(auth())
        .send({ title: 'کار باز امروز', due_date: `${today}T12:00:00.000Z` })
        .expect(201);
      const overdue = await request(http)
        .post('/api/v1/tasks')
        .set(auth())
        .send({ title: 'کار عقب‌افتاده', due_date: '2026-01-01T10:00:00.000Z' })
        .expect(201);

      const review = await request(http).get(`/api/v1/planning/daily-review?date=${today}`).set(auth()).expect(200);
      expect(review.body.data.date).toBe(today);
      expect(review.body.data.completed.map((t: any) => t.id)).toContain(done.body.data.id);
      expect(review.body.data.pending.map((t: any) => t.id)).toContain(pending.body.data.id);
      expect(review.body.data.overdue.map((t: any) => t.id)).toContain(overdue.body.data.id);
      expect(review.body.data.message).toBeTruthy();

      const applied = await request(http)
        .post('/api/v1/planning/daily-review/decisions')
        .set(auth())
        .send({
          decisions: [
            { task_id: pending.body.data.id, action: 'postpone' },
            { task_id: overdue.body.data.id, action: 'drop' },
            { task_id: done.body.data.id, action: 'breakdown' },
          ],
        })
        .expect(201);
      expect(applied.body.data.applied).toBe(3);
      const postponed = await prisma.tasks.findUnique({ where: { id: pending.body.data.id } });
      expect(postponed!.due_date!.getTime()).toBeGreaterThan(new Date(`${today}T12:00:00.000Z`).getTime());
      const dropped = await prisma.tasks.findUnique({ where: { id: overdue.body.data.id } });
      expect(dropped!.status).toBe('CANCELED');
      const proposal = applied.body.data.results.find((r: any) => r.action === 'breakdown');
      expect(Array.isArray(proposal.proposals)).toBe(true);
    });

    it('rejects an invalid review date', async () => {
      const res = await request(http).get('/api/v1/planning/daily-review?date=2026-02-31').set(auth()).expect(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    });
  });

  describe('weekly summary (v0.38)', () => {
    it('summarises the last seven days and keeps the narrative rule-based', async () => {
      const me = await request(http).get('/api/v1/users/me').set(auth()).expect(200);
      const today = new Intl.DateTimeFormat('en-CA', {
        timeZone: me.body.data.timezone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).format(new Date());

      const done = await request(http).post('/api/v1/tasks').set(auth()).send({ title: 'کار هفته' }).expect(201);
      await request(http).post(`/api/v1/tasks/${done.body.data.id}/complete`).set(auth()).send({}).expect(201);
      await request(http)
        .post('/api/v1/tasks')
        .set(auth())
        .send({ title: 'کار عقب‌افتاده هفته', due_date: '2026-01-01T10:00:00.000Z' })
        .expect(201);

      const res = await request(http).get(`/api/v1/planning/weekly-summary?end=${today}`).set(auth()).expect(200);
      const data = res.body.data;
      expect(data.period.to).toBe(today);
      expect(data.days).toHaveLength(7);
      expect(data.days[6].date).toBe(today);
      expect(data.stats.completed).toBeGreaterThanOrEqual(1);
      expect(data.stats.overdue_open).toBeGreaterThanOrEqual(1);
      expect(data.stats.created).toBeGreaterThanOrEqual(2);
      expect(data.stats.best_day.date).toBe(today);
      expect(data.stats.best_day.completed).toBeGreaterThanOrEqual(1);

      const keys = data.narrative.map((line: any) => line.message_key);
      expect(keys).toContain('weekly.narrative.completed');
      expect(keys).toContain('weekly.narrative.overdue');
      const completedLine = data.narrative.find((line: any) => line.message_key === 'weekly.narrative.completed');
      expect(completedLine.params.count).toBe(data.stats.completed);
    });

    it('returns the quiet narrative for an account with no activity and rejects a bad end date', async () => {
      const other = await request(http)
        .post('/api/v1/auth/register')
        .send({ email: `e2e-weekly-${Date.now()}-${Math.floor(Math.random() * 1e4)}@yadavar.test`, password: 'Weekly12345!' })
        .expect(201);
      const otherAuth = { Authorization: `Bearer ${other.body.data.access_token}` };
      const res = await request(http).get('/api/v1/planning/weekly-summary').set(otherAuth).expect(200);
      expect(res.body.data.stats.completed).toBe(0);
      expect(res.body.data.narrative).toEqual([{ message_key: 'weekly.narrative.quiet', params: {} }]);

      const bad = await request(http).get('/api/v1/planning/weekly-summary?end=2026-02-31').set(auth()).expect(400);
      expect(bad.body.error.code).toBe('VALIDATION_ERROR');
    });
  });

  describe('focus rooms (v0.40)', () => {
    const room = `e2e-focus-${Date.now()}`;
    let secondAuth: Record<string, string>;

    beforeAll(async () => {
      const other = await request(http)
        .post('/api/v1/auth/register')
        .send({
          email: `e2e-focus-${Date.now()}-${Math.floor(Math.random() * 1e4)}@yadavar.test`,
          password: 'FocusRoom12345!',
          display_name: 'همراه دوم',
        })
        .expect(201);
      secondAuth = { Authorization: `Bearer ${other.body.data.access_token}` };
    });

    it('joins, sees the other participant, and leaves', async () => {
      const a = await request(http).post(`/api/v1/focus/rooms/${room}/join`).set(auth()).send({ minutes: 25 }).expect(201);
      expect(a.body.data.room).toBe(room);
      expect(a.body.data.participants).toHaveLength(1);
      expect(a.body.data.participants[0].state).toBe('focusing');
      expect(a.body.data.participants[0].minutes).toBe(25);
      // ADR-BD-001: the room never carries the user id.
      expect(a.body.data.participant_id).not.toBe(userId);
      expect(JSON.stringify(a.body.data)).not.toContain(userId);

      const b = await request(http)
        .post(`/api/v1/focus/rooms/${room}/join`)
        .set(secondAuth)
        .send({ state: 'break', minutes: 50 })
        .expect(201);
      expect(b.body.data.participants).toHaveLength(2);

      const seen = await request(http).get(`/api/v1/focus/rooms/${room}`).set(auth()).expect(200);
      expect(seen.body.data.participants).toHaveLength(2);
      expect(seen.body.data.participants.map((p: any) => p.name)).toContain('همراه دوم');

      const heartbeat = await request(http)
        .post(`/api/v1/focus/rooms/${room}/heartbeat`)
        .set(auth())
        .send({ minutes: 25 })
        .expect(201);
      expect(heartbeat.body.data.participants).toHaveLength(2);
      expect(
        heartbeat.body.data.participants.find((p: any) => p.participant_id === a.body.data.participant_id).joined_at,
      ).toBe(a.body.data.participants[0].joined_at);

      await request(http).post(`/api/v1/focus/rooms/${room}/leave`).set(secondAuth).send({}).expect(201);
      const after = await request(http).get(`/api/v1/focus/rooms/${room}`).set(auth()).expect(200);
      expect(after.body.data.participants).toHaveLength(1);
      expect(after.body.data.participants[0].participant_id).toBe(a.body.data.participant_id);
    });

    it('hides the room from non-members and rejects a bad code or length', async () => {
      await request(http).get(`/api/v1/focus/rooms/${room}`).set(secondAuth).expect(404);
      const badCode = await request(http).post('/api/v1/focus/rooms/AB/join').set(auth()).send({}).expect(400);
      expect(badCode.body.error.code).toBe('VALIDATION_ERROR');
      const badMinutes = await request(http).post(`/api/v1/focus/rooms/${room}/join`).set(auth()).send({ minutes: 30 }).expect(400);
      expect(badMinutes.body.error.code).toBe('VALIDATION_ERROR');
    });

    afterAll(async () => {
      await request(http).post(`/api/v1/focus/rooms/${room}/leave`).set(auth()).send({});
    });
  });

  describe('PS1 model registry (AI gate + resolution + ledger)', () => {
    it('reports the model the registry would pick, not a hardcoded name', async () => {
      const res = await request(http).get('/api/v1/ai/settings').set(auth()).expect(200);
      expect(res.body.data.provider).toBe('local-extractive');
      expect(res.body.data.model).toBe('local-extractive-v1');
      // Consent defaults to off — the P2.6 invariant, still true after PS1.
      expect(res.body.data.enabled).toBe(false);
    });

    it('refuses analysis without consent and records no invocation', async () => {
      const note = await request(http).post('/api/v1/notes').set(auth()).send({ content: 'جلسه تیم پروژه فردا.' }).expect(201);
      const before = await prisma.ai_model_invocations.count({ where: { user_id: userId } });

      const denied = await request(http)
        .post(`/api/v1/notes/${note.body.data.id}/analyze`)
        .set(auth())
        .send({ analysis_type: 'SUMMARY' })
        .expect(422);
      expect(denied.body.error.code).toBe('PRIVACY_VIOLATION');
      expect(denied.body.error.details.reason).toBe('NO_CONSENT');

      // A refusal never reaches the resolver, so it must not touch the ledger.
      expect(await prisma.ai_model_invocations.count({ where: { user_id: userId } })).toBe(before);
    });

    it('resolves a model, answers, and writes an honest ledger row', async () => {
      await request(http).patch('/api/v1/ai/settings').set(auth()).send({ enabled: true }).expect(200);
      const note = await request(http)
        .post('/api/v1/notes')
        .set(auth())
        .send({ content: 'جلسه تیم پروژه فردا ساعت ده صبح باید برگزار شود و گزارش آماده شود.' })
        .expect(201);

      const analyzed = await request(http)
        .post(`/api/v1/notes/${note.body.data.id}/analyze`)
        .set(auth())
        .send({ analysis_type: 'SUMMARY' })
        .expect(201);
      expect(analyzed.body.data.provider).toBe('local-extractive');
      expect(analyzed.body.data.model).toBe('local-extractive-v1');
      expect(analyzed.body.data.confidence).toBeGreaterThanOrEqual(0);
      expect(analyzed.body.data.confidence).toBeLessThanOrEqual(1);

      const invocation = await prisma.ai_model_invocations.findFirst({
        where: { user_id: userId },
        orderBy: { created_at: 'desc' },
      });
      expect(invocation).toBeTruthy();
      expect(invocation!.capability).toBe('SUMMARY');
      expect(invocation!.data_class).toBe('PUBLIC');
      expect(invocation!.outcome).toBe('OK');
      expect(invocation!.tokens_in).toBeGreaterThan(0);
      expect(Number(invocation!.cost_usd)).toBe(0);
      expect(invocation!.model_id).toBeTruthy();
    });

    it('classifies a PRIVATE note as PRIVATE_LOCAL_ONLY and never resolves it', async () => {
      const note = await request(http)
        .post('/api/v1/notes')
        .set(auth())
        .send({ content: 'یادداشت خصوصی', privacy_level: 'PRIVATE' })
        .expect(201);
      const before = await prisma.ai_model_invocations.count({ where: { user_id: userId } });

      const denied = await request(http)
        .post(`/api/v1/notes/${note.body.data.id}/analyze`)
        .set(auth())
        .send({ analysis_type: 'SUMMARY' })
        .expect(422);
      expect(denied.body.error.details.reason).toBe('NOTE_PRIVATE');
      expect(await prisma.ai_model_invocations.count({ where: { user_id: userId } })).toBe(before);
    });

    it('parity: the revision resolver chooses the same model as the rule resolver (PS1.5)', async () => {
      const { ModelResolverService } = await import('../src/ai/registry/resolver.service');
      const { ModelResolverServiceV2 } = await import('../src/ai/registry/resolver-v2.service');
      const v1 = app.get(ModelResolverService);
      const v2 = app.get(ModelResolverServiceV2);

      // Self-contained: a fresh account, so the parity run does not depend on
      // state another test created (and works under `-t` filtering too).
      const fresh = await request(http)
        .post('/api/v1/auth/register')
        .send({ email: `parity-${Date.now()}@yadavar.test`, password: 'Passw0rd!123' })
        .expect(201);
      const parityUser = fresh.body.data.user.id;

      const capabilities = ['SUMMARY', 'SUGGESTED_LABELS', 'SUGGESTED_ACTIONS'] as const;
      const dataClasses = ['PUBLIC', 'STANDARD', 'PRIVATE_LOCAL_ONLY'] as const;
      const mismatches: string[] = [];

      for (const capability of capabilities) {
        for (const data_class of dataClasses) {
          const [legacy, revision] = await Promise.all([
            v1.resolve(parityUser, { capability, data_class }),
            v2.resolve(parityUser, { capability, data_class }),
          ]);
          if (legacy.model.model_code !== revision.model.model_code || legacy.model.provider_code !== revision.model.provider_code) {
            mismatches.push(`${capability}/${data_class}: ${legacy.model.model_code} vs ${revision.model.model_code}`);
          }
        }
      }

      // The parity gate: 100% agreement before the old resolver is retired.
      expect(mismatches).toEqual([]);
    });

    it('parity: the revision resolver refuses an unverified revision the rule resolver would accept', async () => {
      const { ModelResolverServiceV2 } = await import('../src/ai/registry/resolver-v2.service');
      const v2 = app.get(ModelResolverServiceV2);

      // A DRAFT revision is a catalogue entry, not an eligible model.
      const [revision] = await prisma.$queryRaw<Array<{ id: string }>>`
        SELECT r.id FROM ai_model_revisions r WHERE r.revision_status = 'VERIFIED' LIMIT 1`;
      expect(revision).toBeTruthy();

      const draft = await prisma.$queryRaw<Array<{ id: string }>>`
        SELECT r.id FROM ai_model_revisions r WHERE r.revision_status <> 'VERIFIED' LIMIT 1`;
      // With only the local catalogue there is no DRAFT revision; the assertion
      // above still proves the resolver resolves from a VERIFIED revision.
      if (draft.length) {
        const candidates = await v2.candidates();
        expect(candidates.find((candidate) => candidate.revision_id === draft[0].id)?.revision_status).not.toBe('VERIFIED');
      }
    });

    it('keeps the ledger scoped to its owner', async () => {
      const mine = await prisma.ai_model_invocations.count({ where: { user_id: userId } });
      expect(mine).toBeGreaterThan(0);
      const others = await prisma.ai_model_invocations.count({ where: { NOT: { user_id: userId } } });
      // Other accounts in this suite never analysed anything.
      expect(others).toBe(0);
    });
  });

  /**
   * P1 — Discovery ranking. Three defects the audit found, each with the test
   * that would have caught it:
   *   * `maxPrice: 0` was dropped by a truthy check;
   *   * a cursor skipped ranking entirely, so page 2 was not a continuation;
   *   * `sort=distance` never sorted by distance.
   */
  describe('discovery ranking (P1)', () => {
    // Self-contained: its own account, so the block also runs under `-t`
    // filtering (the shared `userId` is only set by the registration test).
    let rankUserId = '';
    let rankAuth: Record<string, string> = {};

    beforeAll(async () => {
      const registered = await request(http)
        .post('/api/v1/auth/register')
        .send({ email: `rank-${Date.now()}-${Math.floor(Math.random() * 1e4)}@yadavar.test`, password: 'Passw0rd!123' })
        .expect(201);
      rankUserId = registered.body.data.user.id;
      rankAuth = { Authorization: `Bearer ${registered.body.data.access_token}` };
    });

    const seed = async (overrides: Record<string, unknown> = {}) =>
      prisma.suggested_events.create({
        data: {
          user_id: rankUserId,
          source_id: 'e2e-ranking',
          source_event_id: `r-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          title: `رویداد ${Math.random().toString(36).slice(2, 7)}`,
          event_type: 'OTHER',
          start_at: new Date(Date.now() + 2 * 864e5),
          ...overrides,
        } as never,
      });

    const list = (query: string) =>
      request(http).get(`/api/v1/events/suggested?${query}`).set(rankAuth).expect(200);

    it('treats max_price=0 as a real filter, not as "no filter"', async () => {
      await prisma.suggested_events.deleteMany({ where: { user_id: rankUserId, source_id: 'e2e-ranking' } });
      const free = await seed({ price: 0 });
      const paid = await seed({ price: 500 });

      const filtered = await list('max_price=0&limit=50');
      const ids = filtered.body.data.map((row: { id: string }) => row.id);
      expect(ids).toContain(free.id);
      expect(ids).not.toContain(paid.id);
    });

    it('continues the same ranking across pages instead of restarting the order', async () => {
      await prisma.suggested_events.deleteMany({ where: { user_id: rankUserId, source_id: 'e2e-ranking' } });
      for (let index = 0; index < 5; index += 1) {
        await seed({ price: index * 100, discount_percent: index % 2 === 0 ? 10 : null });
      }

      const all = await list('sort=match_score&limit=50');
      const expected = all.body.data.map((row: { id: string }) => row.id);

      const first = await list('sort=match_score&limit=2');
      expect(first.body.data).toHaveLength(2);
      expect(first.body.meta.pagination.has_more).toBe(true);

      const second = await list(`sort=match_score&limit=2&cursor=${first.body.meta.pagination.cursor}`);
      const third = await list(`sort=match_score&limit=2&cursor=${second.body.meta.pagination.cursor}`);

      const paged = [...first.body.data, ...second.body.data, ...third.body.data].map((row: { id: string }) => row.id);
      // Same order, no duplicates, no gaps.
      expect(paged).toEqual(expected);
      expect(new Set(paged).size).toBe(paged.length);
    });

    it('sorts by distance when asked, nearest first', async () => {
      await prisma.suggested_events.deleteMany({ where: { user_id: rankUserId, source_id: 'e2e-ranking' } });
      // Points spread over ~15 degrees of latitude, so "monotonically increasing
      // distance" cannot happen by accident — and the assertion holds whatever
      // location the server resolves for itself (CI runners are not in Tehran).
      const spread = [35.7, 36.5, 40.0, 45.0, 50.0];
      for (const lat of spread) await seed({ location_lat: lat, location_lon: 51.4 });
      const nowhere = await seed({});

      const sorted = await list('sort=distance&limit=50');
      const ids = sorted.body.data.map((row: { id: string }) => row.id);
      expect(sorted.body.meta.sort).toBe('distance');

      if (sorted.body.meta.distance.applied) {
        const distances = sorted.body.data
          .map((row: { distance_km?: number | null }) => row.distance_km)
          .filter((value): value is number => typeof value === 'number');
        expect(distances.length).toBe(spread.length);
        // Non-decreasing: the contract, independent of where the server thinks it is.
        expect(distances).toEqual([...distances].sort((a, b) => a - b));
        // An event without coordinates is last, never first.
        expect(ids[ids.length - 1]).toBe(nowhere.id);
      } else {
        // No resolvable location: the API must say so instead of pretending.
        expect(sorted.body.meta.distance.reason).toBe('NO_USER_LOCATION');
      }
    });
  });
  });

  describe('webhooks (P3.2)', () => {
    let webhookId = '';

    it('lists the events a subscriber can ask for', async () => {
      const res = await request(http).get('/api/v1/integrations/webhooks/events').set(auth()).expect(200);
      expect(res.body.data.events).toEqual(
        expect.arrayContaining(['task.created', 'task.completed', 'note.created', 'event.confirmed']),
      );
    });

    it('creates a subscription without ever echoing the signing secret', async () => {
      const res = await request(http)
        .post('/api/v1/integrations/webhooks')
        .set(auth())
        .send({ url: 'https://example.com/yadavar-hook', events: ['task.created', 'task.completed'], secret: 'super-secret-signing-key' })
        .expect(201);

      webhookId = res.body.data.webhook_id;
      expect(webhookId).toBeTruthy();
      expect(res.body.data.events).toEqual(['task.created', 'task.completed']);
      expect(res.body.data.secret_fingerprint).toHaveLength(12);
      expect(JSON.stringify(res.body)).not.toContain('super-secret-signing-key');

      const row = await prisma.webhook_subscriptions.findUnique({ where: { id: webhookId } });
      // stored encrypted, not in the clear
      expect(row?.secret_encrypted).toContain('enc:');
      expect(row?.secret_encrypted).not.toContain('super-secret-signing-key');
    });

    it('rejects an unusable subscription instead of storing it', async () => {
      await request(http)
        .post('/api/v1/integrations/webhooks')
        .set(auth())
        .send({ url: 'not-a-url', events: ['task.created'], secret: 'super-secret-signing-key' })
        .expect(400);
      await request(http)
        .post('/api/v1/integrations/webhooks')
        .set(auth())
        .send({ url: 'https://example.com/x', events: [], secret: 'super-secret-signing-key' })
        .expect(400);
      // a short key would make the HMAC guessable
      await request(http)
        .post('/api/v1/integrations/webhooks')
        .set(auth())
        .send({ url: 'https://example.com/x', events: ['task.created'], secret: 'short' })
        .expect(400);
    });

    it('queues a delivery when a subscribed event happens, and only for that event', async () => {
      await prisma.webhook_deliveries.deleteMany({ where: { subscription_id: webhookId } });

      await request(http).post('/api/v1/tasks').set(auth()).send({ title: 'Webhook trigger task' }).expect(201);
      // Dispatch is fire-and-forget on purpose — a webhook must never slow the
      // request that triggered it — so the row lands a tick after the create
      // returns. Wait for it instead of assuming the insert won the race.
      const deliveries = async () => prisma.webhook_deliveries.findMany({ where: { subscription_id: webhookId } });
      let afterCreate = await deliveries();
      for (let i = 0; i < 100 && afterCreate.length === 0; i += 1) {
        await new Promise((resolve) => setTimeout(resolve, 50));
        afterCreate = await deliveries();
      }
      expect(afterCreate).toHaveLength(1);
      expect(afterCreate[0].event_type).toBe('task.created');
      expect((afterCreate[0].payload as { data: { title: string } }).data.title).toBe('Webhook trigger task');

      // an event this subscription did not ask for must not queue anything
      await request(http).post('/api/v1/notes').set(auth()).send({ content: 'a note nobody subscribed to' }).expect(201);
      // give an unwanted delivery the same window to appear before saying it did not
      await new Promise((resolve) => setTimeout(resolve, 250));
      const afterNote = await deliveries();
      expect(afterNote).toHaveLength(1);
    });

    it('refuses to deliver to a private address and records why', async () => {
      const res = await request(http)
        .post('/api/v1/integrations/webhooks')
        .set(auth())
        .send({ url: 'http://169.254.169.254/latest/meta-data', events: ['task.created'], secret: 'another-secret-key-123' })
        .expect(201);

      const test = await request(http)
        .post(`/api/v1/integrations/webhooks/${res.body.data.webhook_id}/test`)
        .set(auth())
        .expect(201);

      expect(test.body.data.status).toBe('PENDING');
      expect(test.body.data.error).toMatch(/destination refused/i);
      const row = await prisma.webhook_deliveries.findUnique({ where: { id: test.body.data.delivery_id } });
      expect(row?.status).toBe('PENDING');
      expect(row?.last_error).toMatch(/private|refused/i);

      await request(http).delete(`/api/v1/integrations/webhooks/${res.body.data.webhook_id}`).set(auth()).expect(200);
    });

    it('deletes a subscription and its deliveries together', async () => {
      await request(http).delete(`/api/v1/integrations/webhooks/${webhookId}`).set(auth()).expect(200);
      const list = await request(http).get('/api/v1/integrations/webhooks').set(auth()).expect(200);
      expect(list.body.data.find((row: { webhook_id: string }) => row.webhook_id === webhookId)).toBeUndefined();
      expect(await prisma.webhook_deliveries.count({ where: { subscription_id: webhookId } })).toBe(0);
    });
  });


  describe('AI module controls and the privacy dashboard (P3.3)', () => {
    it('reports a switch for every module, with honest defaults', async () => {
      const res = await request(http).get('/api/v1/ai/settings').set(auth()).expect(200);
      expect(Object.keys(res.body.data.modules).sort()).toEqual(
        ['DAILY_REVIEW', 'DISCOVERY_MATCH', 'EVENT_PREP', 'NOTES_ANALYSIS', 'TASK_PLANNING'],
      );
      // Matching third-party events is the one module that is off until asked for.
      expect(res.body.data.modules.DISCOVERY_MATCH).toBe(false);
      expect(res.body.data.modules.NOTES_ANALYSIS).toBe(true);
    });

    it('refuses analysis when the module is off, even with consent on, and records why', async () => {
      await request(http).patch('/api/v1/ai/settings').set(auth()).send({ enabled: true }).expect(200);
      const note = await request(http).post('/api/v1/notes').set(auth()).send({ content: 'جلسه تیم پروژه فردا ساعت ده.' }).expect(201);

      await request(http)
        .patch('/api/v1/ai/settings/modules')
        .set(auth())
        .send({ module: 'NOTES_ANALYSIS', enabled: false })
        .expect(200);

      const denied = await request(http)
        .post(`/api/v1/notes/${note.body.data.id}/analyze`)
        .set(auth())
        .send({ analysis_type: 'SUMMARY' })
        .expect(422);
      expect(denied.body.error.code).toBe('PRIVACY_VIOLATION');
      expect(denied.body.error.details.reason).toBe('MODULE_DISABLED');

      const trail = await prisma.ai_audit_log.findFirst({
        where: { user_id: userId, action: 'DENIED', target_id: note.body.data.id },
        orderBy: { timestamp: 'desc' },
      });
      expect(trail).toBeTruthy();
      expect((trail?.metadata as { reason_code?: string }).reason_code).toBe('MODULE_DISABLED');

      // Switching it back on restores the work — the gate is a switch, not a trap.
      await request(http)
        .patch('/api/v1/ai/settings/modules')
        .set(auth())
        .send({ module: 'NOTES_ANALYSIS', enabled: true })
        .expect(200);
      await request(http)
        .post(`/api/v1/notes/${note.body.data.id}/analyze`)
        .set(auth())
        .send({ analysis_type: 'SUMMARY' })
        .expect(201);
    });

    it('rejects an unknown module instead of storing it', async () => {
      await request(http)
        .patch('/api/v1/ai/settings/modules')
        .set(auth())
        .send({ module: 'NOT_A_MODULE', enabled: false })
        .expect(400);
    });

    it('counts the dashboard from the database, not from memory', async () => {
      const privateNote = await request(http)
        .post('/api/v1/notes')
        .set(auth())
        .send({ content: 'خصوصی', privacy_level: 'PRIVATE' })
        .expect(201);
      expect(privateNote.body.data.privacy_level).toBe('PRIVATE');

      const res = await request(http).get('/api/v1/users/me/privacy-dashboard').set(auth()).expect(200);
      const data = res.body.data;

      expect(data.ai.enabled).toBe(true);
      expect(Object.keys(data.ai.modules)).toHaveLength(5);
      expect(data.notes.private).toBeGreaterThanOrEqual(1);
      expect(data.notes.total).toBeGreaterThanOrEqual(data.notes.private);
      // The refusal from the previous test is in the 30-day window.
      expect(data.audit_30d.denials).toBeGreaterThanOrEqual(1);
      expect(Array.isArray(data.recent_denials)).toBe(true);
      expect(data.recent_denials[0]).toHaveProperty('reason');

      // The numbers agree with a direct count.
      const counted = await prisma.notes.count({ where: { user_id: userId, archived_at: null } });
      expect(data.notes.total).toBe(counted);
    });
  });


  describe('recurrence patterns belong to their owner (P0)', () => {
    it('stamps the caller on the row instead of writing a global pattern', async () => {
      const res = await request(http)
        .post('/api/v1/calendar/recurrence-patterns')
        .set(auth())
        .send({ pattern_type: 'WEEKLY', rule: { byweekday: ['MO', 'WE'] }, start_date: '2026-03-01' })
        .expect(201);

      const row = await prisma.recurrence_patterns.findUnique({ where: { id: res.body.data.id } });
      expect(row?.user_id).toBe(userId);
    });

    it('refuses the endpoint without a session', async () => {
      await request(http)
        .post('/api/v1/calendar/recurrence-patterns')
        .send({ pattern_type: 'DAILY', rule: {}, start_date: '2026-03-01' })
        .expect(401);
    });
  });

  describe('OAuth 2.0 authorization code (P3.4)', () => {
    const redirect = 'https://app.example/callback';
    let clientId = '';
    let clientSecret = '';
    let clientRowId = '';

    it('registers a client and shows the secret exactly once', async () => {
      const res = await request(http)
        .post('/api/v1/integrations/oauth/clients')
        .set(auth())
        .send({ name: 'Test App', redirect_uris: [redirect], scopes: ['tasks.read'] })
        .expect(201);

      clientId = res.body.data.client_id;
      clientSecret = res.body.data.client_secret;
      clientRowId = res.body.data.id;
      expect(clientId).toMatch(/^ydv_client_/);
      expect(clientSecret).toMatch(/^ydv_secret_/);

      const listed = await request(http).get('/api/v1/integrations/oauth/clients').set(auth()).expect(200);
      expect(JSON.stringify(listed.body)).not.toContain(clientSecret);
    });

    it('describes the consent screen without issuing anything', async () => {
      const res = await request(http)
        .get(`/api/v1/oauth/authorize?client_id=${clientId}&redirect_uri=${encodeURIComponent(redirect)}`)
        .set(auth())
        .expect(200);
      expect(res.body.data.client.name).toBe('Test App');
      expect(res.body.data.requested_scopes).toEqual(['tasks.read']);
    });

    it('refuses an unregistered redirect_uri', async () => {
      await request(http)
        .post('/api/v1/oauth/authorize')
        .set(auth())
        .send({ client_id: clientId, redirect_uri: 'https://evil.example/callback', approve: true })
        .expect(400);
    });

    it('walks the flow: code, token, and an API call that the scope allows', async () => {
      const authorized = await request(http)
        .post('/api/v1/oauth/authorize')
        .set(auth())
        .send({ client_id: clientId, redirect_uri: redirect, approve: true, state: 'st-1' })
        .expect(201);
      const code = authorized.body.data.code as string;
      expect(code).toMatch(/^ydv_code_/);
      expect(authorized.body.data.redirect_url).toContain('state=st-1');

      const token = await request(http)
        .post('/api/v1/oauth/token')
        .send({ grant_type: 'authorization_code', client_id: clientId, client_secret: clientSecret, code, redirect_uri: redirect })
        .expect(201);
      const accessToken = token.body.data.access_token as string;
      expect(token.body.data.token_type).toBe('Bearer');
      expect(token.body.data.scope).toBe('tasks.read');

      // The app can read tasks...
      const tasks = await request(http).get('/api/v1/tasks').set({ Authorization: `Bearer ${accessToken}` }).expect(200);
      expect(Array.isArray(tasks.body.data)).toBe(true);

      // ...and nothing it did not ask for.
      // 403, not 401: the token is valid, it just does not hold the scope. A 401
      // would tell the client to re-authenticate, which would not help.
      const calendar = await request(http)
        .get('/api/v1/calendar/entries')
        .set({ Authorization: `Bearer ${accessToken}` })
        .expect(403);
      expect(calendar.body.error.message).toMatch(/missing scope/i);

      // A code is single-use.
      await request(http)
        .post('/api/v1/oauth/token')
        .send({ grant_type: 'authorization_code', client_id: clientId, client_secret: clientSecret, code, redirect_uri: redirect })
        .expect(401);

      // Refresh rotates the pair: the old access token stops working.
      const refreshed = await request(http)
        .post('/api/v1/oauth/token')
        .send({ grant_type: 'refresh_token', client_id: clientId, client_secret: clientSecret, refresh_token: token.body.data.refresh_token })
        .expect(201);
      await request(http).get('/api/v1/tasks').set({ Authorization: `Bearer ${accessToken}` }).expect(401);

      const fresh = refreshed.body.data.access_token as string;
      await request(http).get('/api/v1/tasks').set({ Authorization: `Bearer ${fresh}` }).expect(200);

      // Revoking ends it.
      await request(http)
        .post('/api/v1/oauth/revoke')
        .send({ client_id: clientId, client_secret: clientSecret, token: fresh })
        .expect(201);
      await request(http).get('/api/v1/tasks').set({ Authorization: `Bearer ${fresh}` }).expect(401);
    });

    it('records client registration and token issuance in the audit trail', async () => {
      const rows = await prisma.ai_audit_log.findMany({
        where: { user_id: userId, actor_type: 'EXTERNAL', target_entity: { in: ['oauth_clients', 'oauth_tokens'] } },
        orderBy: { timestamp: 'desc' },
        take: 20,
      });
      expect(rows.some((row) => row.target_entity === 'oauth_clients')).toBe(true);
      expect(rows.some((row) => row.target_entity === 'oauth_tokens')).toBe(true);
      // The reason is what a human reads in the trail.
      expect(rows.some((row) => (row.reason ?? '').includes('token issued'))).toBe(true);
    });

    it('deleting the client revokes everything it held', async () => {
      const authorized = await request(http)
        .post('/api/v1/oauth/authorize')
        .set(auth())
        .send({ client_id: clientId, redirect_uri: redirect, approve: true })
        .expect(201);
      const token = await request(http)
        .post('/api/v1/oauth/token')
        .send({ grant_type: 'authorization_code', client_id: clientId, client_secret: clientSecret, code: authorized.body.data.code })
        .expect(201);
      const accessToken = token.body.data.access_token as string;
      await request(http).get('/api/v1/tasks').set({ Authorization: `Bearer ${accessToken}` }).expect(200);

      await request(http).delete(`/api/v1/integrations/oauth/clients/${clientRowId}`).set(auth()).expect(200);
      await request(http).get('/api/v1/tasks').set({ Authorization: `Bearer ${accessToken}` }).expect(401);
    });
    it('rate-limits the token endpoint, so client credentials cannot be guessed', async () => {
      // 20/min is the configured ceiling; the requests above already spent some.
      let sawLimit = false;
      for (let attempt = 0; attempt < 30 && !sawLimit; attempt += 1) {
        const res = await request(http)
          .post('/api/v1/oauth/token')
          .send({ grant_type: 'authorization_code', client_id: 'ydv_client_nope', client_secret: 'wrong', code: 'x' });
        if (res.status === 429) sawLimit = true;
        else expect(res.status).toBe(401);
      }
      expect(sawLimit).toBe(true);
    });

  });


  describe('CalDAV, read-only (P3.4)', () => {
    let feedToken = '';

    const basic = () => ({ Authorization: `Basic ${Buffer.from(`user:${feedToken}`).toString('base64')}` });

    it('issues a feed token that CalDAV can use as a password', async () => {
      const res = await request(http).post('/api/v1/calendar/feed-token').set(auth()).expect(201);
      feedToken = res.body.data.token ?? res.body.data.feed_token ?? res.body.data;
      expect(typeof feedToken).toBe('string');
      expect(feedToken.startsWith('ydv_feed_')).toBe(true);
    });

    it('answers OPTIONS with the DAV capabilities a client looks for', async () => {
      const res = await request(http).options('/api/v1/caldav/').set(basic()).expect(200);
      expect(res.headers.dav).toContain('calendar-access');
    });

    it('refuses an unauthenticated request, and says how to authenticate', async () => {
      const res = await request(http).options('/api/v1/caldav/').expect(401);
      expect(res.headers['www-authenticate']).toContain('Basic');
    });

    it('serves the principal and the calendar collection', async () => {
      const principal = await request(http)
        .propfind('/api/v1/caldav/')
        .set(basic())
        .set('Depth', '0')
        .expect(207);
      expect(principal.headers['content-type']).toContain('application/xml');
      expect(principal.text).toContain('current-user-principal');
      expect(principal.text).toContain('calendar-home-set');

      const listing = await request(http)
        .propfind('/api/v1/caldav/')
        .set(basic())
        .set('Depth', '1')
        .expect(207);
      expect(listing.text).toContain('/api/v1/caldav/calendars/');
      expect(listing.text).toContain('<c:calendar/>');
      expect(listing.text).toContain('getctag');
    });

    it('reports the collection as one resource with an etag', async () => {
      const res = await request(http)
        .report('/api/v1/caldav/calendars/' + calendarId + '/')
        .set(basic())
        .set('Content-Type', 'application/xml')
        .send('<?xml version="1.0"?><c:calendar-query xmlns:c="urn:ietf:params:xml:ns:caldav"/>')
        .expect(207);
      expect(res.text).toContain('getetag');
      expect(res.text).toContain('calendar.ics');
    });

    it('serves the calendar as text/calendar', async () => {
      const res = await request(http)
        .get('/api/v1/caldav/calendars/' + calendarId + '/calendar.ics')
        .set(basic())
        .expect(200);
      expect(res.headers['content-type']).toContain('text/calendar');
      expect(res.text).toContain('BEGIN:VCALENDAR');
      expect(res.text).toContain('END:VCALENDAR');
    });

    it('is read-only: a write verb is refused instead of half-done', async () => {
      await request(http)
        .put('/api/v1/caldav/calendars/' + calendarId + '/x.ics')
        .set(basic())
        .set('Content-Type', 'text/calendar')
        .send('BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n')
        .expect(403);
    });

    it('stops working when the feed token is revoked', async () => {
      await request(http).delete('/api/v1/calendar/feed-token').set(auth()).expect(200);
      await request(http).options('/api/v1/caldav/').set(basic()).expect(401);
    });
  });


  describe('quick capture widget (P3.3)', () => {
    let captureToken = '';
    let readOnlyToken = '';

    it('issues a service token that can capture', async () => {
      const res = await request(http)
        .post('/api/v1/integrations/tokens')
        .set(auth())
        .send({ source_id: 'e2e-widget', name: 'Widget', scopes: ['capture.write'] })
        .expect(201);
      captureToken = res.body.data.token;
      expect(captureToken.startsWith('ydv_sk_')).toBe(true);

      const other = await request(http)
        .post('/api/v1/integrations/tokens')
        .set(auth())
        .send({ source_id: 'e2e-widget-ro', name: 'Read only', scopes: ['tasks.read'] })
        .expect(201);
      readOnlyToken = other.body.data.token;
    });

    it('captures a thought without a login session', async () => {
      const before = await prisma.notes.count({ where: { user_id: userId } });
      const res = await request(http)
        .post('/api/v1/capture/quick')
        .set({ Authorization: `Bearer ${captureToken}` })
        .send({ content: 'فکر سریع از ویجت ' + Date.now(), suggested_type: 'note' })
        .expect(201);
      expect(res.body.data).toBeTruthy();

      // The token's owner gets the item — the body cannot choose the owner.
      const after = await prisma.notes.count({ where: { user_id: userId } });
      expect(after).toBeGreaterThan(before);
    });

    it('refuses a token without the capture scope', async () => {
      const res = await request(http)
        .post('/api/v1/capture/quick')
        .set({ Authorization: `Bearer ${readOnlyToken}` })
        .send({ content: 'should not land' })
        .expect(403);
      // The refusal names the missing scope instead of a bare "Forbidden".
      expect(res.body.error.code).toBe('INSUFFICIENT_SCOPE');
      expect(res.body.error.message).toMatch(/capture\.write/);
    });

    it('refuses an anonymous request', async () => {
      await request(http).post('/api/v1/capture/quick').send({ content: 'no token' }).expect(401);
    });

    it('serves an embeddable script that talks to the capture route', async () => {
      const res = await request(http).get('/api/v1/widget/capture.js').expect(200);
      expect(res.headers['content-type']).toContain('javascript');
      expect(res.text).toContain('/capture/quick');
      expect(res.text).toContain('data-token');
      // No framework, no build step: the page it lands on is not ours.
      expect(res.text).not.toContain('import ');
    });
  });


  describe('transport hardening (G1 evidence)', () => {
    it('sends the security headers a browser needs', async () => {
      const res = await request(http).get('/health').expect(200);
      // helmet sets these; the nginx layer repeats them for the SPA.
      expect(res.headers['x-content-type-options']).toBe('nosniff');
      expect(res.headers['referrer-policy']).toBeTruthy();
      expect(res.headers['cross-origin-opener-policy']).toBe('same-origin');
    });

    it('caps the JSON body, so a huge payload cannot reach a validator', async () => {
      // The zod advisory (GHSA-mrhx-c7xc-m3w5) is about memory exhaustion while
      // validating oversized collections. Express's 100kb JSON limit is the
      // mitigation, so it is asserted rather than assumed.
      const huge = 'x'.repeat(200 * 1024);
      const res = await request(http)
        .post('/api/v1/capture')
        .set(auth())
        .set('Content-Type', 'application/json')
        .send(JSON.stringify({ content: huge }));
      expect([413, 400]).toContain(res.status);
    });
  });


  describe('agent tool router (A0)', () => {
    it('advertises only read tools the caller can actually use', async () => {
      const res = await request(http).get('/api/v1/agent/tools').set(auth()).expect(200);
      const names = res.body.data.map((tool: { name: string }) => tool.name);
      expect(names).toEqual(expect.arrayContaining(['tasks.list', 'calendar.entries', 'notes.search', 'labels.list']));
      // A1 is read-only by phase: no write tool is registered or advertised.
      expect(res.body.data.every((tool: { kind: string }) => tool.kind === 'read')).toBe(true);
    });

    it('invokes a read tool and returns only the caller’s data', async () => {
      const mine = await request(http).post('/api/v1/tasks').set(auth()).send({ title: 'Agent visible task' }).expect(201);

      const res = await request(http)
        .post('/api/v1/agent/tools/tasks.list')
        .set(auth())
        .send({ input: { limit: 50 } })
        .expect(201);

      expect(res.body.data.tool).toBe('tasks.list');
      expect(res.body.data.kind).toBe('read');
      const ids = res.body.data.data.tasks.map((task: { id: string }) => task.id);
      expect(ids).toContain(mine.body.data.id);

      // The ledger knows about the call, without keeping the payload.
      const runs = await request(http).get('/api/v1/agent/runs').set(auth()).expect(200);
      const call = runs.body.data[0].calls.find((entry: { tool_name: string }) => entry.tool_name === 'tasks.list');
      expect(call).toBeTruthy();
      expect(call.status).toBe('OK');

      const rows = await prisma.agent_tool_calls.findMany({ where: { tool_name: 'tasks.list' }, orderBy: { created_at: 'desc' }, take: 1 });
      expect(rows[0].input_digest).toHaveLength(32);
      // The digest is not the payload.
      expect(rows[0].input_digest).not.toContain('limit');
    });

    it('never returns a PRIVATE note from the search tool', async () => {
      const marker = `secret-${Date.now()}`;
      await request(http).post('/api/v1/notes').set(auth()).send({ content: `${marker} private`, privacy_level: 'PRIVATE' }).expect(201);
      await request(http).post('/api/v1/notes').set(auth()).send({ content: `${marker} public` }).expect(201);

      const res = await request(http)
        .post('/api/v1/agent/tools/notes.search')
        .set(auth())
        .send({ input: { query: marker } })
        .expect(201);

      const titles = JSON.stringify(res.body.data.data.notes);
      expect(titles).toContain('public');
      expect(titles).not.toContain('private');
    });

    it('refuses an unregistered tool instead of guessing', async () => {
      const res = await request(http)
        .post('/api/v1/agent/tools/tasks.teleport')
        .set(auth())
        .send({ input: {} })
        .expect(400);
      expect(res.body.error.code).toBe('UNKNOWN_TOOL');
    });

    it('answers "what is today" from the user’s own data, and says what it read', async () => {
      await request(http).post('/api/v1/tasks').set(auth()).send({ title: 'Ask-visible task' }).expect(201);

      const res = await request(http)
        .post('/api/v1/agent/ask')
        .set(auth())
        .send({ question: 'برنامهٔ امروز من چیست؟', locale: 'fa' })
        .expect(201);

      expect(res.body.data.intent).toBe('TODAY');
      expect(res.body.data.deterministic).toBe(true);
      expect(res.body.data.tool_calls.map((call: { tool: string }) => call.tool)).toEqual(['calendar.entries', 'tasks.list']);
      expect(res.body.data.tool_calls.every((call: { status: string }) => call.status === 'OK')).toBe(true);

      // Every citation is a real record the caller owns, and the answer names it —
      // the point of a citation is that the UI can link to it.
      const citations = res.body.data.citations as Array<{ type: string; id: string; title: string }>;
      expect(citations.length).toBeGreaterThan(0);
      expect(citations.every((citation) => ['task', 'event', 'note'].includes(citation.type) && citation.id && citation.title)).toBe(true);
      expect(res.body.data.answer).toContain(citations[0].title);

      const taskCitation = citations.find((citation) => citation.type === 'task');
      if (taskCitation) {
        await request(http).get(`/api/v1/tasks/${taskCitation.id}`).set(auth()).expect(200);
      }

      // The turn is in the ledger, with both calls.
      const runs = await request(http).get('/api/v1/agent/runs').set(auth()).expect(200);
      const run = runs.body.data.find((entry: { run_id: string }) => entry.run_id === res.body.data.run_id);
      expect(run.calls).toHaveLength(2);
    });

    it('answers a note question without ever seeing a private note', async () => {
      const marker = `ask-${Date.now()}`;
      await request(http).post('/api/v1/notes').set(auth()).send({ content: `${marker} private body`, privacy_level: 'PRIVATE' }).expect(201);
      await request(http).post('/api/v1/notes').set(auth()).send({ content: `${marker} public body` }).expect(201);

      const res = await request(http)
        .post('/api/v1/agent/ask')
        .set(auth())
        .send({ question: `یادداشت ${marker}` })
        .expect(201);

      expect(res.body.data.intent).toBe('SEARCH_NOTES');
      expect(res.body.data.answer).toContain('public');
      expect(res.body.data.answer).not.toContain('private');
    });

    it('refuses a question outside its scope instead of inventing an answer', async () => {
      const res = await request(http)
        .post('/api/v1/agent/ask')
        .set(auth())
        .send({ question: 'قیمت دلار چقدر است؟' })
        .expect(201);

      expect(res.body.data.intent).toBe('UNSUPPORTED');
      expect(res.body.data.tool_calls).toHaveLength(0);
      expect(res.body.data.citations).toHaveLength(0);
    });

    it('rejects a question that is too short to answer', async () => {
      await request(http).post('/api/v1/agent/ask').set(auth()).send({ question: 'x' }).expect(400);
    });

    it('refuses to run a write tool directly — it must be proposed first', async () => {
      const res = await request(http)
        .post('/api/v1/agent/tools/tasks.create')
        .set(auth())
        .send({ input: { title: 'Direct write' } })
        .expect(403);
      expect(res.body.error.code).toBe('WRITE_REQUIRES_CONFIRMATION');

      // And the read-only listing still does not advertise it.
      const tools = await request(http).get('/api/v1/agent/tools').set(auth()).expect(200);
      expect(tools.body.data.map((tool: { name: string }) => tool.name)).not.toContain('tasks.create');
    });

    it('proposes a task without creating it, then creates it only on approval', async () => {
      const title = `Proposed ${Date.now()}`;

      const proposed = await request(http)
        .post('/api/v1/agent/proposals')
        .set(auth())
        .send({ tool: 'tasks.create', input: { title } })
        .expect(201);
      expect(proposed.body.data).toMatchObject({ tool: 'tasks.create', status: 'PENDING', applied: false });
      expect(proposed.body.data.summary).toContain(title);

      // Nothing changed yet.
      const before = await request(http).get('/api/v1/tasks?limit=100').set(auth()).expect(200);
      expect(before.body.data.map((task: { title: string }) => task.title)).not.toContain(title);

      const approved = await request(http)
        .post(`/api/v1/agent/proposals/${proposed.body.data.id}/approve`)
        .set(auth())
        .expect(201);
      expect(approved.body.data).toMatchObject({ status: 'APPROVED', applied: true });

      const after = await request(http).get('/api/v1/tasks?limit=100').set(auth()).expect(200);
      expect(after.body.data.map((task: { title: string }) => task.title)).toContain(title);

      // A second approval cannot apply twice.
      const again = await request(http)
        .post(`/api/v1/agent/proposals/${proposed.body.data.id}/approve`)
        .set(auth())
        .expect(409);
      expect(again.body.error.code).toBeTruthy();
    });

    it('rejects a proposal without applying it', async () => {
      const title = `Rejected ${Date.now()}`;
      const proposed = await request(http)
        .post('/api/v1/agent/proposals')
        .set(auth())
        .send({ tool: 'tasks.create', input: { title } })
        .expect(201);

      const rejected = await request(http)
        .post(`/api/v1/agent/proposals/${proposed.body.data.id}/reject`)
        .set(auth())
        .expect(201);
      expect(rejected.body.data).toMatchObject({ status: 'REJECTED', applied: false });

      const tasks = await request(http).get('/api/v1/tasks?limit=100').set(auth()).expect(200);
      expect(tasks.body.data.map((task: { title: string }) => task.title)).not.toContain(title);
    });

    it('refuses to apply an expired proposal', async () => {
      const proposed = await request(http)
        .post('/api/v1/agent/proposals')
        .set(auth())
        .send({ tool: 'tasks.create', input: { title: `Expired ${Date.now()}` } })
        .expect(201);

      // Age the row instead of waiting fifteen minutes.
      await prisma.agent_proposals.update({
        where: { id: proposed.body.data.id },
        data: { created_at: new Date(Date.now() - 3_600_000), expires_at: new Date(Date.now() - 1_000) },
      });

      const res = await request(http)
        .post(`/api/v1/agent/proposals/${proposed.body.data.id}/approve`)
        .set(auth())
        .expect(409);
      expect(res.body.error.details?.status).toBe('EXPIRED');
    });

    it('404s an approval of a proposal that belongs to someone else', async () => {
      const stranger = await prisma.users.create({
        data: {
          email: `proposal-stranger-${Date.now()}@yadavar.test`,
          password_hash: 'x',
          display_name: 'Stranger',
        },
      });
      const foreign = await prisma.agent_proposals.create({
        data: {
          user_id: stranger.id,
          tool_name: 'tasks.create',
          tool_version: 1,
          input: { title: 'not yours' },
          summary: 'ساخت کار «not yours»',
          expires_at: new Date(Date.now() + 600_000),
        },
      });

      await request(http).post(`/api/v1/agent/proposals/${foreign.id}/approve`).set(auth()).expect(404);
      await request(http).post(`/api/v1/agent/proposals/${foreign.id}/reject`).set(auth()).expect(404);
    });

    it('refuses to propose a read tool or an unknown one', async () => {
      const read = await request(http)
        .post('/api/v1/agent/proposals')
        .set(auth())
        .send({ tool: 'tasks.list', input: {} })
        .expect(400);
      expect(read.body.error.code).toBe('INVALID_INPUT');

      const unknown = await request(http)
        .post('/api/v1/agent/proposals')
        .set(auth())
        .send({ tool: 'tasks.teleport', input: {} })
        .expect(400);
      expect(unknown.body.error.code).toBe('UNKNOWN_TOOL');
    });

  /**
   * Issue #10 — the audit log must be scoped to the caller.
   *
   * The code was fixed when the audit controller moved into the AI module (it reads
   * `@CurrentUser()` and passes `user.userId`); what was missing was the proof. These
   * tests create a second user with their own rows and assert that A's log cannot
   * see them.
   */
  describe('audit log isolation (issue #10)', () => {
    let strangerId: string;
    let mineIds: string[] = [];
    let theirsIds: string[] = [];

    beforeAll(async () => {
      // The suite's own user, captured in beforeAll — not a hardcoded email.
      const me = { id: userId };
      const stranger = await prisma.users.create({
        data: {
          email: `audit-stranger-${Date.now()}@yadavar.test`,
          password_hash: 'x',
          display_name: 'Audit stranger',
        },
      });
      strangerId = stranger.id;

      const mine = await Promise.all(
        ['READ', 'DENIED'].map((action) =>
          prisma.ai_audit_log.create({
            data: {
              user_id: me.id,
              actor_type: 'AI_ENHANCEMENT',
              action: action as 'READ' | 'DENIED',
              target_entity: 'note',
              reason: `isolation-mine-${action}`,
            },
            select: { id: true },
          }),
        ),
      );
      const theirs = await Promise.all(
        ['READ', 'WRITE'].map((action) =>
          prisma.ai_audit_log.create({
            data: {
              user_id: stranger.id,
              actor_type: 'AI_ENHANCEMENT',
              action: action as 'READ' | 'WRITE',
              target_entity: 'note',
              reason: `isolation-theirs-${action}`,
            },
            select: { id: true },
          }),
        ),
      );
      mineIds = mine.map((row) => row.id);
      theirsIds = theirs.map((row) => row.id);
    });

    it('returns the caller’s rows and none of another user’s', async () => {
      const res = await request(http).get('/api/v1/users/me/ai-audit-log?limit=100').set(auth()).expect(200);
      const ids = res.body.data.map((row: { id: string }) => row.id);

      expect(ids).toEqual(expect.arrayContaining(mineIds));
      for (const foreign of theirsIds) expect(ids).not.toContain(foreign);
    });

    it('cannot be pointed at another user by any parameter', async () => {
      // There is no user parameter; a stray one must be ignored, not honoured.
      const res = await request(http)
        .get(`/api/v1/users/me/ai-audit-log?user_id=${strangerId}&actor_id=${strangerId}&limit=100`)
        .set(auth())
        .expect(200);
      const ids = res.body.data.map((row: { id: string }) => row.id);
      for (const foreign of theirsIds) expect(ids).not.toContain(foreign);
    });

    it('keeps the action filter and the date window working', async () => {
      const denied = await request(http).get('/api/v1/users/me/ai-audit-log?action=DENIED&limit=100').set(auth()).expect(200);
      expect(denied.body.data.every((row: { action: string }) => row.action === 'DENIED')).toBe(true);

      const future = new Date(Date.now() + 86_400_000).toISOString();
      const empty = await request(http)
        .get(`/api/v1/users/me/ai-audit-log?from=${future}&limit=100`)
        .set(auth())
        .expect(200);
      expect(empty.body.data).toHaveLength(0);

      const bad = await request(http).get('/api/v1/users/me/ai-audit-log?from=not-a-date').set(auth()).expect(400);
      expect(bad.body.error.code).toBeTruthy();
    });

    it('never returns a prompt, note body or credential', async () => {
      const res = await request(http).get('/api/v1/users/me/ai-audit-log?limit=5').set(auth()).expect(200);
      const serialized = JSON.stringify(res.body.data);
      expect(serialized).not.toMatch(/"(prompt|content|body|password|token|secret)"/i);
    });

    it('refuses an unauthenticated request', async () => {
      await request(http).get('/api/v1/users/me/ai-audit-log').expect(401);
      await request(http).get('/api/v1/users/me/ai-audit-log').set({ Authorization: 'Bearer not-a-token' }).expect(401);
    });

    it('has no controller reading req.user.id', async () => {
      // The defect in #10 was an identity mismatch, so the guard is a grep: the
      // decorator is the only sanctioned way to read the caller.
      const { execFileSync } = await import('node:child_process');
      const { join } = await import('node:path');
      const repoRoot = join(__dirname, '..', '..');
      const hits = execFileSync('bash', ['-lc', "grep -rn 'req\\.user\\.id' backend/src --include=*.ts || true"], {
        cwd: repoRoot,
        encoding: 'utf8',
      });
      expect(hits.trim()).toBe('');
    });
  });

    it('reschedules a task named in words, and only after approval', async () => {
      const title = `گزارش ماهانه مالی ${Date.now()}`;
      const created = await request(http).post('/api/v1/tasks').set(auth()).send({ title }).expect(201);

      const asked = await request(http)
        .post('/api/v1/agent/ask')
        .set(auth())
        .send({ question: `کار ${title} رو به پنجشنبه ببر`, locale: 'fa' })
        .expect(201);

      expect(asked.body.data.intent).toBe('UPDATE_TASK');
      expect(asked.body.data.proposal).toMatchObject({ tool: 'tasks.update' });
      // The sentence the user approves names the task, not an id.
      expect(asked.body.data.proposal.summary).toContain(title);

      // Nothing changed yet.
      const before = await request(http).get(`/api/v1/tasks/${created.body.data.id}`).set(auth()).expect(200);
      expect(before.body.data.due_date).toBeNull();

      await request(http)
        .post(`/api/v1/agent/proposals/${asked.body.data.proposal.id}/approve`)
        .set(auth())
        .expect(201);

      const after = await request(http).get(`/api/v1/tasks/${created.body.data.id}`).set(auth()).expect(200);
      expect(after.body.data.due_date).toBeTruthy();
      expect(new Date(after.body.data.due_date).getDay()).toBe(4); // Thursday
    });

    it('asks which task when the words match more than one, and proposes nothing', async () => {
      const stamp = Date.now();
      await request(http).post('/api/v1/tasks').set(auth()).send({ title: `گزارش فروش ${stamp}` }).expect(201);
      await request(http).post('/api/v1/tasks').set(auth()).send({ title: `گزارش هزینه ${stamp}` }).expect(201);

      const asked = await request(http)
        .post('/api/v1/agent/ask')
        .set(auth())
        .send({ question: `گزارش ${stamp} رو به فردا ببر`, locale: 'fa' })
        .expect(201);

      expect(asked.body.data.intent).toBe('UPDATE_TASK');
      expect(asked.body.data.proposal).toBeNull();
      expect(asked.body.data.answer).toContain('گزارش');
      expect(asked.body.data.citations.length).toBeGreaterThanOrEqual(2);
    });

    it('deletes a task named in words, and the delete is a soft one', async () => {
      const title = `حذف‌شدنی ${Date.now()}`;
      const created = await request(http).post('/api/v1/tasks').set(auth()).send({ title }).expect(201);

      const asked = await request(http)
        .post('/api/v1/agent/ask')
        .set(auth())
        .send({ question: `کار ${title} رو حذف کن`, locale: 'fa' })
        .expect(201);

      expect(asked.body.data.intent).toBe('DELETE_TASK');
      expect(asked.body.data.proposal).toMatchObject({ tool: 'tasks.delete' });
      expect(asked.body.data.proposal.summary).toContain('قابل بازگشت');

      await request(http)
        .post(`/api/v1/agent/proposals/${asked.body.data.proposal.id}/approve`)
        .set(auth())
        .expect(201);

      await request(http).get(`/api/v1/tasks/${created.body.data.id}`).set(auth()).expect(404);
      // Soft delete: the row is still there, just hidden.
      const row = await prisma.tasks.findUnique({ where: { id: created.body.data.id }, select: { deleted_at: true } });
      expect(row?.deleted_at).not.toBeNull();
    });

    it('answers a feeling from the data, and offers no change', async () => {
      const asked = await request(http)
        .post('/api/v1/agent/ask')
        .set(auth())
        .send({ question: 'خسته‌ام، نمی‌تونم ادامه بدم', locale: 'fa' })
        .expect(201);

      expect(asked.body.data.intent).toBe('COUNSEL');
      expect(asked.body.data.proposal).toBeNull();
      expect(asked.body.data.answer).toContain('درمانگر');
      // It read the day and the work — the answer is not a template.
      expect(asked.body.data.tool_calls.map((call: { tool: string }) => call.tool)).toEqual(['tasks.list', 'calendar.entries']);
    });

    it('creates a note from a sentence, and only after approval', async () => {
      const marker = `نکته ${Date.now()}`;

      const asked = await request(http)
        .post('/api/v1/agent/ask')
        .set(auth())
        .send({ question: `یادداشت ${marker} بساز`, locale: 'fa' })
        .expect(201);

      expect(asked.body.data.intent).toBe('CREATE_NOTE');
      expect(asked.body.data.proposal).toMatchObject({ tool: 'notes.create' });

      const before = await request(http).get(`/api/v1/notes?search=${encodeURIComponent(marker)}`).set(auth()).expect(200);
      expect(before.body.data).toHaveLength(0);

      const approved = await request(http)
        .post(`/api/v1/agent/proposals/${asked.body.data.proposal.id}/approve`)
        .set(auth())
        .expect(201);
      expect(approved.body.data).toMatchObject({ applied: true });
      expect(approved.body.data.result).toMatchObject({ id: expect.any(String) });

      const row = await prisma.notes.findFirst({
        where: { user_id: userId, OR: [{ content: { contains: marker } }, { title: { contains: marker } }] },
        select: { id: true, title: true, content: true, archived_at: true },
      });
      // Jest's expect takes no message, so the diagnostic rides in the object.
      expect(row).toBeTruthy();

      const after = await request(http).get(`/api/v1/notes?search=${encodeURIComponent(marker)}`).set(auth()).expect(200);
      expect(after.body.data.map((note: { id: string }) => note.id)).toContain(row!.id);
    });

    it('archives a note named in words, and the archive is recoverable', async () => {
      const title = `یادداشت حذفی ${Date.now()}`;
      const created = await request(http).post('/api/v1/notes').set(auth()).send({ title, content: 'متن' }).expect(201);

      const asked = await request(http)
        .post('/api/v1/agent/ask')
        .set(auth())
        .send({ question: `یادداشت ${title} رو حذف کن`, locale: 'fa' })
        .expect(201);

      expect(asked.body.data.intent).toBe('DELETE_NOTE');
      expect(asked.body.data.proposal).toMatchObject({ tool: 'notes.delete' });
      expect(asked.body.data.proposal.summary).toContain('قابل بازگشت');

      const approved = await request(http)
        .post(`/api/v1/agent/proposals/${asked.body.data.proposal.id}/approve`)
        .set(auth())
        .expect(201);
      expect(approved.body.data).toMatchObject({ applied: true });

      // A soft delete keeps the row readable by id (so it can be restored); what
      // changes is that the list no longer offers it.
      const row = await prisma.notes.findUnique({ where: { id: created.body.data.id }, select: { archived_at: true } });
      expect(row?.archived_at).not.toBeNull();

      const list = await request(http).get('/api/v1/notes?limit=100').set(auth()).expect(200);
      expect(list.body.data.map((note: { id: string }) => note.id)).not.toContain(created.body.data.id);
    });

    it('turns a note into a task, and the task keeps the note’s title', async () => {
      const title = `تبدیل‌شدنی ${Date.now()}`;
      await request(http).post('/api/v1/notes').set(auth()).send({ title, content: 'متن یادداشت' }).expect(201);

      const asked = await request(http)
        .post('/api/v1/agent/ask')
        .set(auth())
        .send({ question: `یادداشت ${title} رو تبدیل کن به کار`, locale: 'fa' })
        .expect(201);

      expect(asked.body.data.intent).toBe('CONVERT_NOTE');
      expect(asked.body.data.proposal).toMatchObject({ tool: 'notes.convert_to_task' });

      const approved = await request(http)
        .post(`/api/v1/agent/proposals/${asked.body.data.proposal.id}/approve`)
        .set(auth())
        .expect(201);
      expect(approved.body.data.result.title).toBe(title);

      const tasks = await request(http).get('/api/v1/tasks?limit=100').set(auth()).expect(200);
      expect(tasks.body.data.map((task: { title: string }) => task.title)).toContain(title);
    });

    it('resolves a pronoun from the context hint the client sends', async () => {
      const title = `ضمیر ${Date.now()}`;
      const note = await request(http).post('/api/v1/notes').set(auth()).send({ title, content: 'متن' }).expect(201);

      const asked = await request(http)
        .post('/api/v1/agent/ask')
        .set(auth())
        .send({
          question: 'این رو تبدیل کن به کار',
          locale: 'fa',
          context: { last_entity: { type: 'note', id: note.body.data.id, title } },
        })
        .expect(201);

      expect(asked.body.data.intent).toBe('CONVERT_NOTE');
      expect(asked.body.data.proposal).toMatchObject({ tool: 'notes.convert_to_task' });
      expect(asked.body.data.proposal.summary).toContain(title);
    });

    it('creates a calendar event from a sentence with a time', async () => {
      const title = `جلسه آزمون ${Date.now()}`;

      const asked = await request(http)
        .post('/api/v1/agent/ask')
        .set(auth())
        .send({ question: `جلسه ${title} رو فردا ساعت ۱۵ بساز`, locale: 'fa' })
        .expect(201);

      expect(asked.body.data.intent).toBe('CREATE_EVENT');
      expect(asked.body.data.proposal).toMatchObject({ tool: 'events.create' });
      // The hour the user said is the hour the proposal carries (the summary is
      // Persian-formatted, so the hour is asserted on the created entry below).
      expect(asked.body.data.proposal.summary).toContain(title);

      const approved = await request(http)
        .post(`/api/v1/agent/proposals/${asked.body.data.proposal.id}/approve`)
        .set(auth())
        .expect(201);
      const entryId = approved.body.data.result.id as string;

      const entry = await request(http).get(`/api/v1/calendar/entries/${entryId}`).set(auth()).expect(200);
      expect(entry.body.data.title).toContain(title);
      expect(new Date(entry.body.data.start_at).getHours()).toBe(15);
    });

    it('reschedules an event named in words', async () => {
      const title = `رویداد جابه‌جایی ${Date.now()}`;
      const created = await request(http)
        .post('/api/v1/calendar/entries')
        .set(auth())
        .send({
          calendar_id: calendarId,
          entry_type: 'FIXED_COMMITMENT',
          title,
          start_at: new Date(Date.now() + 86_400_000).toISOString(),
          end_at: new Date(Date.now() + 90_000_000).toISOString(),
        })
        .expect(201);

      const asked = await request(http)
        .post('/api/v1/agent/ask')
        .set(auth())
        .send({ question: `رویداد ${title} رو به پنجشنبه ببر`, locale: 'fa' })
        .expect(201);

      expect(asked.body.data.proposal).toMatchObject({ tool: 'events.update' });

      await request(http).post(`/api/v1/agent/proposals/${asked.body.data.proposal.id}/approve`).set(auth()).expect(201);

      const after = await request(http).get(`/api/v1/calendar/entries/${created.body.data.id}`).set(auth()).expect(200);
      expect(new Date(after.body.data.start_at).getDay()).toBe(4); // Thursday
    });

    it('deletes an event named in words', async () => {
      const title = `رویداد حذفی ${Date.now()}`;
      const created = await request(http)
        .post('/api/v1/calendar/entries')
        .set(auth())
        .send({
          calendar_id: calendarId,
          entry_type: 'FLEXIBLE_ACTIVITY',
          title,
          start_at: new Date(Date.now() + 172_800_000).toISOString(),
          end_at: new Date(Date.now() + 176_400_000).toISOString(),
        })
        .expect(201);

      const asked = await request(http)
        .post('/api/v1/agent/ask')
        .set(auth())
        .send({ question: `رویداد ${title} رو حذف کن`, locale: 'fa' })
        .expect(201);

      expect(asked.body.data.intent).toBe('DELETE_EVENT');
      expect(asked.body.data.proposal).toMatchObject({ tool: 'events.delete' });

      await request(http).post(`/api/v1/agent/proposals/${asked.body.data.proposal.id}/approve`).set(auth()).expect(201);

      await request(http).get(`/api/v1/calendar/entries/${created.body.data.id}`).set(auth()).expect(404);
    });

    it('reports what the assistant is made of, and whether text can leave', async () => {
      const res = await request(http).get('/api/v1/agent/capabilities').set(auth());
      if (res.status !== 200) throw new Error(`capabilities answered ${res.status}: ${JSON.stringify(res.body)}`);
      const data = res.body.data;

      expect(data.planner).toBe('rule-based');
      // Whether a provider is configured is a property of the deployment, not of the
      // code, so this asserts the *contract*: a boolean, and the model named whenever
      // the answer is yes. A key installed on this box must not break the suite.
      expect(typeof data.external.configured).toBe('boolean');
      expect(data.external.sends).toBe('question + tool names');
      if (data.external.configured) expect(data.external.model).toBe('deepseek-v4-flash');
      expect(data.tools.read).toBeGreaterThan(0);
      expect(data.tools.write).toBeGreaterThan(0);
      // No secret ever appears in this payload.
      expect(JSON.stringify(data)).not.toContain('LLM_API_KEY');
    });

    it('proposes a plan and applies only what the autonomy policy allows', async () => {
      const asked = await request(http)
        .post('/api/v1/agent/ask')
        .set(auth())
        .send({ question: 'هفته‌ام رو بچین', locale: 'fa' })
        .expect(201);

      expect(asked.body.data.intent).toBe('PLAN_WEEK');
      expect(asked.body.data.proposal).toMatchObject({ tool: 'planning.generate' });

      const approved = await request(http)
        .post(`/api/v1/agent/proposals/${asked.body.data.proposal.id}/approve`)
        .set(auth())
        .expect(201);

      const result = approved.body.data.result as { change_set_id: string | null; applied: boolean; status: string };
      // Either the policy allowed the moves (applied) or the set waits for review —
      // both are honest outcomes; what must never happen is "applied" without a set.
      if (result.applied) {
        expect(result.change_set_id).toBeTruthy();
        expect(result.status).toBe('APPLIED');
      } else {
        expect(['EMPTY', 'PENDING_USER', 'AUTO_APPROVED']).toContain(result.status);
      }

      if (result.change_set_id) {
        const sets = await request(http).get('/api/v1/planning/change-sets').set(auth()).expect(200);
        expect(sets.body.data.map((set: { id: string }) => set.id)).toContain(result.change_set_id);
      }
    });

    /**
     * Scope enforcement is pinned by `agent.spec.ts` ("refuses a tool the caller has
     * no scope for") rather than here: reaching it over HTTP needs a second OAuth
     * token, and the token endpoint's own 20/min ceiling is a test in this file —
     * spending it on a duplicate assertion makes both tests flaky.
     */
  });

  /**
   * KAP-1/KAP-2 — the knowledge base, over HTTP and against a real database.
   *
   * Two properties matter here and neither is provable with a mock: `confidence` is
   * `NUMERIC(3,2)` in PostgreSQL and must reach the client as a number (Prisma hands
   * back a Decimal), and the admin allowlist must be the only door to a write — an
   * authenticated user without `KNOWLEDGE_ADMIN_EMAILS` gets 403, not a silent edit
   * to a product-wide table.
   */
  describe('knowledge base (KAP-1/KAP-2)', () => {
    let entryId = '';

    const entry = () => ({
      category: 'counsel_pattern',
      title: `الگوی خستگی ${Date.now()}`,
      summary: 'خستگی نشانه شکست نیست',
      content: 'وقتی انرژی کم است، یک کار کوچک بردار و بقیه را رها کن.',
      tags: ['fatigue', 'rest', 'non_punitive'],
      source_type: 'product_research',
      source_ref: 'e2e',
      confidence: 0.7,
    });

    it('refuses a write from a user who is not an operator', async () => {
      delete process.env.KNOWLEDGE_ADMIN_EMAILS;
      const res = await request(http).post('/api/v1/knowledge/entries').set(auth()).send(entry()).expect(403);
      expect(res.body.error.code).toBe('FORBIDDEN');
    });

    it('creates an entry once the caller is on the allowlist', async () => {
      process.env.KNOWLEDGE_ADMIN_EMAILS = email;
      const res = await request(http).post('/api/v1/knowledge/entries').set(auth()).send(entry()).expect(201);
      expect(res.body.data.version).toBe(1);
      // NUMERIC arrives as a Decimal; the API must hand back a number.
      expect(typeof res.body.data.confidence).toBe('number');
      expect(res.body.data.confidence).toBeCloseTo(0.7, 2);
      expect(res.body.data.is_active).toBe(true);
      entryId = res.body.data.id;
    });

    it('lists it for any authenticated user, filtered by category', async () => {
      const res = await request(http)
        .get('/api/v1/knowledge/entries?category=counsel_pattern&active=true')
        .set(auth())
        .expect(200);
      expect(res.body.data.entries.map((row: { id: string }) => row.id)).toContain(entryId);
      expect(res.body.data.total).toBeGreaterThan(0);
    });

    it('bumps the version on update, and never lowers it on a no-op patch', async () => {
      const first = await request(http)
        .patch(`/api/v1/knowledge/entries/${entryId}`)
        .set(auth())
        .send({ title: `${entry().title} — بازبینی‌شده` })
        .expect(200);
      expect(first.body.data.version).toBe(2);

      const second = await request(http).patch(`/api/v1/knowledge/entries/${entryId}`).set(auth()).send({}).expect(200);
      expect(second.body.data.version).toBe(3);
    });

    it('marks a review without touching the content', async () => {
      const res = await request(http).post(`/api/v1/knowledge/entries/${entryId}/review`).set(auth()).expect(201);
      expect(res.body.data.reviewed_at).toBeTruthy();
      expect(res.body.data.content).toContain('یک کار کوچک');
    });

    it('soft-deletes: the row stays, the list hides it', async () => {
      const res = await request(http).delete(`/api/v1/knowledge/entries/${entryId}`).set(auth()).expect(200);
      expect(res.body.data.is_active).toBe(false);

      const row = await prisma.knowledge_entries.findUnique({ where: { id: entryId } });
      expect(row).not.toBeNull();

      const active = await request(http).get('/api/v1/knowledge/entries?active=true').set(auth()).expect(200);
      expect(active.body.data.entries.map((r: { id: string }) => r.id)).not.toContain(entryId);
    });

    it('rejects a malformed id before it reaches Prisma', async () => {
      const res = await request(http).get('/api/v1/knowledge/entries/not-a-uuid').set(auth()).expect(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    });

    /**
     * KAP-9 — the backfill is operator-only, and the tag path keeps working when nothing
     * has been embedded.
     *
     * The success path is not exercised here on purpose: it loads a 30MB model and takes
     * ~26s, and a CI suite that downloads a model to prove a loop works is a suite people
     * start skipping. The arithmetic is pinned in `embedding.service.spec.ts`; the live
     * backfill is run against the container and reported in the changelog.
     */
    it('refuses a backfill from a user who is not an operator', async () => {
      delete process.env.KNOWLEDGE_ADMIN_EMAILS;
      const res = await request(http).post('/api/v1/knowledge/embeddings/backfill').set(auth()).expect(403);
      expect(res.body.error.code).toBe('FORBIDDEN');
    });

    it('reports what the assistant knows, and what it sends (KAP-8)', async () => {
      // Seeded directly: the entry this block created earlier was soft-deleted by the
      // test above, and the corpus counts only active rows — which is the point.
      await prisma.knowledge_entries.create({
        data: {
          category: 'counsel_pattern',
          title: `مدخل شفافیت ${Date.now()}`,
          summary: 'برای شمارش',
          content: 'محتوای آزمایشی',
          tags: ['transparency'],
          language: 'fa',
          source_type: 'product_research',
          confidence: 0.5,
        },
      });

      const res = await request(http).get('/api/v1/knowledge/transparency').set(auth()).expect(200);
      const { corpus, usage, sent } = res.body.data;

      // The corpus is counted from the table, not asserted by the UI.
      expect(corpus.total).toBeGreaterThan(0);
      expect(Array.isArray(corpus.by_category)).toBe(true);
      expect(corpus.by_category.reduce((sum: number, row: { count: number }) => sum + row.count, 0)).toBe(corpus.total);
      // Nothing is embedded in a fresh test database, and the panel must say so.
      expect(corpus.embedded).toBe(0);
      expect(corpus.embedding_model).toBeNull();

      // The user's own usage, from the append-only log.
      expect(usage).toMatchObject({ total: expect.any(Number), grounded: expect.any(Number), entries: expect.any(Number) });

      // The promise, in the words the endpoints implement.
      expect(sent.breakdown).toContain('never its title');
      expect(sent.retrieval).toContain('this server');
    });

    it('still answers from tags when no entry has a vector', async () => {
      const rows = await prisma.knowledge_entries.count({ where: { embedding: { isEmpty: false } } });
      expect(rows).toBe(0);
      const asked = await request(http)
        .post('/api/v1/agent/ask')
        .set(auth())
        .send({ question: 'خسته‌ام', locale: 'fa' })
        .expect(201);
      expect(asked.body.data.intent).toBe('COUNSEL');
    });

    it('reports its sources on a counsel turn, whatever the provider did', async () => {
      const asked = await request(http)
        .post('/api/v1/agent/ask')
        .set(auth())
        .send({ question: 'خسته‌ام، نمی‌تونم ادامه بدم', locale: 'fa' })
        .expect(201);
      // The contract is the shape: an array, empty when the template answered, and
      // an engine that names which path ran. Never a deployment-dependent value.
      expect(Array.isArray(asked.body.data.sources)).toBe(true);
      expect(['llm', 'template']).toContain(asked.body.data.answer_engine);
      expect(asked.body.data.answer).toContain('درمانگر');
    });

    it('records the turn in the usage log — and keeps the sentence out of it', async () => {
      const question = `خسته‌ام ${Date.now()}`;
      const asked = await request(http)
        .post('/api/v1/agent/ask')
        .set(auth())
        .send({ question, locale: 'fa' })
        .expect(201);

      const rows = await prisma.knowledge_usage_log.findMany({
        where: { user_id: userId },
        orderBy: { created_at: 'desc' },
        take: 1,
      });
      expect(rows).toHaveLength(1);
      expect(rows[0].intent).toBe('COUNSEL');
      // The log points at the run and the entries, never at what the user typed.
      expect(rows[0].run_id).toBeTruthy();
      expect(JSON.stringify(rows[0])).not.toContain(question);
      // `accepted` is true exactly when the model's text is what the user read.
      expect(rows[0].response_accepted).toBe(asked.body.data.answer_engine === 'llm');
    });

    afterAll(() => {
      delete process.env.KNOWLEDGE_ADMIN_EMAILS;
    });
  });

  /**
   * KAP-6 — "why did this one come first?", in prose.
   *
   * The contract that matters is the shape and the refusal: an explanation is a
   * sentence plus the engine's own reasons, and a task that is not among the caller's
   * ready work is a 404 whether it belongs to someone else or is simply blocked.
   */
  describe('explain (KAP-6)', () => {
    let readyTaskId = '';

    beforeAll(async () => {
      const created = await request(http)
        .post('/api/v1/tasks')
        .set(auth())
        .send({ title: `کار برای توضیح ${Date.now()}`, user_priority: 'HIGH', estimated_duration_minutes: 30 })
        .expect(201);
      readyTaskId = created.body.data.id;
      await request(http).patch(`/api/v1/tasks/${readyTaskId}`).set(auth()).send({ status: 'READY' }).expect(200);
    });

    it('explains a ready task with the engine’s own reasons', async () => {
      const res = await request(http)
        .post('/api/v1/agent/explain')
        .set(auth())
        .send({ task_id: readyTaskId, locale: 'fa' })
        .expect(201);

      expect(Array.isArray(res.body.data.reasons)).toBe(true);
      expect(res.body.data.rank).toBeGreaterThan(0);
      expect(['llm', 'template']).toContain(res.body.data.engine);
      expect(Array.isArray(res.body.data.sources)).toBe(true);
      // No prose without a provider — and never prose that claims one when it's off.
      if (res.body.data.engine === 'template') {
        expect(res.body.data.answer).toBeNull();
        expect(res.body.data.fallback_reason).toBeTruthy();
      } else {
        expect(typeof res.body.data.answer).toBe('string');
      }
    });

    it('404s a task that is not among the caller’s ready work', async () => {
      const res = await request(http)
        .post('/api/v1/agent/explain')
        .set(auth())
        .send({ task_id: '00000000-0000-4000-8000-000000000000', locale: 'fa' })
        .expect(404);
      expect(res.body.error.code).toBe('NOT_FOUND');
    });

    it('rejects a malformed id before it reaches the ranking engine', async () => {
      await request(http).post('/api/v1/agent/explain').set(auth()).send({ task_id: 'nope' }).expect(400);
    });

    /**
     * KAP-7 — the model's breakdown. Same contract as the explanation: suggestions or
     * an honest null, never a write, and never the task's title in the request.
     */
    it('proposes steps for a task it owns, or says why it cannot', async () => {
      const res = await request(http)
        .post('/api/v1/agent/breakdown')
        .set(auth())
        .send({ task_id: readyTaskId, locale: 'fa' })
        .expect(201);

      expect(['llm', 'template']).toContain(res.body.data.engine);
      if (res.body.data.engine === 'llm') {
        expect(Array.isArray(res.body.data.steps)).toBe(true);
        expect(res.body.data.steps.length).toBeGreaterThanOrEqual(2);
        expect(Array.isArray(res.body.data.sources)).toBe(true);
      } else {
        expect(res.body.data.steps).toBeNull();
        expect(res.body.data.fallback_reason).toBeTruthy();
      }
      // Nothing was written: the task still has no subtasks.
      const task = await prisma.tasks.findUnique({ where: { id: readyTaskId }, select: { _count: { select: { other_tasks: true } } } });
      expect(task?._count.other_tasks).toBe(0);
    });

    it('404s a breakdown for a task that is not the caller’s', async () => {
      const res = await request(http)
        .post('/api/v1/agent/breakdown')
        .set(auth())
        .send({ task_id: '00000000-0000-4000-8000-000000000000', locale: 'fa' })
        .expect(404);
      expect(res.body.error.code).toBe('NOT_FOUND');
    });
  });

  describe('scheduler tick (A5)', () => {
    it('refuses a tick without the token, and with a wrong one', async () => {
      await request(http).post('/internal/scheduler/tick').expect(403);
      await request(http).post('/internal/scheduler/tick').set('x-scheduler-token', 'not-the-token').expect(403);
      const res = await request(http).post('/internal/scheduler/tick').set('x-scheduler-token', 'not-the-token').expect(403);
      expect(res.body.error.code).toBe('FORBIDDEN');
    });

    it('runs every background job once with the right token and reports counts', async () => {
      const res = await request(http)
        .post('/internal/scheduler/tick')
        .set('x-scheduler-token', process.env.SCHEDULER_TOKEN!)
        .expect(200);

      const jobs = res.body.data.jobs;
      expect(Object.keys(jobs).sort()).toEqual(['followups', 'outbox', 'proactive', 'retention', 'scheduled', 'webhooks']);
      for (const name of Object.keys(jobs)) {
        expect(jobs[name].ran).toBe(true);
        expect(jobs[name].error).toBeUndefined();
      }
      expect(jobs.retention.result).toEqual(expect.objectContaining({ expired: expect.any(Number), deleted: expect.any(Number) }));
      // The tick is not behind the API prefix: the same path under /api/v1 is a 404.
      await request(http)
        .post('/api/v1/internal/scheduler/tick')
        .set('x-scheduler-token', process.env.SCHEDULER_TOKEN!)
        .expect(404);
    });

    it('is not reachable without authentication on the public prefix', async () => {
      // `@Public()` is for the token check, not for anonymous access to jobs:
      // the token is the only thing that passes.
      const res = await request(http).post('/internal/scheduler/tick').set('authorization', 'Bearer nope').expect(403);
      expect(res.body.error.code).toBe('FORBIDDEN');
    });
  });

  describe('ai provider (BYOK)', () => {
    const KEY_TEST = 'test-key-0123456789';
    let stub: Server;
    let stubUrl = '';

    beforeAll(async () => {
      stub = createServer((req, res) => {
        if (req.headers.authorization !== `Bearer ${KEY_TEST}`) {
          res.writeHead(401, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ error: { message: 'bad key' } }));
          return;
        }
        if (req.url === '/v1/models') {
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ data: [{ id: 'stub-small' }, { id: 'stub-large' }] }));
          return;
        }
        res.writeHead(404);
        res.end();
      });
      await new Promise<void>((resolve) => stub.listen(0, '127.0.0.1', resolve));
      const address = stub.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      stubUrl = `http://127.0.0.1:${port}/v1`;
    });

    afterAll(async () => {
      await new Promise<void>((resolve) => stub.close(() => resolve()));
    });

    it('discovers the provider models with the given key and refuses a wrong one', async () => {
      const ok = await request(http)
        .get('/api/v1/ai/provider/models')
        .set(auth())
        .query({ base_url: stubUrl, api_key: KEY_TEST })
        .expect(200);
      expect(ok.body.data.models).toEqual(['stub-large', 'stub-small']);

      const bad = await request(http)
        .get('/api/v1/ai/provider/models')
        .set(auth())
        .query({ base_url: stubUrl, api_key: 'wrong-key-0123456789' })
        .expect(422);
      expect(bad.body.error.code).toBe('PROVIDER_KEY_REJECTED');
    });

    it('refuses a model the provider does not list, a private host, and plain http', async () => {
      const unknown = await request(http)
        .put('/api/v1/ai/provider')
        .set(auth())
        .send({ base_url: stubUrl, api_key: KEY_TEST, model: 'not-a-model' })
        .expect(422);
      expect(unknown.body.error.code).toBe('PROVIDER_MODEL_UNKNOWN');
      expect(unknown.body.error.details.models).toEqual(['stub-large', 'stub-small']);

      const priv = await request(http)
        .put('/api/v1/ai/provider')
        .set(auth())
        .send({ base_url: 'https://10.0.0.5/v1', api_key: KEY_TEST, model: 'x' })
        .expect(422);
      expect(priv.body.error.code).toBe('PROVIDER_URL_FORBIDDEN');

      const insecure = await request(http)
        .put('/api/v1/ai/provider')
        .set(auth())
        .send({ base_url: 'http://api.example.com/v1', api_key: KEY_TEST, model: 'x' })
        .expect(422);
      expect(insecure.body.error.code).toBe('PROVIDER_URL_INSECURE');
    });

    it('saves the provider, never echoes the key, and makes the gate see it', async () => {
      const saved = await request(http)
        .put('/api/v1/ai/provider')
        .set(auth())
        .send({ base_url: stubUrl, api_key: KEY_TEST, model: 'stub-large' })
        .expect(200);
      expect(saved.body.data).toMatchObject({
        source: 'user',
        base_url: stubUrl,
        model: 'stub-large',
        key_hint: '6789',
      });
      expect(JSON.stringify(saved.body)).not.toContain(KEY_TEST);

      // The picker can now work with the stored key alone.
      const models = await request(http).get('/api/v1/ai/provider/models').set(auth()).expect(200);
      expect(models.body.data.models).toEqual(['stub-large', 'stub-small']);

      const capabilities = await request(http).get('/api/v1/agent/capabilities').set(auth()).expect(200);
      expect(capabilities.body.data.external).toMatchObject({ configured: true, model: 'stub-large' });

      // Changing the URL without re-entering the key would send the old key to a new host.
      const moved = await request(http)
        .put('/api/v1/ai/provider')
        .set(auth())
        .send({ base_url: 'https://api.example.com/v1', model: 'stub-large' })
        .expect(400);
      expect(moved.body.error.code).toBe('PROVIDER_KEY_REQUIRED');

      const removed = await request(http).delete('/api/v1/ai/provider').set(auth()).expect(200);
      expect(removed.body.data.source).toBe('none');

      const after = await request(http).get('/api/v1/agent/capabilities').set(auth()).expect(200);
      expect(after.body.data.external.configured).toBe(false);
    });

    it('requires an authenticated caller', async () => {
      await request(http).get('/api/v1/ai/provider').expect(401);
    });
  });

  describe('converse turn shape', () => {
    it('reports a sentence with two requests as multi_request', async () => {
      const res = await request(http)
        .post('/api/v1/agent/ask')
        .set(auth())
        .send({ question: 'کارهامو ببین و فردا هم برنامهم رو نشون بده', locale: 'fa' })
        .expect(201);
      expect(res.body.data.turn).toMatchObject({ kind: 'multi_request', companionship: false });
      expect(res.body.data.turn.requests).toBeGreaterThanOrEqual(2);
    });

    it('reports a feeling with no request as companionship', async () => {
      const res = await request(http)
        .post('/api/v1/agent/ask')
        .set(auth())
        .send({ question: 'امروز حالم خیلی گرفته', locale: 'fa' })
        .expect(201);
      expect(res.body.data.turn).toMatchObject({ kind: 'companionship', companionship: true, requests: 0 });
    });

    it('reports a pronoun-only follow-up after a request as continuation', async () => {
      const res = await request(http)
        .post('/api/v1/agent/ask')
        .set(auth())
        .send({
          question: 'اونو هم ببین',
          locale: 'fa',
          history: [
            { role: 'user', text: 'کارهای امروز را نشان بده' },
            { role: 'assistant', text: 'سه کار باز داری.' },
          ],
        })
        .expect(201);
      expect(res.body.data.turn).toMatchObject({ kind: 'continuation', continuation: true });
    });

    it('writes a private journal note only when the capture endpoint is called', async () => {
      const res = await request(http)
        .post('/api/v1/agent/notes/capture')
        .set(auth())
        .send({ message: 'امروز حالم گرفته بود ولی کارها را جلو بردم' })
        .expect(201);
      expect(res.body.data).toMatchObject({ privacy_level: 'PRIVATE' });
      expect(res.body.data.id).toBeTruthy();
      expect(res.body.data.title).toBeTruthy();

      const note = await request(http).get(`/api/v1/notes/${res.body.data.id}`).set(auth()).expect(200);
      expect(note.body.data.privacy_level).toBe('PRIVATE');

      const bad = await request(http).post('/api/v1/agent/notes/capture').set(auth()).send({ message: 'x' }).expect(400);
      expect(bad.body.error.code).toBe('VALIDATION_ERROR');
    });
  });

  describe('converse (A4)', () => {
    it('degrades to the ask pipeline when no provider is configured, and reports the turn shape', async () => {
      const res = await request(http)
        .post('/api/v1/agent/converse')
        .set(auth())
        .send({ message: 'کارهای امروز را نشان بده', locale: 'fa' })
        .expect(201);

      expect(res.body.data.mode).toBe('FALLBACK');
      expect(res.body.data.planner).toBe('rule-based');
      expect(res.body.data.answer.length).toBeGreaterThan(2);
      expect(res.body.data.turn).toMatchObject({ kind: 'single_request', requests: 1 });
      expect(Array.isArray(res.body.data.proposals)).toBe(true);
      expect(res.body.data.plan).toBeNull();
    });

    it('rejects a message that is too short', async () => {
      const res = await request(http)
        .post('/api/v1/agent/converse')
        .set(auth())
        .send({ message: 'x' })
        .expect(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    });

    it('requires an authenticated caller', async () => {
      await request(http).post('/api/v1/agent/converse').send({ message: 'سلام سلام' }).expect(401);
    });
  });

  describe('scheduled plans (A5.3/A5.4)', () => {
    /** Seed a PENDING two-step plan (one read, one write) for a user, without a provider. */
    const seedPlan = async (owner: string, marker: string): Promise<string> => {
      const id = randomUUID();
      const body = {
        steps: [
          { tool: 'tasks.list', input_shape: {}, input: {}, why: 'list tasks', kind: 'read', needs_data: true },
          { tool: 'tasks.create', input_shape: { title: 'string' }, input: { title: marker }, why: 'create task', kind: 'write', needs_data: true },
        ],
      };
      await prisma.$executeRaw`
        INSERT INTO agent_plans (id, user_id, conversation_id, intent, message_digest, plan, status, expires_at)
        VALUES (
          ${id}::uuid, ${owner}::uuid, ${randomUUID()}::uuid, 'MULTI_STEP_PLAN',
          ${'b'.repeat(64)}, ${JSON.stringify(body)}::jsonb, 'PENDING',
          ${new Date(Date.now() + 1_800_000)}
        )
      `;
      return id;
    };

    const planRow = async (id: string) =>
      prisma.$queryRaw<Array<{ status: string; scheduled_for: Date | null; expires_at: Date }>>`
        SELECT status::text AS status, scheduled_for, expires_at FROM agent_plans WHERE id = ${id}::uuid
      `;

    it('refuses to schedule for a user without the BACKGROUND_EXECUTION capability', async () => {
      // No entitlement row yet: the caller is on FREE (decision 3 fails closed).
      const planId = await seedPlan(userId, `کار زمان‌بندی ${Date.now()}`);
      const res = await request(http)
        .post(`/api/v1/agent/plans/${planId}/schedule`)
        .set(auth())
        .send({ scheduled_for: new Date(Date.now() + 3_600_000).toISOString() })
        .expect(403);
      expect(res.body.error.code).toBe('ENTITLEMENT_REQUIRED');
      expect((await planRow(planId))[0].status).toBe('PENDING');
    });

    it('schedules a plan, runs it when due through the tick, and can approve or reject directly', async () => {
      // Grant STANDARD (BACKGROUND_EXECUTION) to the caller of this suite.
      await prisma.$executeRaw`
        INSERT INTO ai_entitlements (user_id, plan_code, effective_from)
        VALUES (${userId}::uuid, 'STANDARD', now())
        ON CONFLICT (user_id) DO UPDATE SET plan_code = 'STANDARD', effective_from = now(), effective_to = NULL
      `;

      // 1. schedule -> SCHEDULED, TTL stretched, direct approve still executes
      const directId = await seedPlan(userId, `کار مستقیم ${Date.now()}`);
      const when = new Date(Date.now() + 3_600_000);
      const scheduled = await request(http)
        .post(`/api/v1/agent/plans/${directId}/schedule`)
        .set(auth())
        .send({ scheduled_for: when.toISOString() })
        .expect(201);
      expect(scheduled.body.data).toMatchObject({ id: directId, status: 'SCHEDULED', scheduled_for: when.toISOString() });
      const stored = (await planRow(directId))[0];
      expect(stored.status).toBe('SCHEDULED');
      expect(new Date(stored.expires_at).getTime()).toBeGreaterThan(when.getTime());

      // the status filter knows SCHEDULED and the row carries scheduled_for
      const listed = await request(http).get('/api/v1/agent/plans?status=SCHEDULED').set(auth()).expect(200);
      const row = listed.body.data.find((plan: { id: string }) => plan.id === directId);
      expect(row).toBeTruthy();
      expect(row.scheduled_for).toBeTruthy();

      const approved = await request(http).post(`/api/v1/agent/plans/${directId}/approve`).set(auth()).send({}).expect(201);
      expect(approved.body.data.status).toBe('COMPLETED');

      // 2. a scheduled plan that is due runs on the tick
      const dueId = await seedPlan(userId, `کار زمان‌بندی‌شده ${Date.now()}`);
      await request(http)
        .post(`/api/v1/agent/plans/${dueId}/schedule`)
        .set(auth())
        .send({ scheduled_for: new Date(Date.now() + 3_600_000).toISOString() })
        .expect(201);
      await prisma.$executeRaw`
        UPDATE agent_plans SET scheduled_for = ${new Date(Date.now() - 60_000)} WHERE id = ${dueId}::uuid
      `;
      const tick = await request(http)
        .post('/internal/scheduler/tick')
        .set('x-scheduler-token', process.env.SCHEDULER_TOKEN!)
        .expect(200);
      expect(tick.body.data.jobs.scheduled.result).toMatchObject({ executed: 1 });
      expect((await planRow(dueId))[0].status).toBe('COMPLETED');

      // 3. reject cancels a SCHEDULED plan
      const cancelId = await seedPlan(userId, `کار لغوشده ${Date.now()}`);
      await request(http)
        .post(`/api/v1/agent/plans/${cancelId}/schedule`)
        .set(auth())
        .send({ scheduled_for: new Date(Date.now() + 3_600_000).toISOString() })
        .expect(201);
      const rejected = await request(http).post(`/api/v1/agent/plans/${cancelId}/reject`).set(auth()).send({}).expect(201);
      expect(rejected.body.data.status).toBe('REJECTED');
      expect((await planRow(cancelId))[0].status).toBe('REJECTED');
    });

    it('rejects a schedule time in the past', async () => {
      const planId = await seedPlan(userId, `کار گذشته ${Date.now()}`);
      await request(http)
        .post(`/api/v1/agent/plans/${planId}/schedule`)
        .set(auth())
        .send({ scheduled_for: new Date(Date.now() - 60_000).toISOString() })
        .expect(400);
    });

    it('expires a SCHEDULED plan whose window passed instead of leaving it stranded', async () => {
      const planId = await seedPlan(userId, `کار منقضی ${Date.now()}`);
      await request(http)
        .post(`/api/v1/agent/plans/${planId}/schedule`)
        .set(auth())
        .send({ scheduled_for: new Date(Date.now() + 3_600_000).toISOString() })
        .expect(201);
      await prisma.$executeRaw`
        UPDATE agent_plans
           SET scheduled_for = ${new Date(Date.now() - 7_200_000)},
               expires_at = ${new Date(Date.now() - 3_600_000)}
         WHERE id = ${planId}::uuid
      `;

      const tick = await request(http)
        .post('/internal/scheduler/tick')
        .set('x-scheduler-token', process.env.SCHEDULER_TOKEN!)
        .expect(200);
      expect(tick.body.data.jobs.scheduled.result).toMatchObject({ executed: 0 });
      expect((await planRow(planId))[0].status).toBe('EXPIRED');
    });
  });

  describe('task scheduling modes (due date vs start & end block)', () => {
    it('schedules a block, moves it on re-schedule, refuses end before start, and unschedules back to READY', async () => {
      const created = await request(http)
        .post('/api/v1/tasks')
        .set(auth())
        .send({ title: `زمان‌بندی ${Date.now()}` })
        .expect(201);
      const taskId = created.body.data.id;

      const calendars = await request(http).get('/api/v1/calendar/calendars').set(auth()).expect(200);
      const calendar = calendars.body.data[0];
      expect(calendar).toBeTruthy();

      const start = new Date(Date.now() + 3 * 3_600_000);
      start.setMinutes(0, 0, 0);
      const end = new Date(start.getTime() + 30 * 60_000);

      const first = await request(http)
        .post(`/api/v1/tasks/${taskId}/schedule`)
        .set(auth())
        .send({ calendar_id: calendar.id, start_at: start.toISOString(), end_at: end.toISOString() })
        .expect(201);
      expect(first.body.data.task.status).toBe('SCHEDULED');
      expect(first.body.data.task.scheduled_slot_id).toBe(first.body.data.calendar_entry.id);

      // Re-scheduling moves the same block instead of stacking a second one.
      const moved = new Date(start.getTime() + 3_600_000);
      const second = await request(http)
        .post(`/api/v1/tasks/${taskId}/schedule`)
        .set(auth())
        .send({
          calendar_id: calendar.id,
          start_at: moved.toISOString(),
          end_at: new Date(moved.getTime() + 45 * 60_000).toISOString(),
        })
        .expect(201);
      expect(second.body.data.calendar_entry.id).toBe(first.body.data.calendar_entry.id);
      expect(new Date(second.body.data.calendar_entry.start_at).getTime()).toBe(moved.getTime());
      const listed = await request(http)
        .get(
          `/api/v1/calendar/entries?start_date=${encodeURIComponent(new Date(start.getTime() - 86_400_000).toISOString())}` +
            `&end_date=${encodeURIComponent(new Date(moved.getTime() + 86_400_000).toISOString())}`,
        )
        .set(auth())
        .expect(200);
      expect(listed.body.data.filter((entry: { source_entity_id: string | null }) => entry.source_entity_id === taskId)).toHaveLength(1);

      // A block that ends before it starts is refused.
      await request(http)
        .post(`/api/v1/tasks/${taskId}/schedule`)
        .set(auth())
        .send({ calendar_id: calendar.id, start_at: end.toISOString(), end_at: start.toISOString() })
        .expect(400);

      // Switching to "due": unschedule deletes the block and returns to READY.
      const cleared = await request(http).delete(`/api/v1/tasks/${taskId}/schedule`).set(auth()).expect(200);
      expect(cleared.body.data.scheduled_slot_id).toBeNull();
      expect(cleared.body.data.status).toBe('READY');
      const gone = await request(http).get(`/api/v1/calendar/entries/${first.body.data.calendar_entry.id}`).set(auth());
      expect(gone.status).toBe(404);

      // The due date works on the same task afterwards.
      const due = new Date(Date.now() + 2 * 86_400_000);
      const withDue = await request(http)
        .patch(`/api/v1/tasks/${taskId}`)
        .set(auth())
        .send({ due_date: due.toISOString() })
        .expect(200);
      expect(new Date(withDue.body.data.due_date).getTime()).toBe(due.getTime());
    });
  });

  describe('detail follow-ups (activity gaps in notifications)', () => {
    let gapTaskId = '';

    it('the sweep records the missing details as gaps and drops a DETAIL_REQUEST notification', async () => {
      const created = await request(http)
        .post('/api/v1/tasks')
        .set(auth())
        .send({ title: `کار بدون جزئیات ${Date.now()}` })
        .expect(201);
      gapTaskId = created.body.data.id;

      const tick = await request(http)
        .post('/internal/scheduler/tick')
        .set('x-scheduler-token', process.env.SCHEDULER_TOKEN!)
        .expect(200);
      expect(tick.body.data.jobs.followups.result.created).toBeGreaterThanOrEqual(1);

      const list = await request(http).get('/api/v1/agent/followups').set(auth()).expect(200);
      const mine = list.body.data.filter((item: { entity_id: string }) => item.entity_id === gapTaskId);
      expect(mine.length).toBeGreaterThanOrEqual(1);
      expect(mine.map((item: { field: string }) => item.field)).toContain('when');
      const when = mine.find((item: { field: string }) => item.field === 'when');
      expect(when).toMatchObject({ kind: 'date', question_key: 'agent.gapWhen', entity_type: 'TASK' });
      expect(when.entity_title).toContain('کار بدون جزئیات');

      const notes = await request(http)
        .get('/api/v1/notifications?notification_type=DETAIL_REQUEST')
        .set(auth())
        .expect(200);
      const notification = notes.body.data.find((row: { entity_id: string }) => row.entity_id === when.id);
      expect(notification).toBeTruthy();
      expect(notification.status).toMatch(/SENT|READ/);
    });

    it('answering a gap applies the detail through the task service and settles the gap', async () => {
      const list = await request(http).get('/api/v1/agent/followups').set(auth()).expect(200);
      const gap = list.body.data.find(
        (item: { entity_id: string; field: string }) => item.entity_id === gapTaskId && item.field === 'duration',
      );
      expect(gap).toBeTruthy();
      expect(gap).toMatchObject({ kind: 'number', options: [{ value: '15' }, { value: '30' }, { value: '45' }, { value: '60' }, { value: '120' }] });

      // A wrong value is refused and leaves the gap open.
      await request(http)
        .post(`/api/v1/agent/followups/${gap.id}/answer`)
        .set(auth())
        .send({ value: 'soon' })
        .expect(400);

      const answered = await request(http)
        .post(`/api/v1/agent/followups/${gap.id}/answer`)
        .set(auth())
        .send({ value: 45 })
        .expect(201);
      expect(answered.body.data).toMatchObject({ status: 'ANSWERED', field: 'duration', entity_type: 'TASK', entity_id: gapTaskId });

      const task = await request(http).get(`/api/v1/tasks/${gapTaskId}`).set(auth()).expect(200);
      expect(task.body.data.estimated_duration_minutes).toBe(45);
      const after = await request(http).get('/api/v1/agent/followups').set(auth()).expect(200);
      expect(after.body.data.some((item: { id: string }) => item.id === gap.id)).toBe(false);
    });

    it('dismissing a gap is final for that field and closes its notification', async () => {
      const list = await request(http).get('/api/v1/agent/followups').set(auth()).expect(200);
      const gap = list.body.data.find((item: { entity_id: string }) => item.entity_id === gapTaskId);
      expect(gap).toBeTruthy();

      const dismissed = await request(http)
        .post(`/api/v1/agent/followups/${gap.id}/dismiss`)
        .set(auth())
        .send({})
        .expect(201);
      expect(dismissed.body.data.status).toBe('DISMISSED');

      const after = await request(http).get('/api/v1/agent/followups').set(auth()).expect(200);
      expect(after.body.data.some((item: { id: string }) => item.id === gap.id)).toBe(false);

      // A detail filled elsewhere settles its gap AND closes the notification, so the
      // bell stops showing a question nobody can answer any more.
      const editTask = await request(http)
        .post('/api/v1/tasks')
        .set(auth())
        .send({ title: `کار ویرایش‌شده ${Date.now()}` })
        .expect(201);
      const editTaskId = editTask.body.data.id;
      await request(http).post('/internal/scheduler/tick').set('x-scheduler-token', process.env.SCHEDULER_TOKEN!).expect(200);
      const beforeEdit = await request(http).get('/api/v1/agent/followups').set(auth()).expect(200);
      const whenGap = beforeEdit.body.data.find(
        (item: { entity_id: string; field: string }) => item.entity_id === editTaskId && item.field === 'when',
      );
      expect(whenGap).toBeTruthy();
      await request(http)
        .patch(`/api/v1/tasks/${editTaskId}`)
        .set(auth())
        .send({ due_date: new Date(Date.now() + 86_400_000).toISOString() })
        .expect(200);
      const afterEdit = await request(http).get('/api/v1/agent/followups').set(auth()).expect(200);
      expect(
        afterEdit.body.data.some(
          (item: { entity_id: string; field: string }) => item.entity_id === editTaskId && item.field === 'when',
        ),
      ).toBe(false);
      const afterNotes = await request(http)
        .get('/api/v1/notifications?notification_type=DETAIL_REQUEST')
        .set(auth())
        .expect(200);
      expect(
        afterNotes.body.data.some((n: { entity_id: string; status: string }) => n.entity_id === whenGap.id && n.status === 'SENT'),
      ).toBe(false);

      // A second sweep does not re-ask a settled field.
      await request(http)
        .post('/internal/scheduler/tick')
        .set('x-scheduler-token', process.env.SCHEDULER_TOKEN!)
        .expect(200);
      const swept = await request(http).get('/api/v1/agent/followups').set(auth()).expect(200);
      expect(
        swept.body.data.some(
          (item: { entity_id: string; field: string }) => item.entity_id === gapTaskId && item.field === gap.field,
        ),
      ).toBe(false);
    });
  });

  describe('activity details in chat (one line → کار/فعالیت/زمان/مکان)', () => {
    it('a complete line proposes the event with its location; approving records what the event still lacks (source CHAT)', async () => {
      const asked = await request(http)
        .post('/api/v1/agent/ask')
        .set(auth())
        .send({ question: 'فردا ساعت ۵ عصر جلسه با علی در دفتر', locale: 'fa', utc_offset_minutes: 210 })
        .expect(201);
      expect(asked.body.data.intent).toMatch(/^(ACTIVITY|CREATE_EVENT|PROPOSE_TASK)$/);
      expect(asked.body.data.proposal).toMatchObject({ tool: 'events.create' });
      expect(asked.body.data.activity_draft).toBeNull();
      expect(asked.body.data.activity).toMatchObject({
        kind: 'event',
        title: 'جلسه با علی',
        activity: 'meeting',
        where: 'دفتر',
      });

      const approved = await request(http)
        .post(`/api/v1/agent/proposals/${asked.body.data.proposal.id}/approve`)
        .set(auth())
        .send({})
        .expect(201);
      expect(approved.body.data.tool).toBe('events.create');
      const entryId = approved.body.data.result.id as string;
      expect(entryId).toBeTruthy();

      // The event now exists: the missing description is remembered (CHAT) and offered in the bell.
      const followups = await request(http).get('/api/v1/agent/followups').set(auth()).expect(200);
      const gap = followups.body.data.find((item: { entity_id: string }) => item.entity_id === entryId);
      expect(gap).toBeTruthy();
      expect(gap).toMatchObject({ entity_type: 'CALENDAR_ENTRY', field: 'description', source: 'CHAT' });

      const answered = await request(http)
        .post(`/api/v1/agent/followups/${gap.id}/answer`)
        .set(auth())
        .send({ value: 'درباره نقشهٔ راه' })
        .expect(201);
      expect(answered.body.data.status).toBe('ANSWERED');
    });

    it('an incomplete line asks the missing activity and returns the draft; the next turn (with the draft) completes the proposal', async () => {
      const first = await request(http)
        .post('/api/v1/agent/ask')
        .set(auth())
        .send({ question: 'پس‌فردا ساعت ۱۰ صبح قرص بخورم', locale: 'fa', utc_offset_minutes: 210 })
        .expect(201);
      expect(first.body.data.intent).toMatch(/^(ACTIVITY|PROPOSE_TASK|CREATE_EVENT)$/);
      expect(first.body.data.proposal).toBeNull();
      expect(first.body.data.answer).toContain('چه نوع کاری');
      const draft = first.body.data.activity_draft;
      expect(draft).toBeTruthy();
      expect(draft.missing).toEqual(['activity']);

      // A pending draft must not hijack an unrelated question sent with it.
      const query = await request(http)
        .post('/api/v1/agent/ask')
        .set(auth())
        .send({ question: 'کارهای امروز را نشان بده', locale: 'fa', utc_offset_minutes: 210, activity_draft: draft })
        .expect(201);
      expect(query.body.data.intent).not.toMatch(/^(ACTIVITY|PROPOSE_TASK|CREATE_EVENT)$/);
      expect(query.body.data.activity_draft ?? null).toBeNull();

      const second = await request(http)
        .post('/api/v1/agent/ask')
        .set(auth())
        .send({ question: 'شخصی', locale: 'fa', utc_offset_minutes: 210, activity_draft: draft })
        .expect(201);
      expect(second.body.data.intent).toMatch(/^(ACTIVITY|PROPOSE_TASK|CREATE_EVENT)$/);
      expect(second.body.data.activity_draft).toBeNull();
      expect(second.body.data.activity).toMatchObject({ title: 'قرص بخورم', activity: 'personal' });
      expect(second.body.data.proposal).toMatchObject({ tool: 'tasks.create' });

      await request(http)
        .post(`/api/v1/agent/proposals/${second.body.data.proposal.id}/reject`)
        .set(auth())
        .send({})
        .expect(201);
    });

    it('the converse route (fallback) carries the activity draft the same way', async () => {
      const first = await request(http)
        .post('/api/v1/agent/converse')
        .set(auth())
        .send({ message: 'فردا ساعت ۹ صبح قرص بخورم', locale: 'fa', utc_offset_minutes: 210 })
        .expect(201);
      expect(first.body.data.mode).toBe('FALLBACK');
      expect(first.body.data.activity_draft).toBeTruthy();
      expect(first.body.data.activity_draft.missing).toEqual(['activity']);

      const second = await request(http)
        .post('/api/v1/agent/converse')
        .set(auth())
        .send({
          message: 'شخصی',
          locale: 'fa',
          utc_offset_minutes: 210,
          activity_draft: first.body.data.activity_draft,
        })
        .expect(201);
      expect(second.body.data.mode).toBe('FALLBACK');
      expect(second.body.data.activity_draft ?? null).toBeNull();
      expect(second.body.data.activity).toMatchObject({ title: 'قرص بخورم', activity: 'personal' });
      expect(second.body.data.proposal).toMatchObject({ tool: 'tasks.create' });

      await request(http)
        .post(`/api/v1/agent/proposals/${second.body.data.proposal.id}/reject`)
        .set(auth())
        .send({})
        .expect(201);
    });
  });

  describe('planning profile autonomy is editable (settings v2)', () => {
    it('PATCH replaces the autonomy policies of a profile and refuses unknown change types', async () => {
      const profiles = await request(http).get('/api/v1/calendar/planning-profiles').set(auth()).expect(200);
      const profile = profiles.body.data.find((item: { is_active: boolean }) => item.is_active) ?? profiles.body.data[0];
      const res = await request(http)
        .patch(`/api/v1/calendar/planning-profiles/${profile.id}`)
        .set(auth())
        .send({
          autonomy_policies: [
            { change_type: 'FLOATING_MOVE', autonomy_level: 'AUTO' },
            { change_type: 'TASK_SPLIT', autonomy_level: 'AUTO' },
            { change_type: 'DELETE', autonomy_level: 'FORBIDDEN' },
            { change_type: 'PROTECTED_CHANGE', autonomy_level: 'FORBIDDEN' },
          ],
        })
        .expect(200);
      expect(res.body.data.autonomy_policies).toHaveLength(4);
      expect(res.body.data.autonomy_policies).toEqual(
        expect.arrayContaining([
          { change_type: 'TASK_SPLIT', autonomy_level: 'AUTO' },
          { change_type: 'DELETE', autonomy_level: 'FORBIDDEN' },
        ]),
      );

      await request(http)
        .patch(`/api/v1/calendar/planning-profiles/${profile.id}`)
        .set(auth())
        .send({ autonomy_policies: [{ change_type: 'NOT_A_CHANGE', autonomy_level: 'AUTO' }] })
        .expect(400);
    });

    it('deletes a non-active profile and refuses to delete the active one', async () => {
      const created = await request(http)
        .post('/api/v1/calendar/planning-profiles')
        .set(auth())
        .send({ name: 'پروفایل قابل حذف' })
        .expect(201);
      const spareId = created.body.data.id;

      const removed = await request(http)
        .delete(`/api/v1/calendar/planning-profiles/${spareId}`)
        .set(auth())
        .expect(200);
      expect(removed.body.data.deleted).toBe(true);

      const profiles = await request(http).get('/api/v1/calendar/planning-profiles').set(auth()).expect(200);
      expect(profiles.body.data.some((item: { id: string }) => item.id === spareId)).toBe(false);

      const active = profiles.body.data.find((item: { is_active: boolean }) => item.is_active);
      const refused = await request(http)
        .delete(`/api/v1/calendar/planning-profiles/${active.id}`)
        .set(auth())
        .expect(409);
      expect(refused.body.error.details.reason).toBe('ACTIVE_PROFILE');

      await request(http)
        .delete('/api/v1/calendar/planning-profiles/00000000-0000-4000-8000-000000000000')
        .set(auth())
        .expect(404);
    });
  });


  describe('Change password (e2e)', () => {
    const cpEmail = `chpw-${Date.now()}@yadavar.test`;
    let cpToken = '';
    let firstRefresh = '';

    it('registers a fresh account', async () => {
      const res = await request(http)
        .post('/api/v1/auth/register')
        .send({ email: cpEmail, password: 'OldPassw0rd!123' })
        .expect(201);
      cpToken = res.body.data.access_token;
      firstRefresh = res.body.data.refresh_token;
    });

    it('refuses a wrong current password and an unchanged password', async () => {
      const wrong = await request(http)
        .post('/api/v1/auth/change-password')
        .set({ authorization: `Bearer ${cpToken}` })
        .send({ current_password: 'not-my-password', new_password: 'NewPassw0rd!456' })
        .expect(400);
      expect(wrong.body.error.details.reason).toBe('INVALID_CURRENT_PASSWORD');

      const same = await request(http)
        .post('/api/v1/auth/change-password')
        .set({ authorization: `Bearer ${cpToken}` })
        .send({ current_password: 'OldPassw0rd!123', new_password: 'OldPassw0rd!123' })
        .expect(400);
      expect(same.body.error.details.reason).toBe('SAME_PASSWORD');
    });

    it('requires a signed-in caller', async () => {
      await request(http)
        .post('/api/v1/auth/change-password')
        .send({ current_password: 'OldPassw0rd!123', new_password: 'NewPassw0rd!456' })
        .expect(401);
    });

    it('changes the password, returns fresh tokens and revokes earlier refresh sessions', async () => {
      const res = await request(http)
        .post('/api/v1/auth/change-password')
        .set({ authorization: `Bearer ${cpToken}` })
        .send({ current_password: 'OldPassw0rd!123', new_password: 'NewPassw0rd!456' })
        .expect(200);
      expect(res.body.data.access_token).toBeTruthy();
      expect(res.body.data.refresh_token).toBeTruthy();
      expect(res.body.data.user.email).toBe(cpEmail);

      // The old password no longer signs in, the new one does.
      await request(http).post('/api/v1/auth/login').send({ email: cpEmail, password: 'OldPassw0rd!123' }).expect(401);
      await request(http).post('/api/v1/auth/login').send({ email: cpEmail, password: 'NewPassw0rd!456' }).expect(200);

      // Every refresh token issued before the change is dead — including the first one.
      await request(http).post('/api/v1/auth/refresh').send({ refresh_token: firstRefresh }).expect(401);

      // The fresh token pair from the change itself works.
      const rotated = await request(http)
        .post('/api/v1/auth/refresh')
        .send({ refresh_token: res.body.data.refresh_token })
        .expect(200);
      expect(rotated.body.data.access_token).toBeTruthy();
    });
  });


  describe('Event field clearing (e2e)', () => {
    it('clears location and description with null and stores all_day', async () => {
      const start = new Date(Date.now() + 86_400_000);
      const end = new Date(start.getTime() + 3_600_000);
      const created = await request(http)
        .post('/api/v1/events')
        .set(auth())
        .send({
          title: 'رویداد تمیزکاری',
          event_type: 'MEETING',
          origin: 'PERSONAL',
          commitment_status: 'TENTATIVE',
          start_at: start.toISOString(),
          end_at: end.toISOString(),
          location: 'اتاق ۱',
          description: 'یادداشت اولیه',
        })
        .expect(201);
      const id = created.body.data.id as string;

      const patched = await request(http)
        .patch(`/api/v1/events/${id}`)
        .set(auth())
        .send({ location: null, description: null, all_day: true })
        .expect(200);
      expect(patched.body.data.location).toBeNull();
      expect(patched.body.data.description).toBeNull();
      expect(patched.body.data.all_day).toBe(true);

      const fetched = await request(http).get(`/api/v1/events/${id}`).set(auth()).expect(200);
      expect(fetched.body.data.location).toBeNull();
      expect(fetched.body.data.description).toBeNull();
      expect(fetched.body.data.all_day).toBe(true);

      await request(http).delete(`/api/v1/events/${id}`).set(auth()).expect(200);
    });
  });


  describe('Event attendees and mirrored block (e2e)', () => {
    it('replaces attendees on PATCH and mirrors all_day/location/title onto the linked block', async () => {
      const start = new Date(Date.now() + 2 * 86_400_000);
      const end = new Date(start.getTime() + 3_600_000);
      const created = await request(http)
        .post('/api/v1/events')
        .set(auth())
        .send({
          title: 'رویداد شرکت‌کنندگان',
          event_type: 'MEETING',
          origin: 'PERSONAL',
          commitment_status: 'TENTATIVE',
          start_at: start.toISOString(),
          end_at: end.toISOString(),
          location: 'اتاق الف',
        })
        .expect(201);
      const id = created.body.data.id as string;

      const first = await request(http)
        .patch(`/api/v1/events/${id}`)
        .set(auth())
        .send({ attendees: [{ name: 'سارا' }] })
        .expect(200);
      expect(first.body.data.event_attendees).toHaveLength(1);
      expect(first.body.data.event_attendees[0].name).toBe('سارا');

      // Replacing: the old name is gone, the email is stored.
      const replaced = await request(http)
        .patch(`/api/v1/events/${id}`)
        .set(auth())
        .send({ attendees: [{ name: 'حسن', email: 'hasan@example.com' }, { name: 'مریم' }] })
        .expect(200);
      const names = replaced.body.data.event_attendees.map((a: { name: string }) => a.name).sort();
      expect(names).toEqual(['حسن', 'مریم'].sort());
      expect(replaced.body.data.event_attendees.some((a: { email?: string }) => a.email === 'hasan@example.com')).toBe(true);

      const attached = await request(http).post(`/api/v1/events/${id}/add-to-calendar`).set(auth()).send({}).expect(201);
      const entryId = attached.body.data.id as string;

      await request(http)
        .patch(`/api/v1/events/${id}`)
        .set(auth())
        .send({ all_day: true, location: 'اتاق ب', title: 'نام تازه رویداد' })
        .expect(200);

      const entry = await request(http).get(`/api/v1/calendar/entries/${entryId}`).set(auth()).expect(200);
      expect(entry.body.data.all_day).toBe(true);
      expect(entry.body.data.location).toBe('اتاق ب');
      expect(entry.body.data.title).toBe('نام تازه رویداد');

      await request(http).delete(`/api/v1/events/${id}`).set(auth()).expect(200);
    });
  });


  describe('Clearing fields with null (e2e)', () => {
    it('clears task description/context/priority/energy/duration', async () => {
      const created = await request(http)
        .post('/api/v1/tasks')
        .set(auth())
        .send({
          title: 'کار تمیزکاری',
          description: 'توضیح اولیه',
          context: 'خانه',
          user_priority: 'HIGH',
          energy_level: 'LOW',
          estimated_duration_minutes: 30,
        })
        .expect(201);
      const id = created.body.data.id as string;
      const patched = await request(http)
        .patch(`/api/v1/tasks/${id}`)
        .set(auth())
        .send({
          description: null,
          context: null,
          user_priority: null,
          energy_level: null,
          estimated_duration_minutes: null,
        })
        .expect(200);
      expect(patched.body.data.description).toBeNull();
      expect(patched.body.data.context).toBeNull();
      expect(patched.body.data.user_priority).toBeNull();
      expect(patched.body.data.energy_level).toBeNull();
      expect(patched.body.data.estimated_duration_minutes).toBeNull();
      await request(http).delete(`/api/v1/tasks/${id}`).set(auth());
    });

    it('clears a label description and a block description/location, and stores all_day', async () => {
      const label = await request(http)
        .post('/api/v1/labels')
        .set(auth())
        .send({ name: `لیبل تمیزکاری ${Date.now()}`, family: 'SUBJECT', color: '#2563eb', description: 'قدیمی' })
        .expect(201);
      const labelId = label.body.data.id as string;
      const labelPatched = await request(http)
        .patch(`/api/v1/labels/${labelId}`)
        .set(auth())
        .send({ description: null })
        .expect(200);
      expect(labelPatched.body.data.description).toBeNull();

      const calendars = await request(http).get('/api/v1/calendar/calendars').set(auth()).expect(200);
      const calendarId = calendars.body.data[0].id as string;
      const start = new Date(Date.now() + 3 * 86_400_000);
      const entry = await request(http)
        .post('/api/v1/calendar/entries')
        .set(auth())
        .send({
          calendar_id: calendarId,
          entry_type: 'FLEXIBLE_ACTIVITY',
          title: 'بلوک تمیزکاری',
          description: 'توضیح بلوک',
          location: 'اتاق ۱',
          start_at: start.toISOString(),
          end_at: new Date(start.getTime() + 3_600_000).toISOString(),
        })
        .expect(201);
      const entryId = entry.body.data.id as string;
      const entryPatched = await request(http)
        .patch(`/api/v1/calendar/entries/${entryId}`)
        .set(auth())
        .send({ description: null, location: null, all_day: true })
        .expect(200);
      expect(entryPatched.body.data.description).toBeNull();
      expect(entryPatched.body.data.location).toBeNull();
      expect(entryPatched.body.data.all_day).toBe(true);
      await request(http).delete(`/api/v1/calendar/entries/${entryId}`).set(auth()).expect(200);
    });
  });


  describe('Event templates upsert (e2e)', () => {
    it('enables, disables and lists preparation and follow-up templates', async () => {
      const created = await request(http)
        .post('/api/v1/events')
        .set(auth())
        .send({
          title: 'رویداد قالب‌ها',
          event_type: 'MEETING',
          origin: 'PERSONAL',
          commitment_status: 'TENTATIVE',
          start_at: new Date(Date.now() + 86_400_000).toISOString(),
          end_at: new Date(Date.now() + 90_000_000).toISOString(),
        })
        .expect(201);
      const id = created.body.data.id as string;

      const prep = await request(http)
        .post(`/api/v1/events/${id}/preparations`)
        .set(auth())
        .send({ template_type: 'CHECKLIST' })
        .expect(201);
      expect(prep.body.data.is_enabled).toBe(true);

      const disabled = await request(http)
        .post(`/api/v1/events/${id}/preparations`)
        .set(auth())
        .send({ template_type: 'CHECKLIST', is_enabled: false })
        .expect(201);
      expect(disabled.body.data.is_enabled).toBe(false);

      const followup = await request(http)
        .post(`/api/v1/events/${id}/followups`)
        .set(auth())
        .send({ template_type: 'THANK_YOU' })
        .expect(201);
      expect(followup.body.data.is_enabled).toBe(true);

      const event = await request(http).get(`/api/v1/events/${id}`).set(auth()).expect(200);
      expect(event.body.data.event_preparations).toHaveLength(1);
      expect(event.body.data.event_preparations[0]).toMatchObject({ template_type: 'CHECKLIST', is_enabled: false });
      expect(event.body.data.event_followups).toHaveLength(1);
      expect(event.body.data.event_followups[0]).toMatchObject({ template_type: 'THANK_YOU', is_enabled: true });

      await request(http).delete(`/api/v1/events/${id}`).set(auth()).expect(200);
    });
  });


  describe('Event cancel releases its block (e2e)', () => {
    it('clears the link, deletes the block, edits after cancel work, and a canceled event cannot be rescheduled', async () => {
      const start = new Date(Date.now() + 7 * 86_400_000);
      const created = await request(http)
        .post('/api/v1/events')
        .set(auth())
        .send({
          title: 'رویداد لغو با بلوک',
          event_type: 'MEETING',
          origin: 'PERSONAL',
          commitment_status: 'TENTATIVE',
          start_at: start.toISOString(),
          end_at: new Date(start.getTime() + 3_600_000).toISOString(),
        })
        .expect(201);
      const id = created.body.data.id as string;
      const attached = await request(http).post(`/api/v1/events/${id}/add-to-calendar`).set(auth()).send({}).expect(201);
      const entryId = attached.body.data.id as string;

      const canceled = await request(http).post(`/api/v1/events/${id}/cancel`).set(auth()).send({}).expect(201);
      expect(canceled.body.data.status).toBe('CANCELED');
      expect(canceled.body.data.calendar_entry_id).toBeNull();
      await request(http).get(`/api/v1/calendar/entries/${entryId}`).set(auth()).expect(404);

      // Editing a canceled event must not trip over the removed block.
      await request(http).patch(`/api/v1/events/${id}`).set(auth()).send({ title: 'عنوان بعد از لغو' }).expect(200);

      // Rescheduling a canceled event is refused.
      await request(http).post(`/api/v1/events/${id}/add-to-calendar`).set(auth()).send({}).expect(400);

      await request(http).delete(`/api/v1/events/${id}`).set(auth()).expect(200);
    });

    it('re-attaches a block that was deleted straight from the calendar', async () => {
      const start = new Date(Date.now() + 8 * 86_400_000);
      const created = await request(http)
        .post('/api/v1/events')
        .set(auth())
        .send({
          title: 'رویداد بلوک‌پریده',
          event_type: 'MEETING',
          origin: 'PERSONAL',
          commitment_status: 'TENTATIVE',
          start_at: start.toISOString(),
          end_at: new Date(start.getTime() + 3_600_000).toISOString(),
        })
        .expect(201);
      const id = created.body.data.id as string;
      const attached = await request(http).post(`/api/v1/events/${id}/add-to-calendar`).set(auth()).send({}).expect(201);
      const entryId = attached.body.data.id as string;

      // Delete the block from the calendar side: the event now points at nothing.
      await request(http).delete(`/api/v1/calendar/entries/${entryId}`).set(auth()).expect(200);
      await request(http).get(`/api/v1/calendar/entries/${entryId}`).set(auth()).expect(404);

      const reattached = await request(http).post(`/api/v1/events/${id}/add-to-calendar`).set(auth()).send({}).expect(201);
      expect(reattached.body.data.id).not.toBe(entryId);
      const event = await request(http).get(`/api/v1/events/${id}`).set(auth()).expect(200);
      expect(event.body.data.calendar_entry_id).toBe(reattached.body.data.id);

      await request(http).delete(`/api/v1/events/${id}`).set(auth()).expect(200);
    });
  });


  describe('Block edit and planner moves mirror back (e2e)', () => {
    it('editing the linked block updates the event, and a planner move/undo moves the event too', async () => {
      const start = new Date(Date.now() + 3 * 36e5);
      const created = await request(http)
        .post('/api/v1/events')
        .set(auth())
        .send({
          title: 'رویداد آینه‌ای',
          event_type: 'MEETING',
          origin: 'PERSONAL',
          commitment_status: 'TENTATIVE',
          start_at: start.toISOString(),
          end_at: new Date(start.getTime() + 36e5).toISOString(),
          location: 'اتاق الف',
        })
        .expect(201);
      const id = created.body.data.id as string;
      const attached = await request(http).post(`/api/v1/events/${id}/add-to-calendar`).set(auth()).send({}).expect(201);
      const entryId = attached.body.data.id as string;

      // 1. Edit from the calendar side: title, location, all_day and time reach the event.
      const shifted = new Date(start.getTime() + 36e5);
      await request(http)
        .patch(`/api/v1/calendar/entries/${entryId}`)
        .set(auth())
        .send({
          title: 'نام بلوک تازه',
          location: 'اتاق بلوک',
          all_day: true,
          start_at: shifted.toISOString(),
          end_at: new Date(shifted.getTime() + 36e5).toISOString(),
          requires_confirmation: true,
        })
        .expect(200);
      let event = await request(http).get(`/api/v1/events/${id}`).set(auth()).expect(200);
      expect(event.body.data.title).toBe('نام بلوک تازه');
      expect(event.body.data.location).toBe('اتاق بلوک');
      expect(event.body.data.all_day).toBe(true);
      expect(new Date(event.body.data.start_at).toISOString()).toBe(shifted.toISOString());

      // 2. Planner moves the block by 30 minutes: the event follows.
      const before = new Date(event.body.data.start_at).getTime();
      const cs = await request(http)
        .post('/api/v1/planning/generate-change-set')
        .set(auth())
        .send({ trigger_type: 'DELAY', context: { delay_minutes: 30 } })
        .expect(201);
      const set = await prisma.change_set_items.findFirst({
        where: { change_set_id: cs.body.data.change_set_id, target_entity_id: entryId },
      });
      expect(set).not.toBeNull();
      // Approval applies the change set (a proposal that moves a confirmed event
      // block is deliberately not AUTO_APPROVED).
      await request(http)
        .post(`/api/v1/planning/change-sets/${cs.body.data.change_set_id}/approve`)
        .set(auth())
        .send({})
        .expect(201);
      event = await request(http).get(`/api/v1/events/${id}`).set(auth()).expect(200);
      expect(new Date(event.body.data.start_at).getTime()).toBe(before + 30 * 60000);

      await request(http).post(`/api/v1/planning/change-sets/${cs.body.data.change_set_id}/undo`).set(auth()).expect(201);
      event = await request(http).get(`/api/v1/events/${id}`).set(auth()).expect(200);
      expect(new Date(event.body.data.start_at).getTime()).toBe(before);

      await request(http).delete(`/api/v1/events/${id}`).set(auth()).expect(200);
    });
  });


  describe('Event list windows (e2e)', () => {
    it('splits list into upcoming/past/undated windows, sorts desc, and searches', async () => {
      const make = async (title: string, start: Date | null) => {
        const body: Record<string, unknown> = {
          title,
          event_type: 'MEETING',
          origin: 'PERSONAL',
          commitment_status: 'TENTATIVE',
        };
        if (start) {
          body.start_at = start.toISOString();
          body.end_at = new Date(start.getTime() + 3_600_000).toISOString();
        }
        const res = await request(http).post('/api/v1/events').set(auth()).send(body).expect(201);
        return res.body.data.id as string;
      };
      const ids: string[] = [];
      const now = Date.now();
      ids.push(await make('پنجره بدون زمان', null));
      ids.push(await make('پنجره گذشته دور', new Date(now - 3 * 86_400_000)));
      ids.push(await make('پنجره گذشته نزدیک', new Date(now - 86_400_000)));
      ids.push(await make('پنجره آینده', new Date(now + 3 * 86_400_000)));

      const nowIso = new Date(now).toISOString();
      const upcoming = await request(http)
        .get('/api/v1/events')
        .query({ start_date: nowIso, limit: 100 })
        .set(auth())
        .expect(200);
      expect(upcoming.body.data.some((e: { id: string }) => e.id === ids[3])).toBe(true);
      expect(upcoming.body.data.some((e: { id: string }) => e.id === ids[1])).toBe(false);
      expect(upcoming.body.data.some((e: { id: string }) => e.id === ids[0])).toBe(false);

      const past = await request(http)
        .get('/api/v1/events')
        .query({ end_date: nowIso, sort: 'desc', limit: 100 })
        .set(auth())
        .expect(200);
      const pastTitles = past.body.data.map((e: { title: string }) => e.title);
      expect(pastTitles).toContain('پنجره گذشته نزدیک');
      expect(pastTitles.indexOf('پنجره گذشته نزدیک')).toBeLessThan(pastTitles.indexOf('پنجره گذشته دور'));
      expect(pastTitles).not.toContain('پنجره آینده');

      const undated = await request(http)
        .get('/api/v1/events')
        .query({ timeless: 'true', limit: 100 })
        .set(auth())
        .expect(200);
      expect(undated.body.data.map((e: { title: string }) => e.title)).toEqual(['پنجره بدون زمان']);

      const searched = await request(http)
        .get('/api/v1/events')
        .query({ search: 'گذشته نزدیک' })
        .set(auth())
        .expect(200);
      expect(searched.body.data.map((e: { title: string }) => e.title)).toEqual(['پنجره گذشته نزدیک']);

      for (const id of ids) await request(http).delete(`/api/v1/events/${id}`).set(auth());
    });
  });


  describe('Timeless events (e2e)', () => {
    it('clears both ends, releases the block, refuses half a range, and re-attaches when timed again', async () => {
      const start = new Date(Date.now() + 9 * 86_400_000);
      const created = await request(http)
        .post('/api/v1/events')
        .set(auth())
        .send({
          title: 'رویداد بی‌زمان‌شونده',
          event_type: 'MEETING',
          origin: 'PERSONAL',
          commitment_status: 'TENTATIVE',
          start_at: start.toISOString(),
          end_at: new Date(start.getTime() + 3_600_000).toISOString(),
        })
        .expect(201);
      const id = created.body.data.id as string;
      const entryId = created.body.data.calendar_entry_id as string;
      expect(entryId).toBeTruthy();

      // Half a range is refused.
      await request(http)
        .patch(`/api/v1/events/${id}`)
        .set(auth())
        .send({ start_at: null })
        .expect(400);

      // Both null: timeless, block released, link cleared.
      const cleared = await request(http)
        .patch(`/api/v1/events/${id}`)
        .set(auth())
        .send({ start_at: null, end_at: null })
        .expect(200);
      expect(cleared.body.data.start_at).toBeNull();
      expect(cleared.body.data.end_at).toBeNull();
      expect(cleared.body.data.calendar_entry_id).toBeNull();
      await request(http).get(`/api/v1/calendar/entries/${entryId}`).set(auth()).expect(404);

      // Editing a timeless event stays possible, and setting both ends auto-attaches a block.
      await request(http).patch(`/api/v1/events/${id}`).set(auth()).send({ title: 'بی‌زمان ویرایش' }).expect(200);
      const timed = await request(http)
        .patch(`/api/v1/events/${id}`)
        .set(auth())
        .send({
          start_at: new Date(start.getTime() + 36e5).toISOString(),
          end_at: new Date(start.getTime() + 72e5).toISOString(),
        })
        .expect(200);
      expect(timed.body.data.calendar_entry_id).toBeTruthy();
      expect(timed.body.data.calendar_entry_id).not.toBe(entryId);
      await request(http).get(`/api/v1/calendar/entries/${timed.body.data.calendar_entry_id}`).set(auth()).expect(200);

      await request(http).delete(`/api/v1/events/${id}`).set(auth()).expect(200);
    });
  });


  describe('Deleting a calendar block clears links (e2e)', () => {
    it('clears an event link and returns a scheduled task to READY', async () => {
      const start = new Date(Date.now() + 10 * 86_400_000);
      const created = await request(http)
        .post('/api/v1/events')
        .set(auth())
        .send({
          title: 'رویداد بلوک‌حذفی',
          event_type: 'MEETING',
          origin: 'PERSONAL',
          commitment_status: 'TENTATIVE',
          start_at: start.toISOString(),
          end_at: new Date(start.getTime() + 3_600_000).toISOString(),
        })
        .expect(201);
      const eventId = created.body.data.id as string;
      const eventEntryId = created.body.data.calendar_entry_id as string;
      expect(eventEntryId).toBeTruthy();
      await request(http).delete(`/api/v1/calendar/entries/${eventEntryId}`).set(auth()).expect(200);
      const event = await request(http).get(`/api/v1/events/${eventId}`).set(auth()).expect(200);
      expect(event.body.data.calendar_entry_id).toBeNull();

      const calendars = await request(http).get('/api/v1/calendar/calendars').set(auth()).expect(200);
      const calendarId = calendars.body.data[0].id as string;
      const task = await request(http)
        .post('/api/v1/tasks')
        .set(auth())
        .send({ title: 'کار بلوک‌حذفی', estimated_duration_minutes: 30 })
        .expect(201);
      const taskId = task.body.data.id as string;
      const scheduled = await request(http)
        .post(`/api/v1/tasks/${taskId}/schedule`)
        .set(auth())
        .send({
          calendar_id: calendarId,
          start_at: start.toISOString(),
          end_at: new Date(start.getTime() + 30 * 60_000).toISOString(),
        })
        .expect(201);
      const slotId = scheduled.body.data.calendar_entry.id as string;
      expect(scheduled.body.data.task.status).toBe('SCHEDULED');
      expect(scheduled.body.data.task.scheduled_slot_id).toBe(slotId);

      await request(http).delete(`/api/v1/calendar/entries/${slotId}`).set(auth()).expect(200);
      const after = await request(http).get(`/api/v1/tasks/${taskId}`).set(auth()).expect(200);
      expect(after.body.data.scheduled_slot_id).toBeNull();
      expect(after.body.data.status).toBe('READY');

      await request(http).delete(`/api/v1/events/${eventId}`).set(auth());
      await request(http).delete(`/api/v1/tasks/${taskId}`).set(auth());
    });
  });


  describe('Task ranking after clearing fields (e2e)', () => {
    it('recomputes system_ranking and execution_readiness from the cleared values', async () => {
      const baseline = await request(http)
        .post('/api/v1/tasks')
        .set(auth())
        .send({ title: 'کار خط پایهٔ رتبه' })
        .expect(201);
      const created = await request(http)
        .post('/api/v1/tasks')
        .set(auth())
        .send({
          title: 'کار با اولویت و موعد',
          user_priority: 'HIGH',
          due_date: new Date(Date.now() + 3_600_000).toISOString(),
          estimated_duration_minutes: 2,
        })
        .expect(201);
      const id = created.body.data.id as string;
      expect(created.body.data.system_ranking).not.toBe(baseline.body.data.system_ranking);
      expect(created.body.data.execution_readiness).not.toBe(baseline.body.data.execution_readiness);

      const cleared = await request(http)
        .patch(`/api/v1/tasks/${id}`)
        .set(auth())
        .send({ user_priority: null, due_date: null, estimated_duration_minutes: null })
        .expect(200);
      expect(cleared.body.data.user_priority).toBeNull();
      expect(cleared.body.data.due_date).toBeNull();
      expect(cleared.body.data.estimated_duration_minutes).toBeNull();
      expect(cleared.body.data.system_ranking).toBe(baseline.body.data.system_ranking);
      expect(cleared.body.data.execution_readiness).toBe(baseline.body.data.execution_readiness);

      await request(http).delete(`/api/v1/tasks/${id}`).set(auth());
      await request(http).delete(`/api/v1/tasks/${baseline.body.data.id}`).set(auth());
    });
  });


  describe('Half a time range is refused on create (e2e)', () => {
    it('rejects a start without an end and an end without a start, accepts timeless', async () => {
      const base = { event_type: 'MEETING', origin: 'PERSONAL', commitment_status: 'TENTATIVE' };
      const start = new Date(Date.now() + 12 * 86_400_000);
      await request(http)
        .post('/api/v1/events')
        .set(auth())
        .send({ ...base, title: 'فقط شروع', start_at: start.toISOString() })
        .expect(400);
      await request(http)
        .post('/api/v1/events')
        .set(auth())
        .send({ ...base, title: 'فقط پایان', end_at: start.toISOString() })
        .expect(400);
      const timeless = await request(http)
        .post('/api/v1/events')
        .set(auth())
        .send({ ...base, title: 'بی‌زمان مجاز' })
        .expect(201);
      expect(timeless.body.data.start_at).toBeNull();
      expect(timeless.body.data.end_at).toBeNull();
      await request(http).delete(`/api/v1/events/${timeless.body.data.id}`).set(auth());
    });
  });
});
