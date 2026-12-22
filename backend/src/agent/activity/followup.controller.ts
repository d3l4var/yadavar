import { Body, Controller, Get, Param, Post } from '@nestjs/common';
import { z } from 'zod';
import { AppError } from '../../common/http/app-error';
import { AuthUser, CurrentUser } from '../../common/auth/current-user.decorator';
import { Scopes } from '../../common/auth/scopes.decorator';
import { FollowupService } from './followup.service';

const AnswerSchema = z.object({
  value: z.union([z.string(), z.number()]),
});

/**
 * Detail follow-ups (activity gaps): the questions the assistant asks in the
 * bell after a sentence or a background sweep found a main detail missing.
 */
@Controller('agent')
export class FollowupController {
  constructor(private readonly followups: FollowupService) {}

  @Scopes('tasks.read')
  @Get('followups')
  list(@CurrentUser() user: AuthUser) {
    return this.followups.list(user.userId);
  }

  @Scopes('tasks.write')
  @Post('followups/:id/answer')
  answer(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() body: unknown) {
    const parsed = AnswerSchema.safeParse(body ?? {});
    if (!parsed.success) throw AppError.validation('value is required');
    return this.followups.answer(user.userId, id, parsed.data.value);
  }

  @Scopes('tasks.write')
  @Post('followups/:id/dismiss')
  dismiss(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.followups.dismiss(user.userId, id);
  }
}
