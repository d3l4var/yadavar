import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../common/prisma/prisma.service';
import { AppError } from '../common/http/app-error';
import { AiEventBus, type AiEvent } from './events';
import { AuditOutboxService } from './audit-outbox.service';

/**
 * P3.1 — layer three: the audit trail (Cross-Module Oversight §۱۰).
 *
 * Every AI access to user data lands here — reads, writes and refusals. Two
 * rules keep it honest:
 *
 *  - **A failed audit write never fails the request.** Losing a log line is bad;
 *    taking the endpoint down because of it is worse. The failure is logged.
 *  - **The user can read their own trail.** `list()` is scoped by `user_id` and
 *    bounded by a date range, so "what did the AI see?" has an answer that is not
 *    a promise in a document.
 */

export type AuditAction = 'READ' | 'WRITE' | 'DENIED' | 'SUGGEST';
export type AuditActor = 'DISCOVERY' | 'PLANNING' | 'AI_ENHANCEMENT' | 'EXTERNAL';

export interface AuditEntry {
  user_id: string;
  actor_type: AuditActor;
  actor_id?: string | null;
  action: AuditAction;
  target_entity: string;
  target_id?: string | null;
  privacy_level?: 'PUBLIC' | 'STANDARD' | 'PRIVATE' | 'NA';
  autonomy_level?: 'AUTO' | 'USER_APPROVAL' | 'PENDING' | 'DENIED' | 'NA';
  reason?: string | null;
  metadata?: Record<string, unknown> | null;
}

export interface AuditQuery {
  from?: string;
  to?: string;
  action?: AuditAction;
  limit?: number;
}

const MAX_LIMIT = 200;

@Injectable()
export class AiAuditService {
  private readonly logger = new Logger(AiAuditService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly events: AiEventBus,
    private readonly outbox: AuditOutboxService,
  ) {}

  /**
   * Records one access. Never throws: a broken audit must not break the caller.
   *
   * A failed insert is not dropped. It goes to the outbox, which the dispatcher
   * drains with backoff — the trail keeps its record even when the audit table is
   * the thing that is failing.
   */
  async record(entry: AuditEntry): Promise<void> {
    try {
      await this.prisma.ai_audit_log.create({
        data: {
          user_id: entry.user_id,
          actor_type: entry.actor_type,
          actor_id: entry.actor_id ?? null,
          action: entry.action,
          target_entity: entry.target_entity,
          target_id: entry.target_id ?? null,
          privacy_level: entry.privacy_level ?? 'NA',
          autonomy_level: entry.autonomy_level ?? 'NA',
          reason: entry.reason ?? null,
          metadata: (entry.metadata ?? null) as Prisma.InputJsonValue,
        },
      });
    } catch (error) {
      this.logger.warn(`audit write failed (${entry.action} ${entry.target_entity}): ${(error as Error).message}`);
      await this.outbox.enqueue(entry);
    }
    // The bus is for other consumers; the write above is what the user can read.
    this.events.publish({
      type: 'ai.access',
      user_id: entry.user_id,
      actor_type: entry.actor_type,
      action: entry.action,
      target_entity: entry.target_entity,
      target_id: entry.target_id ?? null,
      reason: entry.reason ?? null,
      metadata: entry.metadata ?? null,
    } satisfies AiEvent);
  }

  async list(userId: string, query: AuditQuery = {}) {
    const from = query.from ? new Date(query.from) : null;
    const to = query.to ? new Date(query.to) : null;
    if (from && Number.isNaN(from.getTime())) throw AppError.validation('from must be a valid date', { from: query.from });
    if (to && Number.isNaN(to.getTime())) throw AppError.validation('to must be a valid date', { to: query.to });
    if (from && to && from > to) throw AppError.validation('from must not be after to', { from: query.from, to: query.to });

    const limit = Math.min(Math.max(Number(query.limit ?? 50) || 50, 1), MAX_LIMIT);
    return this.prisma.ai_audit_log.findMany({
      where: {
        user_id: userId,
        ...(query.action ? { action: query.action } : {}),
        ...(from || to
          ? { timestamp: { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } }
          : {}),
      },
      orderBy: { timestamp: 'desc' },
      take: limit,
      select: {
        id: true,
        timestamp: true,
        actor_type: true,
        actor_id: true,
        action: true,
        target_entity: true,
        target_id: true,
        privacy_level: true,
        autonomy_level: true,
        reason: true,
        metadata: true,
      },
    });
  }
}
