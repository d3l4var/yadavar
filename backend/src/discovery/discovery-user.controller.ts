import type { Request } from 'express';
import {
  Controller,
  Get,
  Post,
  Body,
  Param,
  Query,
  Req,
  UseGuards,
  NotFoundException,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { scaled } from '../common/http/throttle';
import { JwtAuthGuard } from '../common/auth/jwt-auth.guard';
import { AuthUser, CurrentUser } from '../common/auth/current-user.decorator';
import { DiscoveryService } from './discovery.service';

/**
 * User-facing Discovery API — Discovery Service §7.
 *
 * All endpoints are JWT-guarded (the user owns their suggestions).
 * Rate: 30/min (Discovery §10.3 — same ceiling as planning).
 *
 * `scaled()` matters here: the Playwright job drives every journey from one IP and
 * this card loads on several routes, so a fixed 30/min made the route-render gate
 * fail with a 429 that said nothing about the product. Production never sets
 * `THROTTLE_SCALE`, so the documented ceiling is unchanged there.
 */
@Controller('events/suggested')
@UseGuards(JwtAuthGuard)
@Throttle({ minute: { limit: scaled(30), ttl: 60_000 } })
export class DiscoveryUserController {
  constructor(private discovery: DiscoveryService) {}

  /**
   * GET /api/v1/events/suggested
   * List pending suggestions, sorted by match_score desc.
   */
  @Get()
  async list(
    @CurrentUser() user: AuthUser,
    @Req() req: Request,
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
    return this.discovery.listForUser(
      user.userId,
      {
        eventType,
        maxDistanceKm: maxDistanceKm ? parseFloat(maxDistanceKm) : undefined,
        maxPrice: maxPrice ? parseInt(maxPrice, 10) : undefined,
        hasDiscount: hasDiscount === 'true',
        dateFrom: dateFrom ? new Date(dateFrom) : undefined,
        dateTo: dateTo ? new Date(dateTo) : undefined,
        sort: (sort as 'match_score' | 'start_at' | 'distance' | 'price' | undefined) ?? 'match_score',
        limit: limit ? parseInt(limit, 10) : 10,
        cursor,
      },
      req.ip ?? null,
    );
  }

  /**
   * GET /api/v1/events/suggested/:id
   */
  @Get(':id')
  async get(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    const event = await this.discovery.getForUser(id, user.userId);
    if (!event) throw new NotFoundException();
    return { success: true, data: event };
  }

  /**
   * POST /api/v1/events/suggested/:id/accept
   * Convert SuggestedEvent → Event + Calendar Entry (+ optional Tasks/Notes).
   */
  @Post(':id/accept')
  async accept(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() body: {
      create_preparation_tasks?: boolean;
      create_followup_note?: boolean;
      commitment_status?: 'TENTATIVE' | 'CONFIRMED';
    },
  ) {
    try {
      const result = await this.discovery.accept(id, user.userId, body);
      return { success: true, data: result };
    } catch (err) {
      if (err.status === 404) throw new NotFoundException();
      throw err;
    }
  }

  /**
   * POST /api/v1/events/suggested/:id/reject
   */
  @Post(':id/reject')
  async reject(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() body: { reason?: string; feedback?: string } = {},
  ) {
    await this.discovery.reject(id, user.userId, body);
    return { success: true, data: null };
  }

  /**
   * POST /api/v1/events/suggested/:id/save-for-later
   */
  @Post(':id/save-for-later')
  async saveForLater(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    await this.discovery.saveForLater(id, user.userId);
    return { success: true, data: null };
  }
}
