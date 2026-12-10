import {
  Controller,
  Get,
  Post,
  Delete,
  Body,
  Param,
  Req,
  UseGuards,
  NotFoundException,
} from '@nestjs/common';
import { JwtAuthGuard } from '../common/auth/jwt-auth.guard';
import { DiscoverySourceService } from './discovery-source.service';

/**
 * Source management — Discovery Service §6.3.
 *
 * Users can list, add, test, and revoke their discovery sources.
 * Revoking a source deletes all its PENDING and SAVED_FOR_LATER
 * suggestions — accepted ones survive (they became Events).
 */
@Controller('events/suggested/sources')
@UseGuards(JwtAuthGuard)
export class DiscoverySourceController {
  constructor(private sources: DiscoverySourceService) {}

  @Get()
  async list(@Req() req: any) {
    return this.sources.list(req.user.id);
  }

  @Post()
  async create(
    @Req() req: any,
    @Body() body: {
      source_id: string;
      name: string;
      source_type: 'ACTIVE_CONNECTOR' | 'PASSIVE_INGESTION';
      connector_type: string;
      connector_config?: Record<string, unknown>;
      rate_limit_per_hour?: number;
    },
  ) {
    return this.sources.create(req.user.id, body);
  }

  @Delete(':id')
  async revoke(@Req() req: any, @Param('id') id: string) {
    await this.sources.revoke(req.user.id, id);
    return { success: true, data: null };
  }

  @Post(':id/test')
  async test(@Req() req: any, @Param('id') id: string) {
    const result = await this.sources.testConnection(req.user.id, id);
    return { success: true, data: result };
  }
}
