import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import type { z } from 'zod';
import { ApproveChangeSetSchema, ComparePlansSchema, DailyReviewDecisionsSchema, GenerateChangeSetSchema, PlanningService } from './planning.service';
import { Throttle } from '@nestjs/throttler';
import { ZodValidationPipe } from '../common/http/zod.pipe';
import { AuthUser, CurrentUser } from '../common/auth/current-user.decorator';
import { Scopes } from '../common/auth/scopes.decorator';
import { scaled } from '../common/http/throttle';

// Planning Engine is compute-heavy: 30/min — 1,000/h (API Spec §17.1)
@Throttle({ minute: { limit: scaled(30), ttl: 60_000 }, hour: { limit: scaled(1_000), ttl: 3_600_000 } })
@Controller('planning')
export class PlanningController {
  constructor(private readonly planning: PlanningService) {}

  // P0 — every route declares its scope. PlanningController had zero @Scopes
  // before this change, so every one of its 14 routes was open to any valid
  // OAuth token — including approve, apply-auto, undo and daily-review/decisions,
  // which mutate the user's schedule. A third-party app with any scope could
  // approve a change set the AI proposed, or apply it automatically.
  //
  // Read routes (change-sets list/get, disruptions, estimates, patterns,
  // daily-review, context, suggest-style) get planning.read. Mutating routes
  // (generate, approve, reject, apply-auto, undo, recovery, daily-review
  // decisions) get planning.write. planning.write is a new scope added to
  // OAUTH_SCOPES.

  @Scopes('planning.write')
  @Post('generate-change-set')
  generate(@CurrentUser() user: AuthUser, @Body(new ZodValidationPipe(GenerateChangeSetSchema)) body: z.infer<typeof GenerateChangeSetSchema>) {
    return this.planning.generateChangeSet(user.userId, body);
  }

  /** A-010 — «welcome back» after quiet days, with the smallest open tasks. */
  @Scopes('planning.read')
  @Get('reentry')
  reentry(@CurrentUser() user: AuthUser) {
    return this.planning.reentry(user.userId);
  }

  /** C-008 — the same day shaped by several methods, side by side. */
  @Scopes('planning.read')
  @Post('compare')
  compare(@CurrentUser() user: AuthUser, @Body(new ZodValidationPipe(ComparePlansSchema)) body: z.infer<typeof ComparePlansSchema>) {
    return this.planning.comparePlans(user.userId, body);
  }

  @Scopes('planning.read')
  @Get('change-sets')
  list(@CurrentUser() user: AuthUser, @Query('status') status?: string) {
    return this.planning.listChangeSets(user.userId, status);
  }

  @Scopes('planning.read')
  @Get('change-sets/:id')
  get(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.planning.getChangeSet(user.userId, id);
  }

  @Scopes('planning.write')
  @Post('change-sets/:id/approve')
  approve(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body(new ZodValidationPipe(ApproveChangeSetSchema)) body: z.infer<typeof ApproveChangeSetSchema>) {
    return this.planning.approve(user.userId, id, body.approved_changes);
  }

  @Scopes('planning.write')
  @Post('change-sets/:id/reject')
  reject(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.planning.reject(user.userId, id);
  }

  @Scopes('planning.write')
  @Post('change-sets/:id/apply-auto')
  applyAuto(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.planning.applyAuto(user.userId, id);
  }

  @Scopes('planning.write')
  @Post('change-sets/:id/undo')
  undo(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.planning.undo(user.userId, id);
  }

  @Scopes('planning.read')
  @Get('disruptions')
  disruptions(@CurrentUser() user: AuthUser) {
    return this.planning.detectDisruptions(user.userId);
  }

  @Scopes('planning.read')
  @Get('estimates')
  estimates(@CurrentUser() user: AuthUser) {
    return this.planning.estimates(user.userId);
  }

  @Scopes('planning.read')
  @Get('patterns')
  patterns(@CurrentUser() user: AuthUser) {
    return this.planning.patterns(user.userId);
  }

  @Scopes('planning.write')
  @Post('recovery')
  recovery(@CurrentUser() user: AuthUser) {
    return this.planning.proposeRecovery(user.userId);
  }

  @Scopes('planning.read')
  @Get('daily-review')
  dailyReview(@CurrentUser() user: AuthUser, @Query('date') date?: string) {
    return this.planning.dailyReview(user.userId, date);
  }

  @Scopes('planning.read')
  @Get('weekly-summary')
  weeklySummary(@CurrentUser() user: AuthUser, @Query('end') end?: string) {
    return this.planning.weeklySummary(user.userId, end);
  }

  @Scopes('planning.write')
  @Post('daily-review/decisions')
  dailyReviewDecisions(@CurrentUser() user: AuthUser, @Body(new ZodValidationPipe(DailyReviewDecisionsSchema)) body: z.infer<typeof DailyReviewDecisionsSchema>) {
    return this.planning.applyDailyReviewDecisions(user.userId, body);
  }

  @Scopes('planning.read')
  @Get('context')
  context(@CurrentUser() user: AuthUser, @Query() q: Record<string, string | undefined>) {
    return this.planning.context(user.userId, q);
  }

  @Scopes('planning.read')
  @Get('suggest-style')
  suggestStyle(@CurrentUser() user: AuthUser) {
    return this.planning.suggestStyle(user.userId);
  }
}
