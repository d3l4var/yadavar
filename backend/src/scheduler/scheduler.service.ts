import { randomUUID } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { RedisService } from '../common/redis/redis.service';
import { PlanRetentionService } from '../agent/plans/plan-retention.service';
import { AuditOutboxService } from '../ai/audit-outbox.service';
import { WebhooksService } from '../integrations/webhooks.service';
import { ProactiveService } from '../notifications/proactive.service';
import { PlanExecutionService } from '../agent/plans/plan-execution.service';
import { FollowupService } from '../agent/activity/followup.service';
import { MetricsService } from '../metrics/metrics.module';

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
/** Last-run status per job is kept for a week so a missed night is still visible. */
const LAST_RUN_TTL_SECONDS = 7 * 24 * 3600;

const JOB_NAMES = ['retention', 'outbox', 'webhooks', 'proactive', 'scheduled', 'followups'] as const;
export type SchedulerJobName = (typeof JOB_NAMES)[number];

export interface SchedulerJobLastRun {
  at: string;
  ran: boolean;
  duration_ms: number;
  error?: string;
  result?: unknown;
}

export interface SchedulerJobResult {
  ran: boolean;
  result?: unknown;
  error?: string;
}

export interface SchedulerTickReport {
  ran_at: string;
  jobs: Record<SchedulerJobName, SchedulerJobResult>;
}

export interface SchedulerStatusReport {
  checked_at: string;
  jobs: Record<SchedulerJobName, { last: SchedulerJobLastRun | null; locked: boolean }>;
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
    private readonly metrics: MetricsService,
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

  /**
   * What the last tick did, per job, plus whether a lock is still held.
   *
   * The journal line is for a human reading logs; this is for monitoring: a job
   * that has not succeeded for hours, or one whose lock is still held (a run
   * that died mid-sweep — the lock expires after LOCK_TTL_MS and the next tick
   * retries) is visible without grepping.
   */
  async status(): Promise<SchedulerStatusReport> {
    const jobs = {} as SchedulerStatusReport['jobs'];
    for (const name of JOB_NAMES) {
      jobs[name] = { last: await this.lastRun(name), locked: await this.isLocked(`scheduler:tick:${name}`) };
    }
    return { checked_at: new Date().toISOString(), jobs };
  }

  private async lastRun(name: SchedulerJobName): Promise<SchedulerJobLastRun | null> {
    try {
      const raw = await this.redis.client.get(`scheduler:last:${name}`);
      return raw ? (JSON.parse(raw) as SchedulerJobLastRun) : null;
    } catch {
      return null;
    }
  }

  /** Persist the last run (best effort: a Redis hiccup must not fail the job). */
  private async rememberLastRun(name: SchedulerJobName, entry: SchedulerJobLastRun): Promise<void> {
    try {
      await this.redis.client.set(`scheduler:last:${name}`, JSON.stringify(entry), 'EX', LAST_RUN_TTL_SECONDS);
    } catch (error) {
      this.logger.warn(`scheduler last-run write failed for ${name}: ${(error as Error).message}`);
    }
  }

  /** Run one job under its own Redis lock; never throws into the caller. */
  private async runLocked(name: SchedulerJobName, job: () => Promise<unknown>): Promise<SchedulerJobResult> {
    const key = `scheduler:tick:${name}`;
    const token = randomUUID();
    const started = Date.now();
    let acquired: string | null = null;
    try {
      acquired = await this.redis.client.set(key, token, 'PX', LOCK_TTL_MS, 'NX');
    } catch (error) {
      // Redis down: the tick still runs the job — an unlocked run is better
      // than a stalled clock, and every job is idempotent.
      this.logger.warn(`scheduler lock unavailable for ${name}: ${(error as Error).message}`);
    }
    if (acquired === null && (await this.isLocked(key))) {
      // Another tick (or a run that died mid-sweep and still holds the lock)
      // owns this job; it will be retried once the lock expires.
      this.metrics.schedulerJobRuns.inc({ job: name, outcome: 'skipped' });
      return { ran: false };
    }
    try {
      const result = await job();
      const duration = Date.now() - started;
      this.metrics.schedulerJobRuns.inc({ job: name, outcome: 'ran' });
      this.metrics.schedulerJobDuration.observe({ job: name }, duration / 1000);
      this.metrics.schedulerLastSuccess.set({ job: name }, Math.floor(Date.now() / 1000));
      await this.rememberLastRun(name, { at: new Date().toISOString(), ran: true, duration_ms: duration, result });
      return { ran: true, result };
    } catch (error) {
      const duration = Date.now() - started;
      this.metrics.schedulerJobRuns.inc({ job: name, outcome: 'failed' });
      this.metrics.schedulerJobDuration.observe({ job: name }, duration / 1000);
      this.logger.warn(`scheduler job ${name} failed: ${(error as Error).message}`);
      await this.rememberLastRun(name, {
        at: new Date().toISOString(),
        ran: true,
        duration_ms: duration,
        error: (error as Error).message,
      });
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
