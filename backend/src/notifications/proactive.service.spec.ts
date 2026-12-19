/**
 * A3.1 — ProactiveService tests with fakes.
 *
 * The rules are covered in proactive-rules.spec.ts; here we pin the wiring:
 * only opted-in users are swept, one row is created per sweep, the audit
 * entry is written, and a failure for one user does not abort the sweep.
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
  userQuery: unknown = null;

  usersFindMany = jest.fn(async (args: unknown) => {
    this.userQuery = args;
    return this.userRows;
  });
  tasksFindMany = jest.fn(async () => this.taskRows);
  notificationsCount = jest.fn(async (args: { where: Record<string, unknown> }) => {
    const where = args.where;
    return this.notificationRows.filter((n) => {
      if (where.entity_id && n.entity_id !== where.entity_id) return false;
      if (where.notification_type && n.notification_type !== where.notification_type) return false;
      return true;
    }).length;
  });
  notificationsCreate = jest.fn(async (args: { data: Record<string, unknown> }) => {
    const row = { id: `notif-${this.notificationRows.length + 1}`, ...args.data };
    this.notificationRows.push(row);
    return row;
  });

  users = { findMany: this.usersFindMany };
  tasks = { findMany: this.tasksFindMany };
  notifications = { count: this.notificationsCount, create: this.notificationsCreate };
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

  it('creates one CONTEXT_BASED notification for an overdue task and audits it', async () => {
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
    expect(prisma.notificationsCreate).toHaveBeenCalledTimes(1);
    expect(prisma.notificationRows[0]).toMatchObject({
      user_id: 'user-1',
      notification_type: 'CONTEXT_BASED',
      entity_type: 'task',
      entity_id: 'task-1',
      status: 'SENT',
    });
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'SUGGEST', target_entity: 'notification', reason: 'OVERDUE_TASK' }),
    );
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
    expect(prisma.notificationsCreate).toHaveBeenCalledTimes(1);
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
    expect(prisma.notificationsCreate).not.toHaveBeenCalled();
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
    expect(prisma.notificationsCreate).not.toHaveBeenCalled();
  });

  it('emits nothing when no task qualifies', async () => {
    prisma.taskRows = [{ id: 'task-1', title: 'آرام', status: 'READY', due_date: null, updated_at: now }];
    expect((await service.runOnce(now)).emitted).toBe(0);
    expect(prisma.notificationsCreate).not.toHaveBeenCalled();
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
