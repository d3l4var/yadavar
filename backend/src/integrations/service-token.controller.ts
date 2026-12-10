import { Body, Controller, Delete, Get, Param, Post, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../common/auth/jwt-auth.guard';
import { AuthUser, CurrentUser } from '../common/auth/current-user.decorator';
import { ServiceTokenService, CreateTokenDto } from './service-token.service';

/**
 * Service Token CRUD — External Integration §3.4.
 *
 * All endpoints are JWT-guarded (user owns their tokens). The token value
 * is returned ONLY on POST create — never again retrievable.
 */
@Controller('integrations/tokens')
@UseGuards(JwtAuthGuard)
export class ServiceTokenController {
  constructor(private tokenService: ServiceTokenService) {}

  @Post()
  async create(@CurrentUser() user: AuthUser, @Body() dto: CreateTokenDto) {
    const result = await this.tokenService.create(user.userId, dto);
    return { success: true, data: result };
  }

  @Get()
  async list(@CurrentUser() user: AuthUser) {
    return this.tokenService.list(user.userId);
  }

  @Delete(':id')
  async revoke(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    await this.tokenService.revoke(user.userId, id);
    return { success: true, data: null };
  }
}
