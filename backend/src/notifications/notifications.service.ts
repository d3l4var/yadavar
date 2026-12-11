import { Prisma } from '@prisma/client';
import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { resolveLimit } from '../common/pagination';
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

  constructor(private readonly prisma: PrismaService) {}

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
      const res = await this.prisma.notifications.updateMany({
        where: { status: 'PENDING', scheduled_at: { lte: new Date() } },
        data: { status: 'SENT', sent_at: new Date() },
      });
      if (res.count) this.logger.log(`dispatched ${res.count} due notification(s)`);
    } catch (e) {
      this.logger.warn(`dispatch failed: ${e.message}`);
    }
  }

  async list(userId: string, q: Record<string, string | undefined>) {
    return this.prisma.notifications.findMany({
      where: {
        user_id: userId,
        ...(q.status ? { status: q.status as Prisma.notificationsWhereInput['status'] } : {}),
        ...(q.notification_type
          ? { notification_type: q.notification_type as Prisma.notificationsWhereInput['notification_type'] }
          : {}),
        ...(q.entity_type ? { entity_type: q.entity_type } : {}),
        ...(q.entity_id ? { entity_id: q.entity_id } : {}),
      },
      orderBy: { scheduled_at: 'desc' },
      take: resolveLimit(q, 100),
    });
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
