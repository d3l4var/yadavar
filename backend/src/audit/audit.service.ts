import { Injectable } from '@nestjs/common';
import { PrismaService } from '../common/prisma/prisma.service';

export type AiActorType = 'DISCOVERY' | 'PLANNING' | 'AI_ENHANCEMENT' | 'EXTERNAL';
export type AiAuditAction = 'READ' | 'WRITE' | 'DENIED';

export interface AuditEntry {
  actorType: AiActorType;
  actorId?: string;
  userId: string;
  action: AiAuditAction;
  targetEntity?: string;
  targetId?: string;
  privacyLevel?: string;
  autonomyLevel?: string;
  reason?: string;
  metadata?: Record<string, unknown>;
}

/**
 * Audit Trail — Cross-Module Oversight §10.
 *
 * Every AI access (READ, WRITE, or DENIED) is recorded here so the user can
 * see exactly what the AI layer did. The user-facing endpoint is
 * GET /users/me/ai-audit-log (AuditController).
 *
 * Writes are fire-and-forget (awaited but not in the critical path of user
 * requests) — a failed audit write logs a warning but never breaks the
 * operation that triggered it.
 */
@Injectable()
export class AuditService {
  constructor(private prisma: PrismaService) {}

  async log(entry: AuditEntry): Promise<void> {
    try {
      await this.prisma.aiAuditLog.create({
        data: {
          actorType: entry.actorType,
          actorId: entry.actorId ?? null,
          userId: entry.userId,
          action: entry.action,
          targetEntity: entry.targetEntity ?? null,
          targetId: entry.targetId ?? null,
          privacyLevel: entry.privacyLevel ?? null,
          autonomyLevel: entry.autonomyLevel ?? null,
          reason: entry.reason ?? null,
          metadata: entry.metadata ?? {},
        },
      });
    } catch (err) {
      // Audit must never break the operation it records.
      // eslint-disable-next-line no-console
      console.error('[audit] failed to write log', err);
    }
  }

  /**
   * User-facing audit log — Cross-Module Oversight §10.3.
   * Returns the most recent entries first, paginated by cursor.
   */
  async getUserAuditLog(
    userId: string,
    params: { from?: Date; to?: Date; limit?: number; cursor?: string },
  ) {
    const from = params.from ?? daysAgo(10);
    const to = params.to ?? new Date();
    const limit = Math.min(params.limit ?? 50, 100);

    const rows = await this.prisma.aiAuditLog.findMany({
      where: {
        userId,
        timestamp: { gte: from, lte: to },
      },
      orderBy: { timestamp: 'desc' },
      take: limit + 1,
      ...(params.cursor
        ? { cursor: { id: params.cursor }, skip: 1 }
        : {}),
    });

    const hasMore = rows.length > limit;
    const data = hasMore ? rows.slice(0, limit) : rows;
    const nextCursor = hasMore ? data[data.length - 1]?.id : null;

    return {
      success: true,
      data,
      meta: { pagination: { cursor: nextCursor, has_more: hasMore } },
    };
  }
}

function daysAgo(n: number): Date {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return d;
}
