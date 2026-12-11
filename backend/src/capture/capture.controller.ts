import { Body, Controller, Post } from '@nestjs/common';
import type { z } from 'zod';
import { BrainDumpSchema, CaptureSchema, CaptureService } from './capture.service';
import { Throttle } from '@nestjs/throttler';
import { ZodValidationPipe } from '../common/http/zod.pipe';
import { AuthUser, CurrentUser } from '../common/auth/current-user.decorator';

// Quick Capture must survive a Brain Dump burst: 300/min — 20,000/h (API Spec §17.1)
@Throttle({ minute: { limit: 300, ttl: 60_000 }, hour: { limit: 20_000, ttl: 3_600_000 } })
@Controller('capture')
export class CaptureController {
  constructor(private readonly capture: CaptureService) {}

  @Post()
  create(@CurrentUser() user: AuthUser, @Body(new ZodValidationPipe(CaptureSchema)) body: z.infer<typeof CaptureSchema>) {
    return this.capture.capture(user.userId, body);
  }

  @Post('brain-dump')
  brainDump(@CurrentUser() user: AuthUser, @Body(new ZodValidationPipe(BrainDumpSchema)) body: z.infer<typeof BrainDumpSchema>) {
    return this.capture.brainDump(user.userId, body);
  }
}
