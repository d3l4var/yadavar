import { Controller, Get, Post, Delete, Query, Res, Req, UseGuards } from '@nestjs/common';
import { Response } from 'express';
import { CalendarExportService } from './calendar-export.service';
import { AuthUser, CurrentUser } from '../common/auth/current-user.decorator';
import { Public } from '../common/auth/public.decorator';

/**
 * Calendar Export Controller — External Integration Architecture §4.2.
 *
 * Two endpoints:
 *   GET /calendar/export.ics — JWT-authenticated, full control with from/to params
 *   GET /calendar/feed.ics   — Feed token (read-only, long-lived, shareable)
 *
 * Plus token management:
 *   POST   /calendar/feed-token    — generate or rotate the feed token
 *   DELETE /calendar/feed-token    — revoke the feed token
 */
@Controller('calendar')
export class CalendarExportController {
  constructor(private exportService: CalendarExportService) {}

  /**
   * GET /api/v1/calendar/export.ics
   *
   * JWT-authenticated. Returns the user's calendar as iCalendar.
   * Query params: from (ISO date), to (ISO date), include_tentative (boolean)
   */
  @Get('export.ics')
  async exportIcs(
    @CurrentUser() user: AuthUser,
    @Res({ passthrough: true }) res: Response,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('include_tentative') includeTentative?: string,
  ) {
    const fromDate = from ? new Date(from) : new Date();
    const toDate = to ? new Date(to) : daysFromNow(90);
    const includeTent = includeTentative !== 'false';

    const ics = await this.exportService.generateICS(
      user.userId,
      fromDate,
      toDate,
      includeTent,
    );

    res.set({
      'Content-Type': 'text/calendar; charset=utf-8',
      'Content-Disposition': 'attachment; filename="yadavar.ics"',
      'Cache-Control': 'private, no-cache',
    });

    return ics;
  }

  /**
   * GET /api/v1/calendar/feed.ics?token=<feed_token>
   *
   * Feed token authenticated (no JWT). Read-only, long-lived.
   * Used for subscribing in Google Calendar, Apple Calendar, etc.
   */
  @Get('feed.ics')
  @Public() // feed-token auth, not JWT — the global JwtAuthGuard must not run first
  async feedIcs(
    @Query('token') token: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    if (!token) {
      res.status(401);
      return { success: false, error: { code: 'AUTH_REQUIRED' } };
    }

    const userId = await this.exportService.validateFeedToken(token);
    if (!userId) {
      res.status(401);
      return { success: false, error: { code: 'AUTH_INVALID_TOKEN' } };
    }

    const ics = await this.exportService.generateICS(userId);

    res.set({
      'Content-Type': 'text/calendar; charset=utf-8',
      'Content-Disposition': 'inline; filename="yadavar.ics"',
      'Cache-Control': 'public, max-age=300', // 5 min cache
    });

    return ics;
  }

  /**
   * POST /api/v1/calendar/feed-token
   *
   * Generate or rotate the feed token. Returns the raw token ONCE.
   * JWT-authenticated.
   */
  @Post('feed-token')
  async generateFeedToken(@CurrentUser() user: AuthUser) {
    const token = await this.exportService.generateFeedToken(user.userId);
    return {
      success: true,
      data: {
        token,
        feed_url: `/api/v1/calendar/feed.ics?token=${token}`,
      },
    };
  }

  /**
   * DELETE /api/v1/calendar/feed-token
   *
   * Revoke the feed token. JWT-authenticated.
   */
  @Delete('feed-token')
  async revokeFeedToken(@CurrentUser() user: AuthUser) {
    await this.exportService.revokeFeedToken(user.userId);
    return { success: true, data: null };
  }
}

function daysFromNow(n: number): Date {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return d;
}
