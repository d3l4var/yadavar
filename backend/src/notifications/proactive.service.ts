/**
 * A3.1 — Proactive suggestions service.
 *
 * A periodic sweep over users who opted in (`preferences.ai.proactive = true`).
 * It reads the user's own tasks, picks at most one candidate (overdue, then
 * stalled), and writes a `CONTEXT_BASED` notification row the bell already
 * knows how to show. Nothing is changed on the user's behalf: a suggestion is
 * a sentence, not an action.
 *
 * The interval is `PROACTIVE_INTERVAL_MS` (default 5 minutes, `0` disables) —
 * same pattern as the audit outbox. Every guarantee (quiet hours, daily cap,
 * dedupe) is enforced in `proactive-rules.ts`, not here.
 */
import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import type { task_status } from '@prisma/client';
import { PrismaService } from '../common/prisma/prisma.service';
import { AiAuditService } from '../ai/audit.service';
import {
  buildProactiveNotification,
  canEmit,
  rankCandidates,
  PROACTIVE_DEDUPE_HOURS,
  STALLED_AFTER_MINUTES,
  type ProactiveTask,
} from './proactive-rules';

const OPEN_STATUSES = ['INBOX', 'READY', 'SCHEDULED', 'IN_PROGRESS', 'BLOCKED', 'STUCK'];

@Injectable()
export class ProactiveService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ProactiveService.name);
  private timer?: NodeJS.Timeout;

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AiAuditService,
  ) {}

  onModuleInit() {
    const raw = process.env.PROACTIVE_INTERVAL_MS;
    const interval = raw === undefined ? 300_000 : Number(raw);
    if (!Number.isFinite(interval) || interval <= 0) return;
    this.timer = setInterval(() => void this.runOnce(), interval);
    this.timer.unref?.();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  /**
   * One sweep. Exposed so tests (and an operator) can run it deterministically
   * with an explicit clock instead of waiting for the timer.
   */
  async runOnce(now: Date = new Date()): Promise<{ emitted: number; skipped: number }> {
    let emitted = 0;
    let skipped = 0;
    try {
      const users = await this.prisma.users.findMany({
        where: { preferences: { path: ['ai', 'proactive'], equals: true } },
        select: { id: true, timezone: true },
      });

      for (const user of users) {
        try {
          const created = await this.evaluateUser(user.id, user.timezone, now);
          if (created) emitted += 1;
          else skipped += 1;
        } catch (error) {
          skipped += 1;
          this.logger.warn(`proactive: user ${user.id.slice(0, 8)} failed: ${(error as Error).message}`);
        }
      }
    } catch (error) {
      this.logger.warn(`proactive sweep failed: ${(error as Error).message}`);
    }
    return { emitted, skipped };
  }

  /** Evaluate one user; returns true when a notification row was created. */
  async evaluateUser(userId: string, timezone: string | null, now: Date): Promise<boolean> {
    const since = new Date(now.getTime() - PROACTIVE_DEDUPE_HOURS * 3600 * 1000);

    const emittedLast24h = await this.prisma.notifications.count({
      where: {
        user_id: userId,
        notification_type: 'CONTEXT_BASED',
        scheduled_at: { gte: since },
      },
    });

    const stalledBefore = new Date(now.getTime() - STALLED_AFTER_MINUTES * 60_000);
    const rows = await this.prisma.tasks.findMany({
      where: {
        user_id: userId,
        deleted_at: null,
        status: { in: OPEN_STATUSES as task_status[] },
        OR: [
          { due_date: { lt: now } },
          { status: 'IN_PROGRESS' as task_status, updated_at: { lte: stalledBefore } },
        ],
      },
      orderBy: [{ due_date: 'asc' }, { updated_at: 'asc' }],
      take: 20,
      select: { id: true, title: true, status: true, due_date: true, updated_at: true },
    });

    const candidates = rankCandidates(rows as ProactiveTask[], now);
    if (candidates.length === 0) return false;

    for (const candidate of candidates) {
      // A task already nudged in the window is skipped so the *next* overdue
      // task can be suggested — the oldest one must not silence the rest.
      const already = await this.prisma.notifications.count({
        where: {
          user_id: userId,
          notification_type: 'CONTEXT_BASED',
          entity_type: 'task',
          entity_id: candidate.task.id,
          scheduled_at: { gte: since },
        },
      });

      const decision = canEmit({
        now,
        timezone,
        emittedLast24h,
        alreadyNotifiedForEntity: already > 0,
      });
      if (!decision.allowed) {
        // Quiet hours and the cap are per-user, not per-candidate: stop here.
        // A duplicate only skips this candidate.
        if (decision.reason !== 'DUPLICATE') {
          this.logger.debug(`proactive: skipped ${candidate.rule} for ${userId.slice(0, 8)} (${decision.reason})`);
          return false;
        }
        continue;
      }

      const message = buildProactiveNotification(candidate.rule, candidate.task);
      const created = await this.prisma.notifications.create({
        data: {
          user_id: userId,
          notification_type: 'CONTEXT_BASED',
          title: message.title,
          body: message.body,
          entity_type: 'task',
          entity_id: candidate.task.id,
          scheduled_at: now,
          sent_at: now,
          status: 'SENT',
        },
      });

      await this.audit.record({
        user_id: userId,
        actor_type: 'PLANNING',
        action: 'SUGGEST',
        target_entity: 'notification',
        target_id: created.id,
        privacy_level: 'NA',
        autonomy_level: 'NA',
        reason: candidate.rule,
        metadata: { rule: candidate.rule, task_id: candidate.task.id },
      });

      return true;
    }

    return false;
  }
}
