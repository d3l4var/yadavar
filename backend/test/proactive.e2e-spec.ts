import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { ResponseInterceptor } from '../src/common/http/response.interceptor';
import { AllExceptionsFilter } from '../src/common/http/all-exceptions.filter';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { ProactiveService } from '../src/notifications/proactive.service';

/**
 * A3.1 — proactive suggestions on a real PostgreSQL.
 *
 * The unit tests pin the rules; these tests pin the contract a user can
 * observe: consent is its own switch and defaults off, a suggestion becomes a
 * CONTEXT_BASED notification the bell already shows, it is audited as SUGGEST,
 * it does not repeat inside 24h, quiet hours silence it, and the daily cap
 * holds at three.
 */

const NOON = new Date('2026-12-19T08:30:00Z'); // 12:00 Asia/Tehran
const NIGHT = new Date('2026-12-19T20:00:00Z'); // 23:30 Asia/Tehran

describe('A3.1 — proactive suggestions (e2e)', () => {
  let app: INestApplication;
  let http: any;
  let prisma: PrismaService;
  let proactive: ProactiveService;

  // `/auth/*` allows ten requests a minute per IP and the rest of the suite
  // already spends most of that; only the consent test needs a real session.
  // The other users are created directly — the sweep does not care how they
  // signed up, only what their preferences say.
  async function registerUser(prefix: string): Promise<{ token: string; id: string }> {
    const res = await request(http)
      .post('/api/v1/auth/register')
      .send({ email: `${prefix}-${Date.now()}-${Math.floor(Math.random() * 1e4)}@yadavar.test`, password: 'Passw0rd!123', timezone: 'Asia/Tehran' })
      .expect(201);
    return { token: res.body.data.access_token, id: res.body.data.user.id };
  }

  async function createUser(prefix: string, proactiveOn: boolean): Promise<{ id: string }> {
    const user = await prisma.users.create({
      data: {
        email: `${prefix}-${Date.now()}-${Math.floor(Math.random() * 1e4)}@yadavar.test`,
        password_hash: 'not-used-in-this-suite',
        display_name: prefix,
        timezone: 'Asia/Tehran',
        preferences: { ai: { proactive: proactiveOn } },
      },
      select: { id: true },
    });
    return { id: user.id };
  }

  function setProactive(token: string, proactiveOn: boolean) {
    return request(http)
      .patch('/api/v1/ai/settings')
      .set({ authorization: `Bearer ${token}` })
      .send({ proactive: proactiveOn });
  }

  async function seedTask(userId: string, title: string, dueDate: Date | null, status: 'READY' | 'IN_PROGRESS' = 'READY') {
    return prisma.tasks.create({
      data: { user_id: userId, title, status, due_date: dueDate },
      select: { id: true },
    });
  }

  beforeAll(async () => {
    process.env.JWT_SECRET = 'e2e-secret-0123456789abcdef0123456789';
    process.env.REDIS_URL = process.env.REDIS_URL ?? 'redis://127.0.0.1:6379';
    process.env.PROACTIVE_INTERVAL_MS = '0'; // tests call runOnce() themselves

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api/v1', { exclude: ['health'] });
    app.useGlobalInterceptors(new ResponseInterceptor());
    app.useGlobalFilters(new AllExceptionsFilter());
    await app.init();
    http = app.getHttpServer();
    prisma = app.get(PrismaService);
    proactive = app.get(ProactiveService);
  });

  afterAll(async () => {
    await app?.close();
  });

  it('proactive consent is its own switch, defaults off, and rejects an empty body', async () => {
    const user = await registerUser('proactive-consent');

    const initial = await request(http)
      .get('/api/v1/ai/settings')
      .set({ authorization: `Bearer ${user.token}` })
      .expect(200);
    expect(initial.body.data.proactive).toBe(false);

    const on = await setProactive(user.token, true).expect(200);
    expect(on.body.data.proactive).toBe(true);

    const empty = await request(http)
      .patch('/api/v1/ai/settings')
      .set({ authorization: `Bearer ${user.token}` })
      .send({})
      .expect(400);
    expect(empty.body.success).toBe(false);

    // Saving the master AI switch must not wipe the proactive key (or modules).
    const master = await request(http)
      .patch('/api/v1/ai/settings')
      .set({ authorization: `Bearer ${user.token}` })
      .send({ enabled: true })
      .expect(200);
    expect(master.body.data.proactive).toBe(true);
    expect(master.body.data.modules).toBeDefined();

    const off = await setProactive(user.token, false).expect(200);
    expect(off.body.data.proactive).toBe(false);
  });

  it('an overdue task becomes one CONTEXT_BASED notification, audited as SUGGEST, and does not repeat', async () => {
    const user = await createUser('proactive-overdue', true);
    const task = await seedTask(user.id, 'کار عقب‌افتاده', new Date(NOON.getTime() - 3600_000));

    await proactive.runOnce(NOON);

    const rows = await prisma.notifications.findMany({ where: { user_id: user.id } });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      notification_type: 'CONTEXT_BASED',
      entity_type: 'task',
      entity_id: task.id,
      status: 'SENT',
    });
    expect(rows[0].title).toContain('کار عقب‌افتاده');

    const audit = await prisma.ai_audit_log.findFirst({
      where: { user_id: user.id, action: 'SUGGEST', target_entity: 'notification' },
    });
    expect(audit).not.toBeNull();
    expect(audit?.reason).toBe('OVERDUE_TASK');

    // Second sweep in the same window: dedupe holds.
    await proactive.runOnce(new Date(NOON.getTime() + 300_000));
    const after = await prisma.notifications.findMany({ where: { user_id: user.id } });
    expect(after).toHaveLength(1);
  });

  it('a user without proactive consent is never swept', async () => {
    const user = await createUser('proactive-off', false);
    await seedTask(user.id, 'کار بی‌رضایت', new Date(NOON.getTime() - 3600_000));

    await proactive.runOnce(NOON);

    const rows = await prisma.notifications.findMany({ where: { user_id: user.id } });
    expect(rows).toHaveLength(0);
  });

  it('quiet hours in the user timezone silence the sweep', async () => {
    const user = await createUser('proactive-night', true);
    await seedTask(user.id, 'کار شبانه', new Date(NIGHT.getTime() - 3600_000));

    await proactive.runOnce(NIGHT);

    const rows = await prisma.notifications.findMany({ where: { user_id: user.id } });
    expect(rows).toHaveLength(0);
  });

  it('stops at three suggestions in a rolling 24h, one per task', async () => {
    const user = await createUser('proactive-cap', true);
    for (let i = 0; i < 4; i++) {
      await seedTask(user.id, `کار سررسید ${i}`, new Date(NOON.getTime() - (i + 1) * 3600_000));
    }

    for (let i = 0; i < 4; i++) {
      await proactive.runOnce(new Date(NOON.getTime() + i * 300_000));
    }

    const rows = await prisma.notifications.findMany({ where: { user_id: user.id } });
    expect(rows).toHaveLength(3);
    // Three different tasks were suggested — the oldest one did not silence the rest.
    expect(new Set(rows.map((r) => r.entity_id)).size).toBe(3);
  });
});
