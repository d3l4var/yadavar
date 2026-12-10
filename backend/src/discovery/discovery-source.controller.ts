import {
  Controller,
  Get,
  Post,
  Delete,
  Body,
  Param,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../common/auth/jwt-auth.guard';
import { AuthUser, CurrentUser } from '../common/auth/current-user.decorator';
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
  async list(@CurrentUser() user: AuthUser) {
    return this.sources.list(user.userId);
  }

  @Post()
  async create(
    @CurrentUser() user: AuthUser,
    @Body() body: {
      source_id: string;
      name: string;
      source_type: 'ACTIVE_CONNECTOR' | 'PASSIVE_INGESTION';
      connector_type: string;
      connector_config?: Record<string, unknown>;
      rate_limit_per_hour?: number;
    },
  ) {
    return this.sources.create(user.userId, body);
  }

  @Delete(':id')
  async revoke(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    await this.sources.revoke(user.userId, id);
    return { success: true, data: null };
  }

  @Post(':id/test')
  async test(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    const result = await this.sources.testConnection(user.userId, id);
    return { success: true, data: result };
  }
}
