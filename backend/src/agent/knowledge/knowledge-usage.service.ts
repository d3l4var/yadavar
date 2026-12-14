/**
 * KAP-6 — the usage log.
 *
 * `knowledge_usage_log` answers one question the product owes its users: *which*
 * published research informed *which* answer. It is append-only and it holds no
 * question text and no answer text — the KB is public, the user's sentence is not.
 *
 * Two rules make this safe to call from a request path:
 *
 *   1. **It never fails the turn.** A missing log row is a gap in an audit trail;
 *      a 500 on a counsel answer is a broken product. The failure is logged and
 *      swallowed, the same way `AiAuditService` treats its outbox.
 *   2. **It records what happened, not what was hoped.** A template answer logs
 *      `accepted: false` with the fallback reason, so "the model answered" and
 *      "the provider timed out" stay distinguishable after the fact.
 */

import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../common/prisma/prisma.service';

export interface UsageRecord {
  userId: string;
  /** The agent run this turn belongs to, when there is one. */
  runId?: string | null;
  /** KB entries that reached the prompt. Empty when nothing was retrieved. */
  entryIds: string[];
  /** The intent that triggered the retrieval (`COUNSEL`, `PLAN`, …). */
  intent: string;
  emotion?: string | null;
  /** The model that answered; null when the template did. */
  provider?: string | null;
  tokensUsed?: number | null;
  /** True only when the model's answer was the one returned to the user. */
  accepted: boolean;
  /** Why the template answered instead, when it did. */
  rejectionReason?: string | null;
}

const MAX_CODE = 50;

@Injectable()
export class KnowledgeUsageService {
  private readonly logger = new Logger(KnowledgeUsageService.name);

  constructor(private readonly prisma: PrismaService) {}

  async record(input: UsageRecord): Promise<void> {
    try {
      await this.prisma.knowledge_usage_log.create({
        data: {
          user_id: input.userId,
          run_id: input.runId ?? null,
          entry_ids: input.entryIds,
          intent: input.intent.slice(0, 30),
          emotion: input.emotion ? input.emotion.slice(0, 100) : null,
          provider: input.provider ? input.provider.slice(0, MAX_CODE) : null,
          tokens_used: input.tokensUsed ?? null,
          response_accepted: input.accepted,
          rejection_reason: input.rejectionReason ? input.rejectionReason.slice(0, MAX_CODE) : null,
        },
      });
    } catch (error) {
      // Never let the audit trail take the answer down with it.
      this.logger.warn(`knowledge usage not recorded: ${(error as Error).message}`);
    }
  }

  /** How many answers in the last `days` were grounded in the KB. For the AI page. */
  async summary(userId: string, days = 30): Promise<{ total: number; grounded: number; entries: number }> {
    const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
    const rows = await this.prisma.knowledge_usage_log.findMany({
      where: { user_id: userId, created_at: { gte: since } },
      select: { entry_ids: true, response_accepted: true },
    });
    const entryIds = new Set<string>();
    for (const row of rows) for (const id of row.entry_ids) entryIds.add(id);
    return {
      total: rows.length,
      grounded: rows.filter((row) => row.response_accepted).length,
      entries: entryIds.size,
    };
  }
}
