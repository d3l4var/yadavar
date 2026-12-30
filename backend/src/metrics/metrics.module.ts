import { Controller, Get, Global, Header, Injectable, Module } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { CallHandler, ExecutionContext, NestInterceptor } from '@nestjs/common';
import { Observable, tap } from 'rxjs';
import { collectDefaultMetrics, Counter, Gauge, Histogram, Registry } from 'prom-client';
import { Public } from '../common/auth/public.decorator';
import { PrismaService } from '../common/prisma/prisma.service';
import { RedisService } from '../common/redis/redis.service';

/**
 * Prometheus instrumentation (Runbook §6 — monitoring).
 *
 * Exposed at `/metrics`, outside the `/api/v1` prefix and not proxied by nginx,
 * so only operators inside the host/container can scrape it.
 */
@Injectable()
export class MetricsService {
  readonly registry = new Registry();

  readonly httpRequests = new Counter({
    name: 'yadavar_http_requests_total',
    help: 'HTTP requests by method, route and status code',
    labelNames: ['method', 'route', 'status'] as const,
    registers: [this.registry],
  });

  readonly httpDuration = new Histogram({
    name: 'yadavar_http_request_duration_seconds',
    help: 'HTTP request latency in seconds',
    labelNames: ['method', 'route', 'status'] as const,
    buckets: [0.01, 0.05, 0.1, 0.3, 0.5, 1, 2, 5, 10],
    registers: [this.registry],
  });

  /** Background tick (A5/#182): one increment per job outcome. */
  readonly schedulerJobRuns = new Counter({
    name: 'yadavar_scheduler_job_runs_total',
    help: 'Background tick job outcomes by job name',
    labelNames: ['job', 'outcome'] as const,
    registers: [this.registry],
  });

  readonly schedulerJobDuration = new Histogram({
    name: 'yadavar_scheduler_job_duration_seconds',
    help: 'Background tick job duration in seconds',
    labelNames: ['job'] as const,
    buckets: [0.01, 0.05, 0.1, 0.5, 1, 2, 5, 10, 30],
    registers: [this.registry],
  });

  /** Unix seconds of the last successful run — alert on staleness, not on a crash. */
  readonly schedulerLastSuccess = new Gauge({
    name: 'yadavar_scheduler_last_success_timestamp_seconds',
    help: 'Unix timestamp of the last successful run of a background job',
    labelNames: ['job'] as const,
    registers: [this.registry],
  });

  /** How late a due notification was actually dispatched. */
  readonly notificationDispatchDelay = new Histogram({
    name: 'yadavar_notification_dispatch_delay_seconds',
    help: 'Delay between a notification being due and being dispatched',
    labelNames: ['type'] as const,
    buckets: [1, 5, 15, 30, 60, 120, 300, 900, 3600],
    registers: [this.registry],
  });

  /** 1 when PostgreSQL answers a ping, 0 otherwise — collected at scrape time. */
  readonly dependencyUp: Gauge<'name'>;

  /** Unix seconds of the last successful backup / failure / restore drill (#182). */
  readonly backupLastSuccess: Gauge;
  readonly backupLastFailure: Gauge;
  readonly backupLastDrill: Gauge<'result'>;

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
  ) {
    collectDefaultMetrics({ register: this.registry, prefix: 'yadavar_' });

    this.dependencyUp = new Gauge({
      name: 'yadavar_dependency_up',
      help: '1 when the dependency answers a ping, 0 otherwise',
      labelNames: ['name'] as const,
      registers: [this.registry],
      collect: async () => {
        const [postgres, redis] = await Promise.all([this.pingPostgres(), this.pingRedis()]);
        this.dependencyUp.set({ name: 'postgres' }, postgres ? 1 : 0);
        this.dependencyUp.set({ name: 'redis' }, redis ? 1 : 0);
      },
    });

    // The backup scripts run on the host and record their outcome in Redis
    // (`backup:last_success`, `backup:last_failure`, `backup:last_drill`); the
    // scrape turns those into timestamps an alert rule can compare against now.
    this.backupLastSuccess = new Gauge({
      name: 'yadavar_backup_last_success_timestamp_seconds',
      help: 'Unix timestamp of the last successful database backup',
      registers: [this.registry],
      collect: async () => {
        const ok = await this.redisJson('backup:last_success');
        this.backupLastSuccess.set(ok ? toEpochSeconds(ok.at) : 0);
      },
    });
    this.backupLastFailure = new Gauge({
      name: 'yadavar_backup_last_failure_timestamp_seconds',
      help: 'Unix timestamp of the last failed database backup',
      registers: [this.registry],
      collect: async () => {
        const fail = await this.redisJson('backup:last_failure');
        this.backupLastFailure.set(fail ? toEpochSeconds(fail.at) : 0);
      },
    });
    this.backupLastDrill = new Gauge({
      name: 'yadavar_backup_last_drill_timestamp_seconds',
      help: 'Unix timestamp of the last restore drill, labelled ok or failed',
      labelNames: ['result'] as const,
      registers: [this.registry],
      collect: async () => {
        const drill = await this.redisJson('backup:last_drill');
        if (drill) this.backupLastDrill.set({ result: drill.ok ? 'ok' : 'failed' }, toEpochSeconds(drill.at));
      },
    });
  }

  private async pingPostgres(): Promise<boolean> {
    try {
      return await withTimeout(this.prisma.$queryRaw`SELECT 1`.then(() => true), 1500);
    } catch {
      return false;
    }
  }

  private async pingRedis(): Promise<boolean> {
    try {
      return await withTimeout(this.redis.client.ping().then((reply) => reply === 'PONG'), 1500);
    } catch {
      return false;
    }
  }

  private async redisJson(key: string): Promise<{ at?: string; ok?: boolean } | null> {
    try {
      const raw = await withTimeout(this.redis.client.get(key), 1500);
      return raw ? (JSON.parse(raw) as { at?: string; ok?: boolean }) : null;
    } catch {
      return null;
    }
  }
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return Promise.race([
    promise,
    new Promise<T>((_, reject) => setTimeout(() => reject(new Error('timeout')), ms).unref?.()),
  ]);
}

function toEpochSeconds(at: string | undefined): number {
  const ms = at ? new Date(at).getTime() : NaN;
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : 0;
}

@Injectable()
export class MetricsInterceptor implements NestInterceptor {
  constructor(private readonly metrics: MetricsService) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== 'http') return next.handle();

    const started = process.hrtime.bigint();
    const http = context.switchToHttp();
    const req = http.getRequest();
    const res = http.getResponse();

    const observe = () => {
      const route: string = req.route?.path ?? req.url ?? 'unknown';
      const labels = { method: req.method, route, status: String(res.statusCode) };
      const seconds = Number(process.hrtime.bigint() - started) / 1e9;
      this.metrics.httpRequests.inc(labels);
      this.metrics.httpDuration.observe(labels, seconds);
    };

    return next.handle().pipe(
      tap({
        next: observe,
        error: observe,
      }),
    );
  }
}

@Controller()
export class MetricsController {
  constructor(private readonly metrics: MetricsService) {}

  @Public()
  @Get('metrics')
  @Header('content-type', 'text/plain; version=0.0.4; charset=utf-8')
  async scrape(): Promise<string> {
    return this.metrics.registry.metrics();
  }
}

@Global()
@Module({
  controllers: [MetricsController],
  providers: [MetricsService, { provide: APP_INTERCEPTOR, useClass: MetricsInterceptor }],
  exports: [MetricsService],
})
export class MetricsModule {}
