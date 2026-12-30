/**
 * A3.1/A3.2 — Proactive suggestions service.
 *
 * A periodic sweep over users who opted in (`preferences.ai.proactive = true`).
 * It reads the user's own tasks, picks at most one candidate (overdue, then
 * stalled), and writes a `CONTEXT_BASED` notification row the bell already
 * knows how to show.
 *
 * A3.2 — each suggestion now carries its own one-step `tasks.update` plan
 * (template-built, no LLM) so the bell can offer a single-click apply. The
 * plan and the notification are created in ONE transaction: a suggestion
 * whose plan insert failed would be a dead apply button, and a plan whose
 * notification insert failed would be a suggestion nobody was shown — both
 * are half-features the user must never see. The user still approves
 * everything; nothing runs on their behalf.
 *
 * The interval is `PROACTIVE_INTERVAL_MS` (default 5 minutes, `0` disables) —
 * same pattern as the audit outbox. Every guarantee (quiet hours, daily cap,
 * dedupe) is enforced in `proactive-rules.ts`, not here.
 */
import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { task_status } from '@prisma/client';
import { PrismaService } from '../common/prisma/prisma.service';
import { AiAuditService } from '../ai/audit.service';
import { PLAN_TTL_MINUTES, messageDigest } from '../agent/plans/plan-contract';
import {
  buildProactivePlanBody,
  proactivePlanDigest,
  splitSteps,
  PROACTIVE_INTENT,
} from './proactive-plan-templates';
import {
  ADAPTIVE_SILENCE_WINDOW_HOURS,
  buildProactiveNotification,
  canEmit,
  isAdaptiveSilence,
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

    // A-012 — Adaptive Silence: three ignored suggestions in a week and the
    // assistant goes quiet for 72 hours instead of adding to the noise.
    const silenceWindowStart = new Date(now.getTime() - ADAPTIVE_SILENCE_WINDOW_HOURS * 3600 * 1000);
    const [recentEmitted, recentRead, lastEmitted] = await Promise.all([
      this.prisma.notifications.count({
        where: { user_id: userId, notification_type: 'CONTEXT_BASED', scheduled_at: { gte: silenceWindowStart } },
      }),
      this.prisma.notifications.count({
        where: {
          user_id: userId,
          notification_type: 'CONTEXT_BASED',
          scheduled_at: { gte: silenceWindowStart },
          read_at: { not: null },
        },
      }),
      this.prisma.notifications.findFirst({
        where: { user_id: userId, notification_type: 'CONTEXT_BASED' },
        orderBy: { scheduled_at: 'desc' },
        select: { scheduled_at: true },
      }),
    ]);
    const adaptiveSilence = isAdaptiveSilence({
      recentEmitted,
      recentRead,
      lastEmittedAt: lastEmitted?.scheduled_at ?? null,
      now,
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
      select: {
        id: true,
        title: true,
        status: true,
        due_date: true,
        updated_at: true,
        // A3.3 — SPLIT eligibility is decided in the same query (spec risk:
        // filtering in memory would let a big task fall back to READY).
        estimated_duration_minutes: true,
        _count: { select: { other_tasks: { where: { deleted_at: null } } } },
      },
    });

    const tasks: ProactiveTask[] = rows.map((row) => ({
      id: row.id,
      title: row.title,
      status: row.status,
      due_date: row.due_date,
      updated_at: row.updated_at,
      estimated_duration_minutes: row.estimated_duration_minutes,
      subtask_count: row._count.other_tasks,
    }));

    const candidates = rankCandidates(tasks, now);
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
        adaptiveSilence,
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

      // A3.3 — a splittable stalled task says how many steps its plan carries.
      const steps = candidate.rule === 'STALLED_TASK' ? splitSteps(candidate.task, now) : null;
      const message = buildProactiveNotification(candidate.rule, candidate.task, true, steps?.length ?? null);

      // A3.2 — the suggestion carries its own plan (spec D5): built here,
      // before the notification exists, so the two land in one transaction.
      const planId = randomUUID();
      const notificationId = randomUUID();
      const conversationId = randomUUID();
      const planBody = buildProactivePlanBody(candidate, now, timezone);
      const expiresAt = new Date(now.getTime() + PLAN_TTL_MINUTES * 60_000);

      await this.prisma.$transaction([
        this.prisma.$executeRaw`
          INSERT INTO agent_plans (
            id, user_id, conversation_id, intent, message_digest,
            plan, status, expires_at
          ) VALUES (
            ${planId}::uuid, ${userId}::uuid, ${conversationId}::uuid,
            ${PROACTIVE_INTENT},
            ${messageDigest(proactivePlanDigest(candidate.rule, candidate.task.id))},
            ${JSON.stringify(planBody)}::jsonb, 'PENDING', ${expiresAt}
          )
        `,
        this.prisma.$executeRaw`
          INSERT INTO notifications (
            id, user_id, notification_type, title, body, entity_type,
            entity_id, scheduled_at, sent_at, status, agent_plan_id
          ) VALUES (
            ${notificationId}::uuid, ${userId}::uuid, 'CONTEXT_BASED',
            ${message.title}, ${message.body}, 'task', ${candidate.task.id}::uuid,
            ${now}, ${now}, 'SENT', ${planId}::uuid
          )
        `,
      ]);

      await this.audit.record({
        user_id: userId,
        actor_type: 'PLANNING',
        action: 'SUGGEST',
        target_entity: 'notification',
        target_id: notificationId,
        privacy_level: 'NA',
        autonomy_level: 'NA',
        reason: candidate.rule,
        metadata: { rule: candidate.rule, task_id: candidate.task.id, plan_id: planId },
      });

      return true;
    }

    return false;
  }
}
