import { Controller, Get } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { AuthUser, CurrentUser } from '../common/auth/current-user.decorator';
import { Scopes } from '../common/auth/scopes.decorator';
import { scaled } from '../common/http/throttle';
import { LearningService } from './learning.service';

@Throttle({ minute: { limit: scaled(60), ttl: 60_000 }, hour: { limit: scaled(1_000), ttl: 3_600_000 } })
@Controller('learning')
export class LearningController {
  constructor(private readonly learning: LearningService) {}

  /** A-009 — the short lessons that fit what today is showing. */
  @Scopes('planning.read')
  @Get('lessons')
  lessons(@CurrentUser() user: AuthUser) {
    return this.learning.lessons(user.userId);
  }
}
