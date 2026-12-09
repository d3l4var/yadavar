import { Controller, Get } from '@nestjs/common';
import { PrismaService } from '../common/prisma/prisma.service';
import { RedisService } from '../common/redis/redis.service';
import { Public } from '../common/auth/public.decorator';

@Controller('health')
export class HealthController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
  ) {}

  @Public()
  @Get()
  async health() {
    const db = await this.prisma.$queryRaw`SELECT 1`.then(() => 'ok').catch(() => 'down');
    const cache = await this.redis.client.ping().then(() => 'ok').catch(() => 'down');
    return { status: db === 'ok' && cache === 'ok' ? 'ok' : 'degraded', db, cache, version: '0.1.0', timestamp: new Date().toISOString() };
  }
}
