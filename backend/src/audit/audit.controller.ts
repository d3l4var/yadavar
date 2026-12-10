import { Controller, Get, Query, UseGuards, Req } from '@nestjs/common';
import { JwtAuthGuard } from '../common/auth/jwt-auth.guard';
import { AuditService } from './audit.service';

/**
 * GET /api/v1/users/me/ai-audit-log
 *
 * Cross-Module Oversight §10.3 — the user can see every AI access: what
 * was read, what was written, what was denied, and why. Supports optional
 * from/to date filters and cursor pagination.
 */
@Controller('users/me/ai-audit-log')
@UseGuards(JwtAuthGuard)
export class AuditController {
  constructor(private audit: AuditService) {}

  @Get()
  async list(
    @Req() req: any,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('limit') limit?: string,
    @Query('cursor') cursor?: string,
  ) {
    return this.audit.getUserAuditLog(req.user.id, {
      from: from ? new Date(from) : undefined,
      to: to ? new Date(to) : undefined,
      limit: limit ? parseInt(limit, 10) : undefined,
      cursor,
    });
  }
}
