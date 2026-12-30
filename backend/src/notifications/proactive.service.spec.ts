/**
 * A3.1/A3.2 — ProactiveService tests with fakes.
 *
 * The rules are covered in proactive-rules.spec.ts; here we pin the wiring:
 * only opted-in users are swept, one suggestion — a notification WITH its own
 * approvable plan, in one transaction — is created per sweep, the audit entry
 * is written, and a failure for one user does not abort the sweep.
 */
import { describe, it, expect, jest, beforeEach } from '@jest/globals';
import { ProactiveService } from './proactive.service';
import { PrismaService } from '../common/prisma/prisma.service';
import { AiAuditService } from '../ai/audit.service';

const now = new Date('2026-12-19T08:30:00Z'); // 12:00 Tehran

class FakePrisma {
  userRows: Array<{ id: string; timezone: string | null }> = [{ id: 'user-1', timezone: 'Asia/Tehran' }];
  taskRows: Array<Record<string, unknown>> = [];
  notificationRows: Array<Record<string, unknown>> = [];
  planRows: Array<Record<string, unknown>> = [];
  userQuery: unknown = null;

  usersFindMany = jest.fn(async (args: unknown) => {
    this.userQuery = args;
    return this.userRows;
  });
  // A3.3 — the service reads `_count.other_tasks` (live sub-tasks) from the
  // same query; a row seeded without it means "no sub-tasks".
  tasksFindMany = jest.fn(async () =>
    this.taskRows.map((row) => ({ ...row, _count: (row._count as unknown) ?? { other_tasks: 0 } })),
  );
  notificationsCount = jest.fn(async (args: { where: Record<string, unknown> }) => {
    const where = args.where;
    return this.notificationRows.filter((n) => {
      if (where.entity_id && n.entity_id !== where.entity_id) return false;
      if (where.notification_type && n.notification_type !== where.notification_type) return false;
      // A-012 — the silence check counts read vs unread suggestions.
      if (where.read_at && (n.read_at ?? null) === null) return false;
      // The rolling 24h cap and the 7-day silence window both filter by time.
      const since = (where.scheduled_at as { gte?: Date } | undefined)?.gte;
      if (since && new Date(n.scheduled_at as string).getTime() < since.getTime()) return false;
      return true;
    }).length;
  });
  notificationsFindFirst = jest.fn(async (args: { where: Record<string, unknown> }) => {
    const where = args.where;
    const matching = this.notificationRows
      .filter((n) => !where.notification_type || n.notification_type === where.notification_type)
      .sort((a, b) => new Date(b.scheduled_at as string).getTime() - new Date(a.scheduled_at as string).getTime());
    return matching.length ? { scheduled_at: matching[0].scheduled_at } : null;
  });

  // A3.2 — the sweep writes raw SQL: the plan and its notification land in one
  // transaction. The fake reconstructs the rows from the tagged-template
  // values, so the assertions below stay close to what PostgreSQL would hold.
  // Literals ('CONTEXT_BASED', 'task', 'SENT', 'PENDING') are part of the SQL
  // text, not parameters — the fake hardcodes them exactly as written.
  $executeRaw = jest.fn((strings: TemplateStringsArray, ...values: unknown[]) => {
    const sql = strings.join(' ');
    if (sql.includes('INSERT INTO notifications')) {
      // VALUES: (id, user_id, 'CONTEXT_BASED', title, body, 'task', entity_id,
      //          scheduled_at, sent_at, 'SENT', agent_plan_id)
      this.notificationRows.push({
        id: values[0] as string,
        user_id: values[1] as string,
        notification_type: 'CONTEXT_BASED',
        title: values[2] as string,
        body: values[3] as string,
        entity_type: 'task',
        entity_id: values[4] as string,
        scheduled_at: values[5],
        sent_at: values[6],
        status: 'SENT',
        agent_plan_id: values[7] as string,
      });
      return Promise.resolve(1);
    }
    if (sql.includes('INSERT INTO agent_plans')) {
      // VALUES: (id, user_id, conversation_id, intent, message_digest, plan, 'PENDING', expires_at)
      this.planRows.push({
        id: values[0] as string,
        user_id: values[1] as string,
        conversation_id: values[2] as string,
        intent: values[3] as string,
        message_digest: values[4] as string,
        plan: JSON.parse(values[5] as string),
        status: 'PENDING',
        expires_at: values[6],
      });
      return Promise.resolve(1);
    }
    return Promise.resolve(0);
  });
  $transaction = jest.fn(async (promises: Array<Promise<unknown>>) => Promise.all(promises));

  users = { findMany: this.usersFindMany };
  tasks = { findMany: this.tasksFindMany };
  notifications = { count: this.notificationsCount, findFirst: this.notificationsFindFirst };
}

class FakeAudit {
  record = jest.fn(async () => {});
}

function makeService(prisma: FakePrisma, audit: FakeAudit) {
  return new ProactiveService(prisma as unknown as PrismaService, audit as unknown as AiAuditService);
}

describe('ProactiveService', () => {
  let prisma: FakePrisma;
  let audit: FakeAudit;
  let service: ProactiveService;

  beforeEach(() => {
    prisma = new FakePrisma();
    audit = new FakeAudit();
    service = makeService(prisma, audit);
  });

  it('sweeps only users with preferences.ai.proactive = true', async () => {
    await service.runOnce(now);
    expect(prisma.userQuery).toMatchObject({ where: { preferences: { path: ['ai', 'proactive'], equals: true } } });
  });

  it('creates one CONTEXT_BASED notification with its own plan, and audits it', async () => {
    prisma.taskRows = [
      {
        id: 'task-1',
        title: 'خرید نان',
        status: 'READY',
        due_date: new Date(now.getTime() - 3600_000),
        updated_at: now,
      },
    ];

    const result = await service.runOnce(now);

    expect(result.emitted).toBe(1);
    // One transaction: the plan and its notification cannot half-land — a
    // suggestion with a dead plan id would be a broken apply button, and a
    // plan without a notification would be a suggestion nobody was shown.
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(prisma.$executeRaw).toHaveBeenCalledTimes(2);
    expect(prisma.notificationRows[0]).toMatchObject({
      user_id: 'user-1',
      notification_type: 'CONTEXT_BASED',
      entity_type: 'task',
      entity_id: 'task-1',
      status: 'SENT',
    });
    expect(prisma.notificationRows[0].agent_plan_id).toBe(prisma.planRows[0].id);

    // A3.2 — the plan is one real-input tasks.update step, no LLM, no title
    // copy: the notification is the place the user reads the task's name.
    const plan = prisma.planRows[0] as {
      id: string;
      plan: { steps: Array<{ tool: string; input: Record<string, unknown> }> };
    };
    expect(plan).toMatchObject({ user_id: 'user-1', intent: 'PROACTIVE_SUGGEST', status: 'PENDING' });
    expect(plan.plan.steps).toHaveLength(1);
    expect(plan.plan.steps[0].tool).toBe('tasks.update');
    expect(plan.plan.steps[0].input.task_id).toBe('task-1');
    expect(plan.plan.steps[0].input).not.toHaveProperty('task_title');
    expect(plan.plan.steps[0].input).not.toHaveProperty('title');

    // The audit carries plan_id so SUGGEST → APPROVE/REJECT → undo is one chain.
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'SUGGEST',
        target_entity: 'notification',
        reason: 'OVERDUE_TASK',
        metadata: expect.objectContaining({ plan_id: plan.id }),
      }),
    );
  });

  it('A3.3 — a stalled task with no sub-tasks and an estimate becomes a multi-step split plan', async () => {
    prisma.taskRows = [
      {
        id: 'task-split',
        title: 'نوشتن گزارش',
        status: 'IN_PROGRESS',
        due_date: null,
        updated_at: new Date(now.getTime() - 3 * 3600_000),
        estimated_duration_minutes: 120,
        _count: { other_tasks: 0 },
      },
    ];

    const result = await service.runOnce(now);
    expect(result.emitted).toBe(1);

    const plan = prisma.planRows[0] as {
      plan: { steps: Array<{ tool: string; input: Record<string, unknown> }> };
    };
    expect(plan.plan.steps.length).toBeGreaterThanOrEqual(3);
    expect(plan.plan.steps.length).toBeLessThanOrEqual(5);
    for (const step of plan.plan.steps) {
      expect(step.tool).toBe('tasks.create');
      expect(step.input.parent_task_id).toBe('task-split');
      expect(step.input).not.toHaveProperty('due_date');
    }
    // The notification says how many steps the plan carries.
    expect(prisma.notificationRows[0].title).toContain(`تقسیم به ${plan.plan.steps.length} گام کوچک`);
  });

  it('A3.3 — a stalled task that already has a sub-task keeps the one-step READY plan', async () => {
    prisma.taskRows = [
      {
        id: 'task-has-sub',
        title: 'نوشتن گزارش',
        status: 'IN_PROGRESS',
        due_date: null,
        updated_at: new Date(now.getTime() - 3 * 3600_000),
        estimated_duration_minutes: 120,
        _count: { other_tasks: 1 },
      },
    ];

    const result = await service.runOnce(now);
    expect(result.emitted).toBe(1);
    const plan = prisma.planRows[0] as {
      plan: { steps: Array<{ tool: string; input: Record<string, unknown> }> };
    };
    expect(plan.plan.steps).toHaveLength(1);
    expect(plan.plan.steps[0].input).toEqual({ task_id: 'task-has-sub', status: 'READY' });
    expect(prisma.notificationRows[0].title).not.toContain('تقسیم');
  });

  it('does not emit twice for the same task inside the dedupe window', async () => {
    prisma.taskRows = [
      {
        id: 'task-1',
        title: 'خرید نان',
        status: 'READY',
        due_date: new Date(now.getTime() - 3600_000),
        updated_at: now,
      },
    ];

    expect((await service.runOnce(now)).emitted).toBe(1);
    expect((await service.runOnce(now)).emitted).toBe(0);
    expect(prisma.$executeRaw).toHaveBeenCalledTimes(2); // plan + notification, once
  });

  it('stays silent during the user quiet hours', async () => {
    prisma.taskRows = [
      {
        id: 'task-1',
        title: 'خرید نان',
        status: 'READY',
        due_date: new Date(now.getTime() - 3600_000),
        updated_at: now,
      },
    ];
    const night = new Date('2026-12-19T20:00:00Z'); // 23:30 Tehran

    const result = await service.runOnce(night);
    expect(result.emitted).toBe(0);
    expect(prisma.$executeRaw).not.toHaveBeenCalled();
  });

  it('stops at the daily cap', async () => {
    prisma.taskRows = [
      {
        id: 'task-2',
        title: 'کار دوم',
        status: 'READY',
        due_date: new Date(now.getTime() - 3600_000),
        updated_at: now,
      },
    ];
    // Three already emitted in the window for other entities.
    for (let i = 0; i < 3; i++) {
      prisma.notificationRows.push({
        id: `old-${i}`,
        notification_type: 'CONTEXT_BASED',
        entity_id: `other-${i}`,
        scheduled_at: now,
      });
    }

    const result = await service.runOnce(now);
    expect(result.emitted).toBe(0);
    expect(prisma.$executeRaw).not.toHaveBeenCalled();
  });

  it('A-012 — goes silent for 72h after three ignored suggestions', async () => {
    prisma.taskRows = [
      {
        id: 'task-silence',
        title: 'کار قدیمی',
        status: 'READY',
        due_date: new Date(now.getTime() - 3600_000),
        updated_at: now,
      },
    ];
    // Three suggestions in the last week, none read, the newest an hour ago.
    for (let i = 0; i < 3; i++) {
      prisma.notificationRows.push({
        id: `ignored-${i}`,
        notification_type: 'CONTEXT_BASED',
        entity_id: `other-${i}`,
        scheduled_at: new Date(now.getTime() - (i + 1) * 3600_000),
        read_at: null,
      });
    }

    const result = await service.runOnce(now);

    expect(result.emitted).toBe(0);
    expect(prisma.$executeRaw).not.toHaveBeenCalled();
  });

  it('A-012 — tries once more after the silence window has passed', async () => {
    prisma.taskRows = [
      {
        id: 'task-again',
        title: 'کار قدیمی',
        status: 'READY',
        due_date: new Date(now.getTime() - 3600_000),
        updated_at: now,
      },
    ];
    for (let i = 0; i < 3; i++) {
      prisma.notificationRows.push({
        id: `ignored-${i}`,
        notification_type: 'CONTEXT_BASED',
        entity_id: `other-${i}`,
        // Older than 72h, inside the 7-day window.
        scheduled_at: new Date(now.getTime() - (80 + i) * 3600_000),
        read_at: null,
      });
    }

    const result = await service.runOnce(now);

    expect(result.emitted).toBe(1);
  });

  it('A-012 — reading one suggestion lifts the silence', async () => {
    prisma.taskRows = [
      {
        id: 'task-read',
        title: 'کار قدیمی',
        status: 'READY',
        due_date: new Date(now.getTime() - 3600_000),
        updated_at: now,
      },
    ];
    // Two old ignored ones (outside the 24h cap) and one recent that was read.
    prisma.notificationRows.push(
      { id: 'seen-0', notification_type: 'CONTEXT_BASED', entity_id: 'other-0', scheduled_at: new Date(now.getTime() - 3600_000), read_at: new Date(now.getTime() - 1800_000) },
      { id: 'seen-1', notification_type: 'CONTEXT_BASED', entity_id: 'other-1', scheduled_at: new Date(now.getTime() - 80 * 3600_000), read_at: null },
      { id: 'seen-2', notification_type: 'CONTEXT_BASED', entity_id: 'other-2', scheduled_at: new Date(now.getTime() - 81 * 3600_000), read_at: null },
    );

    const result = await service.runOnce(now);

    expect(result.emitted).toBe(1);
  });

  it('emits nothing when no task qualifies', async () => {
    prisma.taskRows = [{ id: 'task-1', title: 'آرام', status: 'READY', due_date: null, updated_at: now }];
    expect((await service.runOnce(now)).emitted).toBe(0);
    expect(prisma.$executeRaw).not.toHaveBeenCalled();
  });

  it('a failure for one user does not abort the sweep', async () => {
    prisma.userRows = [
      { id: 'user-bad', timezone: 'Asia/Tehran' },
      { id: 'user-1', timezone: 'Asia/Tehran' },
    ];
    prisma.taskRows = [];
    prisma.tasks.findMany = jest.fn(async () => {
      throw new Error('db hiccup');
    });

    const result = await service.runOnce(now);
    expect(result.emitted).toBe(0);
    expect(result.skipped).toBe(2);
  });
});
