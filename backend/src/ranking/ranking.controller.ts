import { Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { ZodValidationPipe } from '../common/http/zod.pipe';
import { AuthUser, CurrentUser } from '../common/auth/current-user.decorator';
import { RankingService } from './ranking.service';

const LEVELS = ['LOW', 'MEDIUM', 'HIGH'] as const;

const CheckinSchema = z.object({
  local_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  energy: z.enum(LEVELS).nullable().optional(),
  focus: z.enum(['SCATTERED', 'OK', 'DEEP']).nullable().optional(),
  minutes_available: z.number().int().min(0).max(24 * 60).nullable().optional(),
});

const WeightsSchema = z.object({
  p: z.number().min(0).max(1),
  d: z.number().min(0).max(1),
  i: z.number().min(0).max(1),
  e: z.number().min(0).max(1),
  h: z.number().min(0).max(1),
  c: z.number().min(0).max(1),
});

const FeedbackSchema = z.object({
  snapshot_id: z.string().uuid(),
  task_id: z.string().uuid(),
  action: z.enum(['ACCEPT', 'REJECT', 'PICK_OTHER', 'SNOOZE']),
  reason: z.enum(['MISFIT', 'NO_TIME', 'LOW_ENERGY', 'BLOCKED', 'PRIORITY_CHANGED', 'CONSCIOUS_CHOICE']).nullable().optional(),
  picked_task_id: z.string().uuid().nullable().optional(),
  idempotency_key: z.string().uuid(),
});

const ExecutionEventSchema = z.object({
  kind: z.enum(['STARTED', 'RESUMED', 'PAUSED', 'ABANDONED', 'COMPLETED', 'BLOCKED']),
  minutes: z.number().int().min(0).max(24 * 60).nullable().optional(),
  note: z.string().max(300).nullable().optional(),
});

@Controller()
export class RankingController {
  constructor(private readonly ranking: RankingService) {}

  // ---------------------------------------------------------- check-ins

  @Get('checkins/today')
  today(@CurrentUser() user: AuthUser) {
    return this.ranking.todayCheckin(user.userId);
  }

  @Get('checkins')
  list(@CurrentUser() user: AuthUser, @Query('from') from?: string, @Query('to') to?: string) {
    return this.ranking.listCheckins(user.userId, from, to);
  }

  @Post('checkins')
  upsert(@CurrentUser() user: AuthUser, @Body(new ZodValidationPipe(CheckinSchema)) body: z.infer<typeof CheckinSchema>) {
    return this.ranking.upsertCheckin(user.userId, body);
  }

  @Post('checkins/today/skip')
  skip(@CurrentUser() user: AuthUser) {
    return this.ranking.skipCheckin(user.userId);
  }

  // ---------------------------------------------------------- weights

  @Get('ranking/weights')
  weights() {
    return this.ranking.listWeights();
  }

  @Patch('ranking/weights')
  updateWeights(@CurrentUser() user: AuthUser, @Body(new ZodValidationPipe(WeightsSchema)) body: z.infer<typeof WeightsSchema>) {
    return this.ranking.createWeightsVersion(user.email, body);
  }

  @Get('ranking/snapshots/:id')
  snapshot(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.ranking.getSnapshot(user.userId, id);
  }

  // ---------------------------------------------------------- feedback

  @Post('ranking/feedback')
  feedback(@CurrentUser() user: AuthUser, @Body(new ZodValidationPipe(FeedbackSchema)) body: z.infer<typeof FeedbackSchema>) {
    return this.ranking.submitFeedback(user.userId, body);
  }

  /** AI-011 — what the feedback loop knows about this user right now. */
  @Get('ranking/feedback/summary')
  feedbackSummary(@CurrentUser() user: AuthUser) {
    return this.ranking.feedbackSummary(user.userId);
  }

  // ---------------------------------------------------------- execution

  @Post('tasks/:id/execution-events')
  addEvent(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(ExecutionEventSchema)) body: z.infer<typeof ExecutionEventSchema>,
  ) {
    return this.ranking.addExecutionEvent(user.userId, id, body);
  }

  @Get('tasks/:id/execution-events')
  listEvents(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.ranking.listExecutionEvents(user.userId, id);
  }
}
