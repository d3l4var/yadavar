import { randomUUID } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { RedisService } from '../common/redis/redis.service';
import { PlanRetentionService } from '../agent/plans/plan-retention.service';
import { AuditOutboxService } from '../ai/audit-outbox.service';
import { WebhooksService } from '../integrations/webhooks.service';
import { ProactiveService } from '../notifications/proactive.service';
import { PlanExecutionService } from '../agent/plans/plan-execution.service';
import { FollowupService } from '../agent/activity/followup.service';

/**
 * A5 — the background tick.
 *
 * Four jobs already exist inside the API process as `setInterval` timers
 * (notification dispatch, the proactive sweep, the webhook drain and the audit
 * outbox drain) and one — plan retention — has no scheduler at all: its sweep
 * only runs lazily when a user creates a plan. That is fine for a single
 * process that never restarts; it is not a schedule.
 *
 * The tick is a single entry point an external timer calls. Each job is:
 *
 *   * idempotent — the job bodies were already safe to repeat;
 *   * locked — `SET NX PX` per job on Redis, so an overlapping tick (timer +
 *     a manual call, or two API instances) skips instead of double-running;
 *   * isolated — a failure in one job is reported and the next job still runs;
 *   * observable — the caller gets counts, and the timer's output lands in the
 *     service journal.
 *
 * The in-process timers stay for now: the tick does not replace them, it gives
 * the deployment a clock that survives restarts and can be tested.
 */

const LOCK_TTL_MS = 120_000;

export interface SchedulerJobResult {
  ran: boolean;
  result?: unknown;
  error?: string;
}

export interface SchedulerTickReport {
  ran_at: string;
  jobs: Record<'retention' | 'outbox' | 'webhooks' | 'proactive' | 'scheduled' | 'followups', SchedulerJobResult>;
}

@Injectable()
export class SchedulerService {
  private readonly logger = new Logger(SchedulerService.name);

  constructor(
    private readonly redis: RedisService,
    private readonly retention: PlanRetentionService,
    private readonly outbox: AuditOutboxService,
    private readonly webhooks: WebhooksService,
    private readonly proactive: ProactiveService,
    private readonly execution: PlanExecutionService,
    private readonly followups: FollowupService,
  ) {}

  async tick(): Promise<SchedulerTickReport> {
    return {
      ran_at: new Date().toISOString(),
      jobs: {
        retention: await this.runLocked('retention', () => this.retention.sweep()),
        outbox: await this.runLocked('outbox', () => this.outbox.drain()),
        webhooks: await this.runLocked('webhooks', () => this.webhooks.drain()),
        proactive: await this.runLocked('proactive', () => this.proactive.runOnce()),
        scheduled: await this.runLocked('scheduled', () => this.execution.runDueScheduled()),
        followups: await this.runLocked('followups', () => this.followups.sweep()),
      },
    };
  }

  /** Run one job under its own Redis lock; never throws into the caller. */
  private async runLocked(name: string, job: () => Promise<unknown>): Promise<SchedulerJobResult> {
    const key = `scheduler:tick:${name}`;
    const token = randomUUID();
    let acquired: string | null = null;
    try {
      acquired = await this.redis.client.set(key, token, 'PX', LOCK_TTL_MS, 'NX');
    } catch (error) {
      // Redis down: the tick still runs the job — an unlocked run is better
      // than a stalled clock, and every job is idempotent.
      this.logger.warn(`scheduler lock unavailable for ${name}: ${(error as Error).message}`);
    }
    if (acquired === null && (await this.isLocked(key))) {
      return { ran: false };
    }
    try {
      return { ran: true, result: await job() };
    } catch (error) {
      this.logger.warn(`scheduler job ${name} failed: ${(error as Error).message}`);
      return { ran: true, error: (error as Error).message };
    } finally {
      await this.release(key, token);
    }
  }

  private async isLocked(key: string): Promise<boolean> {
    try {
      return (await this.redis.client.get(key)) !== null;
    } catch {
      return false;
    }
  }

  /** Compare-and-delete: only the holder releases its own lock. */
  private async release(key: string, token: string): Promise<void> {
    try {
      await this.redis.client.eval(
        "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end",
        1,
        key,
        token,
      );
    } catch (error) {
      this.logger.warn(`scheduler lock release failed for ${key}: ${(error as Error).message}`);
    }
  }
}
