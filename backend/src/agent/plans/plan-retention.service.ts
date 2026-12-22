/**
 * AX-4 — Retention Sweeper Service (ADR-A01 §3.2)
 *
 * Runs the retention policy on agent_plans:
 *   PENDING/SCHEDULED + expired → EXPIRE  (status → EXPIRED)
 *
 * A SCHEDULED plan (A5.4) whose scheduled window passed without running — the
 * capability was withdrawn, the tick missed it — must not stay SCHEDULED
 * forever: nothing would ever run it again and reject() refuses an expired
 * plan, so it would be stuck invisible.
 *   COMPLETED + old     → DELETE  (hard delete)
 *   FAILED + old        → DELETE  (hard delete)
 *   UNDONE              → DELETE  (hard delete immediately)
 *
 * This service is called:
 *   1. lazily — before any create() call, to expire stale PENDING plans
 *   2. by a cron job (if configured) to hard-delete old completed plans
 *
 * The sweeper is idempotent: running it twice does the same as running it once.
 */
import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../common/prisma/prisma.service';
import { COMPLETED_RETENTION_DAYS } from './conversation-context';

@Injectable()
export class PlanRetentionService {
  private readonly logger = new Logger(PlanRetentionService.name);

  constructor(private readonly prisma: PrismaService) {}

  /**
   * Expire stale PENDING plans (lazy sweep — called before create()).
   * A PENDING plan is expired if its expires_at is in the past.
   * Returns the number of plans expired.
   */
  async expirePending(): Promise<number> {
    const now = new Date();
    const result = await this.prisma.$executeRaw`
      UPDATE agent_plans
      SET status = 'EXPIRED', updated_at = ${now}
      WHERE status IN ('PENDING', 'SCHEDULED')
        AND expires_at <= ${now}
    `;
    return result;
  }

  /**
   * Hard-delete old completed/failed/undone plans (cron sweep).
   * Completed/FAILED plans older than 7 days are deleted.
   * UNDONE plans are deleted immediately.
   * Returns the number of plans deleted.
   */
  async deleteOld(): Promise<number> {
    const sevenDaysAgo = new Date(Date.now() - COMPLETED_RETENTION_DAYS * 24 * 60 * 60 * 1000);

    // Delete UNDONE plans immediately
    const undoneResult = await this.prisma.$executeRaw`
      DELETE FROM agent_plans
      WHERE status = 'UNDONE'
    `;

    // Delete old COMPLETED and FAILED plans
    const oldResult = await this.prisma.$executeRaw`
      DELETE FROM agent_plans
      WHERE status IN ('COMPLETED', 'FAILED')
        AND completed_at < ${sevenDaysAgo}
    `;

    const total = undoneResult + oldResult;
    if (total > 0) {
      this.logger.log(`retention sweep: expired/deleted ${total} plans`);
    }
    return total;
  }

  /**
   * Count plans in a conversation (for max-5-per-conversation check).
   * Owner-scoped: only counts the caller's plans.
   */
  async countConversationPlans(userId: string, conversationId: string): Promise<number> {
    const rows = await this.prisma.$queryRaw<{ count: number }[]>`
      SELECT count(*)::int as count
      FROM agent_plans
      WHERE user_id = ${userId}::uuid
        AND conversation_id = ${conversationId}::uuid
    `;
    return rows[0]?.count ?? 0;
  }

  /**
   * Full sweep — call both expirePending and deleteOld.
   * This is what a cron job would call.
   */
  async sweep(): Promise<{ expired: number; deleted: number }> {
    const expired = await this.expirePending();
    const deleted = await this.deleteOld();
    return { expired, deleted };
  }
}
