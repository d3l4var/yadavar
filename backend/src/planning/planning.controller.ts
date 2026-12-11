import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import type { z } from 'zod';
import { ApproveChangeSetSchema, DailyReviewDecisionsSchema, GenerateChangeSetSchema, PlanningService } from './planning.service';
import { Throttle } from '@nestjs/throttler';
import { ZodValidationPipe } from '../common/http/zod.pipe';
import { AuthUser, CurrentUser } from '../common/auth/current-user.decorator';
import { scaled } from '../common/http/throttle';

// Planning Engine is compute-heavy: 30/min — 1,000/h (API Spec §17.1)
@Throttle({ minute: { limit: scaled(30), ttl: 60_000 }, hour: { limit: scaled(1_000), ttl: 3_600_000 } })
@Controller('planning')
export class PlanningController {
  constructor(private readonly planning: PlanningService) {}

  @Post('generate-change-set')
  generate(@CurrentUser() user: AuthUser, @Body(new ZodValidationPipe(GenerateChangeSetSchema)) body: z.infer<typeof GenerateChangeSetSchema>) {
    return this.planning.generateChangeSet(user.userId, body);
  }

  @Get('change-sets')
  list(@CurrentUser() user: AuthUser, @Query('status') status?: string) {
    return this.planning.listChangeSets(user.userId, status);
  }

  @Get('change-sets/:id')
  get(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.planning.getChangeSet(user.userId, id);
  }

  @Post('change-sets/:id/approve')
  approve(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body(new ZodValidationPipe(ApproveChangeSetSchema)) body: z.infer<typeof ApproveChangeSetSchema>) {
    return this.planning.approve(user.userId, id, body.approved_changes);
  }

  @Post('change-sets/:id/reject')
  reject(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.planning.reject(user.userId, id);
  }

  @Post('change-sets/:id/apply-auto')
  applyAuto(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.planning.applyAuto(user.userId, id);
  }

  @Post('change-sets/:id/undo')
  undo(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.planning.undo(user.userId, id);
  }

  @Get('disruptions')
  disruptions(@CurrentUser() user: AuthUser) {
    return this.planning.detectDisruptions(user.userId);
  }

  @Get('estimates')
  estimates(@CurrentUser() user: AuthUser) {
    return this.planning.estimates(user.userId);
  }

  @Get('patterns')
  patterns(@CurrentUser() user: AuthUser) {
    return this.planning.patterns(user.userId);
  }

  @Post('recovery')
  recovery(@CurrentUser() user: AuthUser) {
    return this.planning.proposeRecovery(user.userId);
  }

  @Get('daily-review')
  dailyReview(@CurrentUser() user: AuthUser, @Query('date') date?: string) {
    return this.planning.dailyReview(user.userId, date);
  }

  @Post('daily-review/decisions')
  dailyReviewDecisions(@CurrentUser() user: AuthUser, @Body(new ZodValidationPipe(DailyReviewDecisionsSchema)) body: z.infer<typeof DailyReviewDecisionsSchema>) {
    return this.planning.applyDailyReviewDecisions(user.userId, body);
  }

  @Get('context')
  context(@CurrentUser() user: AuthUser, @Query() q: Record<string, string | undefined>) {
    return this.planning.context(user.userId, q);
  }

  @Get('suggest-style')
  suggestStyle(@CurrentUser() user: AuthUser) {
    return this.planning.suggestStyle(user.userId);
  }
}
