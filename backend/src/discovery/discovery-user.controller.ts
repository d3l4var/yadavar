import {
  Controller,
  Get,
  Post,
  Delete,
  Body,
  Param,
  Query,
  Req,
  UseGuards,
  NotFoundException,
  ForbiddenException,
  BadRequestException,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { JwtAuthGuard } from '../common/auth/jwt-auth.guard';
import { DiscoveryService } from './discovery.service';

/**
 * User-facing Discovery API — Discovery Service §7.
 *
 * All endpoints are JWT-guarded (the user owns their suggestions).
 * Rate: 30/min (Discovery §10.3 — same ceiling as planning).
 */
@Controller('events/suggested')
@UseGuards(JwtAuthGuard)
@Throttle({ minute: { limit: 30, ttl: 60_000 } })
export class DiscoveryUserController {
  constructor(private discovery: DiscoveryService) {}

  /**
   * GET /api/v1/events/suggested
   * List pending suggestions, sorted by match_score desc.
   */
  @Get()
  async list(
    @Req() req: any,
    @Query('event_type') eventType?: string,
    @Query('max_distance_km') maxDistanceKm?: string,
    @Query('max_price') maxPrice?: string,
    @Query('has_discount') hasDiscount?: string,
    @Query('date_from') dateFrom?: string,
    @Query('date_to') dateTo?: string,
    @Query('sort') sort?: string,
    @Query('limit') limit?: string,
    @Query('cursor') cursor?: string,
  ) {
    return this.discovery.listForUser(req.user.id, {
      eventType,
      maxDistanceKm: maxDistanceKm ? parseFloat(maxDistanceKm) : undefined,
      maxPrice: maxPrice ? parseInt(maxPrice, 10) : undefined,
      hasDiscount: hasDiscount === 'true',
      dateFrom: dateFrom ? new Date(dateFrom) : undefined,
      dateTo: dateTo ? new Date(dateTo) : undefined,
      sort: (sort as any) ?? 'match_score',
      limit: limit ? parseInt(limit, 10) : 10,
      cursor,
    });
  }

  /**
   * GET /api/v1/events/suggested/:id
   */
  @Get(':id')
  async get(@Req() req: any, @Param('id') id: string) {
    const event = await this.discovery.getForUser(id, req.user.id);
    if (!event) throw new NotFoundException();
    return { success: true, data: event };
  }

  /**
   * POST /api/v1/events/suggested/:id/accept
   * Convert SuggestedEvent → Event + Calendar Entry (+ optional Tasks/Notes).
   */
  @Post(':id/accept')
  async accept(
    @Req() req: any,
    @Param('id') id: string,
    @Body() body: {
      create_preparation_tasks?: boolean;
      create_followup_note?: boolean;
      commitment_status?: 'TENTATIVE' | 'CONFIRMED';
    },
  ) {
    try {
      const result = await this.discovery.accept(id, req.user.id, body);
      return { success: true, data: result };
    } catch (err: any) {
      if (err.status === 404) throw new NotFoundException();
      throw err;
    }
  }

  /**
   * POST /api/v1/events/suggested/:id/reject
   */
  @Post(':id/reject')
  async reject(
    @Req() req: any,
    @Param('id') id: string,
    @Body() body: { reason?: string; feedback?: string } = {},
  ) {
    await this.discovery.reject(id, req.user.id, body);
    return { success: true, data: null };
  }

  /**
   * POST /api/v1/events/suggested/:id/save-for-later
   */
  @Post(':id/save-for-later')
  @UseGuards(JwtAuthGuard)
  async saveForLater(@Req() req: any, @Param('id') id: string) {
    await this.discovery.saveForLater(id, req.user.id);
    return { success: true, data: null };
  }
}
