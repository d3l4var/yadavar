import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../common/prisma/prisma.service';
import type { AuditEntry } from './audit.service';

/**
 * Durable audit: the outbox.
 *
 * The audit trail is the artefact that proves what the AI saw and did. Writing it
 * inside the business transaction would make every AI request fail when the
 * database hiccups; dropping it silently (the previous behaviour) means the trail
 * has holes exactly when something went wrong — the moment it matters.
 *
 * So: the writer tries the direct insert, and on failure enqueues the same
 * payload here. This service owns the queue and the dispatcher that drains it.
 * It never throws at the caller — a broken audit must not break the request that
 * triggered it, and that includes a broken outbox.
 */

const MAX_ATTEMPTS = 10;
const BATCH = 50;

export interface DrainResult {
  dispatched: number;
  failed: number;
  skipped: number;
}

@Injectable()
export class AuditOutboxService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(AuditOutboxService.name);
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

  onModuleInit(): void {
    const interval = Number(this.config.get<string | number>('AUDIT_OUTBOX_INTERVAL_MS') ?? 30_000);
    if (!Number.isFinite(interval) || interval <= 0) {
      // Explicitly disabled (tests, or an operator draining by hand).
      return;
    }
    this.timer = setInterval(() => {
      void this.drain().catch((error: Error) => this.logger.warn(`outbox drain failed: ${error.message}`));
    }, interval);
    // Never hold the process open for a housekeeping timer.
    this.timer.unref?.();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** Queue one audit entry. Never throws. */
  async enqueue(entry: AuditEntry): Promise<boolean> {
    try {
      await this.prisma.audit_outbox.create({
        data: { payload: entry as unknown as Prisma.InputJsonValue },
      });
      return true;
    } catch (error) {
      // Losing the queue write is the one case where the record really is gone;
      // log it loudly with enough context to reconstruct the row by hand.
      this.logger.error(
        `audit outbox write failed (${entry.action} ${entry.target_entity} user=${entry.user_id}): ${(error as Error).message}`,
      );
      return false;
    }
  }

  /**
   * Move due entries into `ai_audit_log`.
   *
   * Failures stay in the queue with an exponential backoff; after MAX_ATTEMPTS
   * the row is parked (next attempt far in the future) rather than deleted, so an
   * operator can see what was lost and replay it.
   */
  async drain(limit = BATCH): Promise<DrainResult> {
    const due = await this.prisma.audit_outbox.findMany({
      where: { dispatched_at: null, next_attempt_at: { lte: new Date() } },
      orderBy: { created_at: 'asc' },
      take: limit,
    });

    let dispatched = 0;
    let failed = 0;
    let skipped = 0;

    for (const row of due) {
      const entry = row.payload as unknown as AuditEntry;
      try {
        await this.prisma.ai_audit_log.create({
          data: {
            user_id: entry.user_id,
            actor_type: entry.actor_type,
            actor_id: entry.actor_id ?? null,
            action: entry.action,
            target_entity: entry.target_entity ?? 'unknown',
            target_id: entry.target_id ?? null,
            privacy_level: (entry.privacy_level ?? 'NA') as never,
            autonomy_level: (entry.autonomy_level ?? 'NA') as never,
            reason: entry.reason ?? null,
            metadata: (entry.metadata ?? null) as never,
          },
        });
        await this.prisma.audit_outbox.update({
          where: { id: row.id },
          data: { dispatched_at: new Date(), last_error: null },
        });
        dispatched += 1;
      } catch (error) {
        const attempts = row.attempts + 1;
        const parked = attempts >= MAX_ATTEMPTS;
        await this.prisma.audit_outbox
          .update({
            where: { id: row.id },
            data: {
              attempts,
              last_error: String((error as Error).message).slice(0, 500),
              // Exponential backoff, capped at one hour; a parked row is pushed
              // out of the due window so it stops consuming the drain budget.
              next_attempt_at: new Date(Date.now() + (parked ? 365 * 24 * 3600_000 : Math.min(3600_000, 1000 * 2 ** attempts))),
            },
          })
          .catch(() => undefined);
        failed += 1;
        if (parked) skipped += 1;
      }
    }

    if (dispatched || failed) {
      this.logger.log(`audit outbox drained: ${dispatched} dispatched, ${failed} failed, ${skipped} parked`);
    }
    return { dispatched, failed, skipped };
  }

  /** How many entries are still waiting — used by the health check and tests. */
  async pending(): Promise<number> {
    return this.prisma.audit_outbox.count({ where: { dispatched_at: null } });
  }
}
