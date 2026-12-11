import {
  Body,
  Controller,
  Post,
  Req,
  Res,
  UseGuards,
  HttpStatus,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { Response } from 'express';
import { ServiceTokenGuard, Scopes, type ServiceTokenRequest } from '../integrations/service-token.guard';
import { IngestionService } from './ingestion.service';
import { Public } from '../common/auth/public.decorator';

/**
 * Inbound ingestion endpoints — Discovery Service §6.
 *
 * Both endpoints are Service Token guarded (not JWT). The token's user_id
 * becomes the owner of the SuggestedEvent — external sources only write
 * for the user who authorised them.
 *
 * BUG 10 FIX: the original code had @HttpCode(201) hardcoded, which meant
 * dedup (already_exists) also returned 201 instead of 200. The spec says
 * 201 for new, 200 for dedup (Discovery §6.1). Now uses @Res() to set the
 * status code dynamically based on the ingestion result.
 */
@Controller('events/suggested')
@Public() // service-token auth, not JWT — the global JwtAuthGuard must not run first
export class DiscoveryInboundController {
  constructor(private ingestion: IngestionService) {}

  /**
   * POST /api/v1/events/suggested/ingest
   *
   * Rate: 60/min per IP (Discovery §10.3).
   * Scope: events.suggested.ingest
   * Returns: 201 for new, 200 for dedup (Discovery §6.1)
   */
  @Post('ingest')
  @UseGuards(ServiceTokenGuard)
  @Scopes('events.suggested.ingest')
  @Throttle({ minute: { limit: 60, ttl: 60_000 } })
  async ingest(
    @Req() req: ServiceTokenRequest,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.ingestion.ingest(
      req.serviceToken.source_id,
      body,
      req.serviceToken.user_id,
    );

    // BUG 10: set status code dynamically — 201 for new, 200 for dedup
    if (result.status === 'stored') {
      res.status(HttpStatus.CREATED);
    } else {
      res.status(HttpStatus.OK);
    }

    return {
      success: true,
      data: {
        suggested_event_id: result.suggested_event_id,
        status: result.status,
        deduplicated: result.status === 'already_exists',
      },
    };
  }

  /**
   * POST /api/v1/events/suggested/ingest-batch
   *
   * Rate: 30/min per IP (Discovery §6.2).
   * Max 50 events per batch.
   * Always returns 200 with a summary (207 Multi-Status semantics).
   */
  @Post('ingest-batch')
  @UseGuards(ServiceTokenGuard)
  @Scopes('events.suggested.ingest')
  @Throttle({ minute: { limit: 30, ttl: 60_000 } })
  async ingestBatch(@Req() req: ServiceTokenRequest, @Body() body: unknown) {
    const result = await this.ingestion.ingestBatch(
      req.serviceToken.source_id,
      body,
      req.serviceToken.user_id,
    );
    return { success: true, data: result };
  }
}
