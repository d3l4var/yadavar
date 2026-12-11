import { Injectable, Logger } from '@nestjs/common';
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
 * GET /users/me/ai-audit-log, served by AiController (ai/ai.controller.ts).
 *
 * A second controller on that path used to live in this module. It was never
 * registered as a controller, read `req.user.id` while JwtAuthGuard sets
 * `req.user.userId`, and would have returned every user's rows had it ever been
 * wired in (Prisma drops an `undefined` filter). It is deleted, and
 * `test/app.e2e-spec.ts` now proves the live endpoint is owner-scoped.
 *
 * Writes are fire-and-forget (awaited but not in the critical path of user
 * requests) — a failed audit write logs a warning but never breaks the
 * operation that triggered it.
 *
 * BUG 6,12 FIX: all Prisma model/field names corrected to snake_case,
 * and console.error replaced with NestJS Logger for structured logging.
 */
@Injectable()
export class AuditService {
  private readonly logger = new Logger(AuditService.name);

  constructor(private prisma: PrismaService) {}

  async log(entry: AuditEntry): Promise<void> {
    try {
      await this.prisma.ai_audit_log.create({
        data: {
          actor_type: entry.actorType,
          actor_id: entry.actorId ?? null,
          user_id: entry.userId,
          action: entry.action,
          target_entity: entry.targetEntity ?? null,
          target_id: entry.targetId ?? null,
          // The table types these columns (enums, NOT NULL): 'NA' is the
          // documented "not applicable" value, not a missing one.
          privacy_level: (entry.privacyLevel ?? 'NA') as never,
          autonomy_level: (entry.autonomyLevel ?? 'NA') as never,
          reason: entry.reason ?? null,
          metadata: (entry.metadata ?? {}) as never,
        },
      });
    } catch (err) {
      // Audit must never break the operation it records.
      // BUG 12: replaced console.error with structured Logger.warn
      this.logger.warn(
        `Failed to write audit log: ${err instanceof Error ? err.message : String(err)}`,
      );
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

    const rows = await this.prisma.ai_audit_log.findMany({
      where: {
        user_id: userId,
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
