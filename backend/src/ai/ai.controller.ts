import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { AiService } from './ai.service';
import { AiAuditService, type AuditAction } from './audit.service';
import { ZodValidationPipe } from '../common/http/zod.pipe';
import { AuthUser, CurrentUser } from '../common/auth/current-user.decorator';
import { Throttle } from '@nestjs/throttler';
import { scaled } from '../common/http/throttle';

const SettingsSchema = z
  .object({ enabled: z.boolean().optional(), proactive: z.boolean().optional() })
  .refine((value) => value.enabled !== undefined || value.proactive !== undefined, {
    message: 'at least one of enabled or proactive is required',
  });

// P3.3 — one module per request: a partial map invites "which keys did I send?"
const ModuleSchema = z.object({
  module: z.enum(['NOTES_ANALYSIS', 'TASK_PLANNING', 'DAILY_REVIEW', 'DISCOVERY_MATCH', 'EVENT_PREP']),
  enabled: z.boolean(),
});

const AnalyzeSchema = z.object({
  analysis_type: z.enum(['SUMMARY', 'SUGGESTED_LABELS', 'SUGGESTED_ACTIONS']).optional(),
});

// AI is compute-heavy and privacy-sensitive: a tighter ceiling than the default.
@Throttle({ minute: { limit: scaled(20), ttl: 60_000 }, hour: { limit: scaled(500), ttl: 3_600_000 } })
@Controller()
export class AiController {
  constructor(
    private readonly ai: AiService,
    private readonly audit: AiAuditService,
  ) {}

  @Get('ai/settings')
  settings(@CurrentUser() user: AuthUser) {
    return this.ai.settings(user.userId);
  }

  @Patch('ai/settings')
  async updateSettings(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(SettingsSchema)) body: { enabled?: boolean; proactive?: boolean },
  ) {
    if (body.enabled !== undefined) await this.ai.setSettings(user.userId, body.enabled);
    if (body.proactive !== undefined) await this.ai.setProactive(user.userId, body.proactive);
    return this.ai.settings(user.userId);
  }

  /** P3.3 — per-module switches. */
  @Patch('ai/settings/modules')
  setModule(@CurrentUser() user: AuthUser, @Body(new ZodValidationPipe(ModuleSchema)) body: { module: 'NOTES_ANALYSIS' | 'TASK_PLANNING' | 'DAILY_REVIEW' | 'DISCOVERY_MATCH' | 'EVENT_PREP'; enabled: boolean }) {
    return this.ai.setModule(user.userId, body.module, body.enabled);
  }

  /**
   * P3.3 — the privacy dashboard: what the AI may see, what it did in the last
   * 30 days, and the last refusals with their reason.
   */
  @Get('users/me/privacy-dashboard')
  privacyDashboard(@CurrentUser() user: AuthUser) {
    return this.ai.privacyDashboard(user.userId);
  }

  @Post('notes/:id/analyze')
  analyze(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(AnalyzeSchema)) body: { analysis_type?: 'SUMMARY' | 'SUGGESTED_LABELS' | 'SUGGESTED_ACTIONS' },
  ) {
    return this.ai.analyze(user.userId, id, body.analysis_type ?? 'SUMMARY');
  }

  @Get('notes/:id/analysis')
  list(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.ai.listAnalysis(user.userId, id);
  }

  @Delete('notes/:id/analysis')
  purge(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.ai.purge(user.userId, id);
  }

  /**
   * P3.1 — the user's own trail: what the AI read, wrote and was refused.
   * Scoped to the caller; there is no way to ask for someone else's log.
   */
  @Get('users/me/ai-audit-log')
  auditLog(@CurrentUser() user: AuthUser, @Query() query: Record<string, string | undefined>) {
    return this.audit.list(user.userId, {
      from: query.from,
      to: query.to,
      action: query.action as AuditAction | undefined,
      limit: query.limit ? Number(query.limit) : undefined,
    });
  }
}