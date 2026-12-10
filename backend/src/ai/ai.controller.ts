import { Body, Controller, Delete, Get, Param, Patch, Post } from '@nestjs/common';
import { z } from 'zod';
import { AiService } from './ai.service';
import { ZodValidationPipe } from '../common/http/zod.pipe';
import { AuthUser, CurrentUser } from '../common/auth/current-user.decorator';
import { Throttle } from '@nestjs/throttler';
import { scaled } from '../common/http/throttle';

const SettingsSchema = z.object({ enabled: z.boolean() });

const AnalyzeSchema = z.object({
  analysis_type: z.enum(['SUMMARY', 'SUGGESTED_LABELS', 'SUGGESTED_ACTIONS']).optional(),
});

// AI is compute-heavy and privacy-sensitive: a tighter ceiling than the default.
@Throttle({ minute: { limit: scaled(20), ttl: 60_000 }, hour: { limit: scaled(500), ttl: 3_600_000 } })
@Controller()
export class AiController {
  constructor(private readonly ai: AiService) {}

  @Get('ai/settings')
  settings(@CurrentUser() user: AuthUser) {
    return this.ai.settings(user.userId);
  }

  @Patch('ai/settings')
  updateSettings(@CurrentUser() user: AuthUser, @Body(new ZodValidationPipe(SettingsSchema)) body: { enabled: boolean }) {
    return this.ai.setSettings(user.userId, body.enabled);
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
}
