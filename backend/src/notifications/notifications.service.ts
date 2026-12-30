import { Prisma } from '@prisma/client';
import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { resolveLimit } from '../common/pagination';
import { MetricsService } from '../metrics/metrics.module';
import { z } from 'zod';
import { PrismaService } from '../common/prisma/prisma.service';
import { AppError } from '../common/http/app-error';

export const NotificationCreateSchema = z.object({
  notification_type: z.enum(['TIME_BASED', 'PREPARATION_BASED', 'CONTEXT_BASED', 'RECOVERY_BASED']),
  title: z.string().trim().min(1).max(200),
  body: z.string().trim().min(1),
  entity_type: z.string().max(50).optional(),
  entity_id: z.string().uuid().optional(),
  scheduled_at: z.coerce.date(),
});

export const NotificationUpdateSchema = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  body: z.string().trim().min(1).optional(),
  scheduled_at: z.coerce.date().optional(),
  status: z.enum(['PENDING', 'SENT', 'READ', 'DISMISSED']).optional(),
});

@Injectable()
export class NotificationsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(NotificationsService.name);
  private timer?: NodeJS.Timeout;

  constructor(
    private readonly prisma: PrismaService,
    private readonly metrics: MetricsService,
  ) {}

  onModuleInit() {
    // Lightweight in-process dispatcher: marks due reminders as SENT (F06 MVP).
    this.timer = setInterval(() => void this.dispatchDue(), 30_000);
    this.timer.unref?.();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  async dispatchDue() {
    try {
      const due = await this.prisma.notifications.findMany({
        where: { status: 'PENDING', scheduled_at: { lte: new Date() } },
        select: { id: true, notification_type: true, scheduled_at: true },
      });
      if (!due.length) return;
      const now = new Date();
      const res = await this.prisma.notifications.updateMany({
        where: { id: { in: due.map((row) => row.id) }, status: 'PENDING' },
        data: { status: 'SENT', sent_at: now },
      });
      // How late a due reminder was actually dispatched — the metric that tells
      // a stalled dispatcher apart from a quiet day (#182).
      for (const row of due) {
        const delay = Math.max(0, (now.getTime() - new Date(row.scheduled_at).getTime()) / 1000);
        this.metrics.notificationDispatchDelay.observe({ type: row.notification_type }, delay);
      }
      if (res.count) this.logger.log(`dispatched ${res.count} due notification(s)`);
    } catch (e) {
      this.logger.warn(`dispatch failed: ${e.message}`);
    }
  }

  async list(userId: string, q: Record<string, string | undefined>) {
    // Raw SQL instead of findMany so every suggestion row can carry the state
    // of the plan it links to (A3.2): plan_status is what keeps the apply
    // button honest — the bell must never offer to approve a plan that has
    // already expired, and it must not re-offer one that already ran. The
    // join is read-only and nullable: notifications the user (or a future
    // producer) created without a plan come back exactly as before.
    const limit = resolveLimit(q, 100);
    return this.prisma.$queryRaw<Record<string, unknown>[]>`
      SELECT
        n.*,
        p.status::text AS plan_status,
        p.expires_at AS plan_expires_at
      FROM notifications n
      LEFT JOIN agent_plans p ON p.id = n.agent_plan_id
      WHERE n.user_id = ${userId}::uuid
        ${q.status ? Prisma.sql`AND n.status::text = ${q.status}` : Prisma.empty}
        ${q.notification_type ? Prisma.sql`AND n.notification_type::text = ${q.notification_type}` : Prisma.empty}
        ${q.entity_type ? Prisma.sql`AND n.entity_type = ${q.entity_type}` : Prisma.empty}
        ${q.entity_id ? Prisma.sql`AND n.entity_id = ${q.entity_id}::uuid` : Prisma.empty}
      ORDER BY n.scheduled_at DESC
      LIMIT ${limit}
    `;
  }

  create(userId: string, dto: z.infer<typeof NotificationCreateSchema>) {
    return this.prisma.notifications.create({
      data: {
        user_id: userId,
        notification_type: dto.notification_type,
        title: dto.title,
        body: dto.body,
        entity_type: dto.entity_type ?? null,
        entity_id: dto.entity_id ?? null,
        scheduled_at: dto.scheduled_at,
        status: 'PENDING',
      },
    });
  }

  async update(userId: string, id: string, dto: z.infer<typeof NotificationUpdateSchema>) {
    const n = await this.prisma.notifications.findFirst({ where: { id, user_id: userId } });
    if (!n) throw AppError.notFound('Notification', id);
    return this.prisma.notifications.update({
      where: { id },
      data: {
        ...(dto.title !== undefined ? { title: dto.title } : {}),
        ...(dto.body !== undefined ? { body: dto.body } : {}),
        ...(dto.scheduled_at !== undefined ? { scheduled_at: dto.scheduled_at } : {}),
        ...(dto.status !== undefined ? { status: dto.status } : {}),
        ...(dto.status === 'READ' ? { read_at: new Date(), sent_at: n.sent_at ?? new Date() } : {}),
      },
    });
  }

  async dismiss(userId: string, id: string) {
    const n = await this.prisma.notifications.findFirst({ where: { id, user_id: userId } });
    if (!n) throw AppError.notFound('Notification', id);
    return this.prisma.notifications.update({ where: { id }, data: { status: 'DISMISSED', read_at: new Date(), sent_at: n.sent_at ?? new Date() } });
  }
}
