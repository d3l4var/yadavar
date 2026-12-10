import { Body, Controller, Delete, Get, Param, Post, UseGuards, Req } from '@nestjs/common';
import { JwtAuthGuard } from '../common/auth/jwt-auth.guard';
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
  async create(@Req() req: any, @Body() dto: CreateTokenDto) {
    const result = await this.tokenService.create(req.user.id, dto);
    return { success: true, data: result };
  }

  @Get()
  async list(@Req() req: any) {
    return this.tokenService.list(req.user.id);
  }

  @Delete(':id')
  async revoke(@Req() req: any, @Param('id') id: string) {
    await this.tokenService.revoke(req.user.id, id);
    return { success: true, data: null };
  }
}
