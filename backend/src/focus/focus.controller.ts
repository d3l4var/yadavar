import { Body, Controller, Get, Param, Post } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { z } from 'zod';
import { AuthUser, CurrentUser } from '../common/auth/current-user.decorator';
import { ZodValidationPipe } from '../common/http/zod.pipe';
import { FocusService } from './focus.service';

export const FocusJoinSchema = z.object({
  state: z.enum(['focusing', 'break']).optional(),
  minutes: z.union([z.literal(25), z.literal(50)]).optional(),
});

/**
 * v0.40 (A) — focus rooms (body doubling, presence only; ADR-BD-001).
 * Session-authenticated: the presence is the user's own, never a service token's.
 */
@Controller('focus/rooms')
@Throttle({ minute: { limit: 60, ttl: 60_000 } })
export class FocusController {
  constructor(private readonly focus: FocusService) {}

  @Post(':code/join')
  join(
    @CurrentUser() user: AuthUser,
    @Param('code') code: string,
    @Body(new ZodValidationPipe(FocusJoinSchema)) body: z.infer<typeof FocusJoinSchema>,
  ) {
    return this.focus.join(user.userId, code, body);
  }

  @Post(':code/heartbeat')
  heartbeat(
    @CurrentUser() user: AuthUser,
    @Param('code') code: string,
    @Body(new ZodValidationPipe(FocusJoinSchema)) body: z.infer<typeof FocusJoinSchema>,
  ) {
    return this.focus.heartbeat(user.userId, code, body);
  }

  @Post(':code/leave')
  leave(@CurrentUser() user: AuthUser, @Param('code') code: string) {
    return this.focus.leave(user.userId, code);
  }

  @Get(':code')
  room(@CurrentUser() user: AuthUser, @Param('code') code: string) {
    return this.focus.room(user.userId, code);
  }
}
