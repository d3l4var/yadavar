import { createHash, timingSafeEqual } from 'node:crypto';
import { Controller, Get, Headers, HttpCode, Post } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Public } from '../common/auth/public.decorator';
import { AppError } from '../common/http/app-error';
import { SchedulerService, type SchedulerStatusReport, type SchedulerTickReport } from './scheduler.service';

/**
 * A5 — `POST /internal/scheduler/tick`.
 *
 * Excluded from the `/api/v1` prefix on purpose: nginx proxies `/api` to the
 * API, this path is only reachable on 127.0.0.1 from the container's own timer.
 *
 * Protected by a shared token in `x-scheduler-token` (SCHEDULER_TOKEN from the
 * environment), compared in constant time. No SCHEDULER_TOKEN → the endpoint
 * refuses with 503 instead of running unauthenticated jobs.
 */
@Controller('internal/scheduler')
export class SchedulerController {
  constructor(
    private readonly scheduler: SchedulerService,
    private readonly config: ConfigService,
  ) {}

  @Public()
  @Post('tick')
  @HttpCode(200)
  async tick(@Headers('x-scheduler-token') token?: string): Promise<SchedulerTickReport> {
    this.assertToken(token);
    return this.scheduler.tick();
  }

  /** Last run per job and whether a lock is still held (a run that died mid-sweep). */
  @Public()
  @Get('status')
  async status(@Headers('x-scheduler-token') token?: string): Promise<SchedulerStatusReport> {
    this.assertToken(token);
    return this.scheduler.status();
  }

  private assertToken(token?: string): void {
    const expected = this.config.get<string>('SCHEDULER_TOKEN');
    if (!expected) {
      throw new AppError('SCHEDULER_DISABLED', 'Scheduler token is not configured', 503);
    }
    if (!token || !tokensMatch(token, expected)) {
      throw new AppError('FORBIDDEN', 'Invalid scheduler token', 403);
    }
  }
}

/** Hash both sides first so the comparison is fixed-length and constant-time. */
export function tokensMatch(given: string, expected: string): boolean {
  const a = createHash('sha256').update(given).digest();
  const b = createHash('sha256').update(expected).digest();
  return timingSafeEqual(a, b);
}
