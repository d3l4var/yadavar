import {
  Body,
  Controller,
  Post,
  Req,
  UseGuards,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { ServiceTokenGuard, Scopes } from '../integrations/service-token.guard';
import { IngestionService } from './ingestion.service';

/**
 * Inbound ingestion endpoints — Discovery Service §6.
 *
 * Both endpoints are Service Token guarded (not JWT). The token's user_id
 * becomes the owner of the SuggestedEvent — external sources only write
 * for the user who authorised them.
 */
@Controller('events/suggested')
export class DiscoveryInboundController {
  constructor(private ingestion: IngestionService) {}

  /**
   * POST /api/v1/events/suggested/ingest
   *
   * Rate: 60/min per IP (Discovery §10.3).
   * Scope: events.suggested.ingest
   */
  @Post('ingest')
  @UseGuards(ServiceTokenGuard)
  @Scopes('events.suggested.ingest')
  @Throttle(60, 60)
  @HttpCode(HttpStatus.CREATED)
  async ingest(@Req() req: any, @Body() body: unknown) {
    const result = await this.ingestion.ingest(
      req.serviceToken.source_id,
      body,
      req.serviceToken.user_id,
    );
    const status =
      result.status === 'stored' ? HttpStatus.CREATED : HttpStatus.OK;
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
   */
  @Post('ingest-batch')
  @UseGuards(ServiceTokenGuard)
  @Scopes('events.suggested.ingest')
  @Throttle(30, 60)
  async ingestBatch(@Req() req: any, @Body() body: unknown) {
    const result = await this.ingestion.ingestBatch(
      req.serviceToken.source_id,
      body,
      req.serviceToken.user_id,
    );
    return { success: true, data: result };
  }
}
