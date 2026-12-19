import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { ResponseInterceptor } from '../src/common/http/response.interceptor';
import { AllExceptionsFilter } from '../src/common/http/all-exceptions.filter';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { ProactiveService } from '../src/notifications/proactive.service';
import { PlanRetentionService } from '../src/agent/plans/plan-retention.service';

/**
 * A3.1 — proactive suggestions on a real PostgreSQL.
 *
 * The unit tests pin the rules; these tests pin the contract a user can
 * observe: consent is its own switch and defaults off, a suggestion becomes a
 * CONTEXT_BASED notification the bell already shows, it is audited as SUGGEST,
 * it does not repeat inside 24h, quiet hours silence it, and the daily cap
 * holds at three.
 *
 * A3.2 — the suggestion now carries its own one-step plan: approving it from
 * the bell applies the change (AX-3 batched), undo restores the recorded
 * previous values, the notification reports its plan's state so the UI never
 * shows a dead apply button, and the plan is owner-scoped like every other.
 *
 * Two clocks live in this file and the difference matters: the SWEEP runs on
 * a fixed instant (NOON) so the rules are deterministic, while the API's
 * approve/undo run on the real clock and the plan TTL is 30 minutes from the
 * sweep instant. Plans the flow tests approve are therefore kept alive past
 * the real clock first; TTL-from-sweep itself is pinned by the expiry test,
 * which backdates on the real clock and expects the conflict.
 */

const NOON = new Date('2026-12-19T08:30:00Z'); // 12:00 Asia/Tehran
const NIGHT = new Date('2026-12-19T20:00:00Z'); // 23:30 Asia/Tehran

describe('A3.1 — proactive suggestions (e2e)', () => {
  let app: INestApplication;
  let http: any;
  let prisma: PrismaService;
  let proactive: ProactiveService;
  let retention: PlanRetentionService;

  // `/auth/*` allows ten requests a minute per IP and the rest of the suite
  // already spends most of that; only the consent test needs a real session.
  // The other users are created directly — the sweep does not care how they
  // signed up, only what their preferences say. The A3.2 tests share ONE
  // registered session (lazily created) so this file stays well under the
  // limit no matter how fast it runs.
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

  // One real session shared by every A3.2 test that needs to call the API.
  let a32: { token: string; id: string } | null = null;
  async function a32User(): Promise<{ token: string; id: string }> {
    if (!a32) a32 = await registerUser('proactive-a32');
    return a32;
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

  /** Seed a task whose `updated_at` is genuinely in the past. Backdating
   *  through UPDATE is impossible — `set_updated_at()` (and Prisma's
   *  @updatedAt) overwrite it with now() on every update — but an INSERT
   *  keeps the value it is given. */
  async function seedStalledTask(
    userId: string,
    title: string,
    staleSince: Date,
    extra: { estimated?: number; parentTaskId?: string } = {},
  ): Promise<{ id: string }> {
    const rows = await prisma.$queryRaw<{ id: string }[]>`
      INSERT INTO tasks (user_id, title, status, updated_at, estimated_duration_minutes, parent_task_id)
      VALUES (${userId}::uuid, ${title}, 'IN_PROGRESS', ${staleSince},
              ${extra.estimated ?? null}, ${extra.parentTaskId ?? null}::uuid)
      RETURNING id`;
    return { id: rows[0].id };
  }

  /** The sweep's fixed clock puts a fresh plan's 30-minute TTL in the past of
   *  the real clock the API runs on. A plan the flow test is about to approve
   *  gets its TTL re-anchored to the real clock first — the same thing time
   *  does for a user who clicks within half an hour of the notification. */
  async function keepAlive(planId: string): Promise<void> {
    await prisma.$executeRaw`
      UPDATE agent_plans SET expires_at = ${new Date(Date.now() + 15 * 60_000)}
      WHERE id = ${planId}::uuid AND status = 'PENDING'`;
  }

  /** The plan id a suggestion notification links to. Raw SQL — schema.prisma
   *  does not declare agent_plan_id yet; the service talks raw SQL (AX-1
   *  pattern), so the Prisma client does not need the column. */
  async function suggestionPlanId(userId: string, taskId: string): Promise<string> {
    const rows = await prisma.$queryRaw<{ agent_plan_id: string | null }[]>`
      SELECT agent_plan_id FROM notifications
      WHERE user_id = ${userId}::uuid AND entity_id = ${taskId}::uuid
      LIMIT 1`;
    expect(rows).toHaveLength(1);
    expect(rows[0].agent_plan_id).not.toBeNull();
    return rows[0].agent_plan_id as string;
  }

  async function readPlanStep(planId: string): Promise<{
    intent: string;
    status: string;
    step: { tool: string; input: Record<string, unknown> };
  }> {
    const rows = await prisma.$queryRaw<{
      intent: string;
      status: string;
      plan: { steps: Array<{ tool: string; input: Record<string, unknown> }> };
    }[]>`
      SELECT intent, status::text as status, plan FROM agent_plans WHERE id = ${planId}::uuid`;
    expect(rows).toHaveLength(1);
    return { intent: rows[0].intent, status: rows[0].status, step: rows[0].plan.steps[0] };
  }

  /** A3.3 — the whole step list of a plan, for the multi-step SPLIT plan. */
  async function readPlanSteps(planId: string): Promise<{
    intent: string;
    status: string;
    steps: Array<{ tool: string; input: Record<string, unknown> }>;
  }> {
    const rows = await prisma.$queryRaw<{
      intent: string;
      status: string;
      plan: { steps: Array<{ tool: string; input: Record<string, unknown> }> };
    }[]>`
      SELECT intent, status::text as status, plan FROM agent_plans WHERE id = ${planId}::uuid`;
    expect(rows).toHaveLength(1);
    return { intent: rows[0].intent, status: rows[0].status, steps: rows[0].plan.steps };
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
    retention = app.get(PlanRetentionService);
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

  // --- A3.2: the suggestion becomes an approvable change set -----------------

  it('the suggestion carries its own plan: approving applies it and undo restores it — overdue and stalled', async () => {
    const user = await a32User();
    await setProactive(user.token, true).expect(200);

    const overdueTask = await seedTask(user.id, 'کار عقب‌افتادهٔ قابل اعمال', new Date(NOON.getTime() - 7200_000), 'READY');
    const stalledTask = await seedStalledTask(user.id, 'کار راکد', new Date(NOON.getTime() - 3 * 3600_000));

    // One sweep, one suggestion: the overdue task wins (oldest due first).
    await proactive.runOnce(NOON);
    const overduePlanId = await suggestionPlanId(user.id, overdueTask.id);
    const overduePlan = await readPlanStep(overduePlanId);
    expect(overduePlan.intent).toBe('PROACTIVE_SUGGEST');
    expect(overduePlan.status).toBe('PENDING');
    expect(overduePlan.step.tool).toBe('tasks.update');
    expect(overduePlan.step.input.task_id).toBe(overdueTask.id);
    // The plan body stays free of copies of the task's text — the
    // notification is the place the user reads the name (spec A3.2, D2/D3).
    expect(overduePlan.step.input).not.toHaveProperty('task_title');
    expect(overduePlan.step.input).not.toHaveProperty('title');
    expect(typeof overduePlan.step.input.due_date).toBe('string');

    // Approving executes the write step (AX-3 batched): the due date moves to
    // the end of the user's local day — exactly what the plan carried.
    await keepAlive(overduePlanId);
    const approved = await request(http)
      .post(`/api/v1/agent/plans/${overduePlanId}/approve`)
      .set({ authorization: `Bearer ${user.token}` })
      .send({})
      .expect(201);
    expect(approved.body.data.status).toBe('COMPLETED');
    expect(approved.body.data.undo_token).not.toBeNull();

    const moved = await prisma.tasks.findUnique({ where: { id: overdueTask.id } });
    expect((moved!.due_date as Date).toISOString()).toBe(overduePlan.step.input.due_date);

    // Undo restores the recorded previous values — not a delete.
    const undone = await request(http)
      .post(`/api/v1/agent/plans/${overduePlanId}/undo`)
      .set({ authorization: `Bearer ${user.token}` })
      .send({ undo_token: approved.body.data.undo_token })
      .expect(201);
    expect(undone.body.data.status).toBe('UNDONE');

    const restored = await prisma.tasks.findUnique({ where: { id: overdueTask.id } });
    expect((restored!.due_date as Date).toISOString()).toBe(new Date(NOON.getTime() - 7200_000).toISOString());

    // A second sweep: the overdue task is deduped, so the stalled one is
    // suggested — moving it back to READY is the whole proposal.
    await proactive.runOnce(new Date(NOON.getTime() + 300_000));
    const stalledPlanId = await suggestionPlanId(user.id, stalledTask.id);
    const stalledPlan = await readPlanStep(stalledPlanId);
    expect(stalledPlan.step.input).toEqual({ task_id: stalledTask.id, status: 'READY' });

    await keepAlive(stalledPlanId);
    const stalledApproved = await request(http)
      .post(`/api/v1/agent/plans/${stalledPlanId}/approve`)
      .set({ authorization: `Bearer ${user.token}` })
      .send({})
      .expect(201);
    expect(stalledApproved.body.data.status).toBe('COMPLETED');

    const readied = await prisma.tasks.findUnique({ where: { id: stalledTask.id } });
    expect(readied!.status).toBe('READY');

    const stalledUndone = await request(http)
      .post(`/api/v1/agent/plans/${stalledPlanId}/undo`)
      .set({ authorization: `Bearer ${user.token}` })
      .send({ undo_token: stalledApproved.body.data.undo_token })
      .expect(201);
    expect(stalledUndone.body.data.status).toBe('UNDONE');

    const restoredStalled = await prisma.tasks.findUnique({ where: { id: stalledTask.id } });
    expect(restoredStalled!.status).toBe('IN_PROGRESS');
  });

  it('GET /notifications enriches suggestion rows with plan_status; an expired plan refuses approval', async () => {
    const user = await a32User();
    const expiryTask = await seedTask(user.id, 'کار منقضی‌شونده', new Date(NOON.getTime() - 3600_000), 'READY');

    await proactive.runOnce(NOON);

    const listed = await request(http)
      .get('/api/v1/notifications')
      .set({ authorization: `Bearer ${user.token}` })
      .expect(200);
    // Match by entity id — several earlier CONTEXT_BASED rows exist for this
    // account, and equal scheduled_at makes their order unspecified.
    const row = listed.body.data.find((n: { entity_id: string }) => n.entity_id === expiryTask.id);
    expect(row).toBeTruthy();
    expect(row.agent_plan_id).toBeTruthy();
    expect(row.plan_status).toBe('PENDING');

    // Age the plan past its TTL — on the real clock, the one the approve
    // claim is judged against — and run the same retention sweep POST
    // /agent/plans runs. Then the apply button must be dead: the plan reads
    // EXPIRED, the approval is a conflict, and the notification still exists
    // (it is history, not a lie).
    await prisma.$executeRaw`
      UPDATE agent_plans SET expires_at = ${new Date(Date.now() - 60_000)}
      WHERE user_id = ${user.id}::uuid`;
    await retention.expirePending();

    const late = await request(http)
      .post(`/api/v1/agent/plans/${row.agent_plan_id}/approve`)
      .set({ authorization: `Bearer ${user.token}` })
      .send({})
      .expect(409);
    expect(JSON.stringify(late.body)).toContain('EXPIRED');

    const after = await request(http)
      .get('/api/v1/notifications')
      .set({ authorization: `Bearer ${user.token}` })
      .expect(200);
    const expiredRow = after.body.data.find(
      (n: { entity_id: string }) => n.entity_id === expiryTask.id,
    );
    expect(expiredRow.plan_status).toBe('EXPIRED');
  });

  it("a suggestion plan belongs to its owner: a stranger's approve is a 404", async () => {
    // The owner is created directly (no token needed — the sweep evaluates
    // every opted-in user); the shared session plays the stranger. The 404
    // comes from owner scoping before the claim, so the plan's TTL is
    // irrelevant here.
    const owner = await createUser('proactive-planowner', true);
    const task = await seedTask(owner.id, 'کار مالک', new Date(NOON.getTime() - 3600_000), 'READY');
    await proactive.runOnce(NOON);
    const planId = await suggestionPlanId(owner.id, task.id);

    const stranger = await a32User();
    await request(http)
      .post(`/api/v1/agent/plans/${planId}/approve`)
      .set({ authorization: `Bearer ${stranger.token}` })
      .send({})
      .expect(404);
  });

  // --- A3.3: SPLIT — a stalled task with no sub-tasks becomes a multi-step plan ---

  let splitUser: { token: string; id: string } | null = null;
  async function splitAccount(): Promise<{ token: string; id: string }> {
    if (!splitUser) {
      splitUser = await registerUser('proactive-split');
      await setProactive(splitUser.token, true).expect(200);
    }
    return splitUser;
  }

  it('A3.3 — a stalled task with no sub-tasks and an estimate becomes a multi-step plan; approve creates the sub-tasks, undo removes them and keeps the parent', async () => {
    const user = await splitAccount();
    const parent = await seedStalledTask(user.id, 'نوشتن گزارش فصلی', new Date(NOON.getTime() - 3 * 3600_000), {
      estimated: 120,
    });

    await proactive.runOnce(NOON);
    const planId = await suggestionPlanId(user.id, parent.id);
    const plan = await readPlanSteps(planId);

    expect(plan.intent).toBe('PROACTIVE_SUGGEST');
    expect(plan.status).toBe('PENDING');
    expect(plan.steps.length).toBeGreaterThanOrEqual(3);
    expect(plan.steps.length).toBeLessThanOrEqual(5);
    for (const step of plan.steps) {
      expect(step.tool).toBe('tasks.create');
      expect(step.input.parent_task_id).toBe(parent.id);
      expect(step.input.parent_task_title).toBe('نوشتن گزارش فصلی');
      expect(typeof step.input.title).toBe('string');
      expect(typeof step.input.estimated_duration_minutes).toBe('number');
      // Sub-tasks are a skeleton; no due date is invented for them.
      expect(step.input).not.toHaveProperty('due_date');
    }
    // The first physical step stays under 15 minutes (spec D3).
    expect(plan.steps[0].input.estimated_duration_minutes as number).toBeLessThan(15);

    // The notification names the step count so the user approves a number.
    const bell = await prisma.notifications.findMany({ where: { user_id: user.id, entity_id: parent.id } });
    expect(bell).toHaveLength(1);
    expect(bell[0].title).toContain(`تقسیم به ${plan.steps.length} گام کوچک`);

    await keepAlive(planId);
    const approved = await request(http)
      .post(`/api/v1/agent/plans/${planId}/approve`)
      .set({ authorization: `Bearer ${user.token}` })
      .send({})
      .expect(201);
    expect(approved.body.data.status).toBe('COMPLETED');
    expect(approved.body.data.undo_token).not.toBeNull();

    const created = await prisma.tasks.findMany({
      where: { user_id: user.id, parent_task_id: parent.id, deleted_at: null },
      orderBy: { created_at: 'asc' },
    });
    expect(created).toHaveLength(plan.steps.length);
    for (const child of created) {
      expect(child.due_date).toBeNull();
      expect(child.estimated_duration_minutes).not.toBeNull();
      expect(child.title.length).toBeLessThanOrEqual(200);
    }
    // The parent is never written to by a split step.
    const parentAfter = await prisma.tasks.findUnique({ where: { id: parent.id } });
    expect(parentAfter!.status).toBe('IN_PROGRESS');
    expect(parentAfter!.deleted_at).toBeNull();

    const undone = await request(http)
      .post(`/api/v1/agent/plans/${planId}/undo`)
      .set({ authorization: `Bearer ${user.token}` })
      .send({ undo_token: approved.body.data.undo_token })
      .expect(201);
    expect(undone.body.data.status).toBe('UNDONE');

    const afterUndo = await prisma.tasks.findMany({
      where: { user_id: user.id, parent_task_id: parent.id },
    });
    expect(afterUndo).toHaveLength(plan.steps.length);
    for (const child of afterUndo) expect(child.deleted_at).not.toBeNull();
    const parentFinal = await prisma.tasks.findUnique({ where: { id: parent.id } });
    expect(parentFinal!.deleted_at).toBeNull();
    expect(parentFinal!.status).toBe('IN_PROGRESS');
  });

  it('A3.3 — a stalled task that already has a sub-task keeps the one-step READY plan', async () => {
    const user = await createUser('proactive-split-hassub', true);
    const parent = await seedStalledTask(user.id, 'کار دارای زیرکار', new Date(NOON.getTime() - 3 * 3600_000), {
      estimated: 120,
    });
    // One live sub-task is enough to disqualify SPLIT.
    await seedStalledTask(user.id, 'زیرکار موجود', new Date(NOON.getTime() - 3 * 3600_000), {
      parentTaskId: parent.id,
    });

    await proactive.runOnce(NOON);
    const planId = await suggestionPlanId(user.id, parent.id);
    const plan = await readPlanStep(planId);
    expect(plan.step.tool).toBe('tasks.update');
    expect(plan.step.input).toEqual({ task_id: parent.id, status: 'READY' });
  });

  it('A3.3 — a parent deleted between proposal and approval makes every step FAIL honestly', async () => {
    const user = await splitAccount();
    const parent = await seedStalledTask(user.id, 'کار حذف‌شونده', new Date(NOON.getTime() - 4 * 3600_000), {
      estimated: 120,
    });

    // A later sweep: the first parent is deduped, so this one is suggested.
    await proactive.runOnce(new Date(NOON.getTime() + 600_000));
    const planId = await suggestionPlanId(user.id, parent.id);
    const plan = await readPlanSteps(planId);
    expect(plan.steps.length).toBeGreaterThanOrEqual(3);

    // The user deletes the parent before clicking apply.
    await prisma.tasks.update({ where: { id: parent.id }, data: { deleted_at: new Date() } });

    await keepAlive(planId);
    const approved = await request(http)
      .post(`/api/v1/agent/plans/${planId}/approve`)
      .set({ authorization: `Bearer ${user.token}` })
      .send({})
      .expect(201);
    expect(approved.body.data.status).toBe('FAILED');
    // Nothing succeeded, so there is nothing to undo.
    expect(approved.body.data.undo_token).toBeNull();

    const orphans = await prisma.tasks.findMany({
      where: { user_id: user.id, parent_task_id: parent.id, deleted_at: null },
    });
    expect(orphans).toHaveLength(0);
  });
});
