import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Controller, Get } from '@nestjs/common';
import { PrismaService } from '../common/prisma/prisma.service';
import { RedisService } from '../common/redis/redis.service';
import { Public } from '../common/auth/public.decorator';

/**
 * The deployed version, read from the package manifest.
 *
 * It used to be the literal `'0.1.0'`, so `/health` reported a version that had
 * not been true for several releases — the one number an operator trusts when
 * deciding what is running. `dist/health/health.controller.js` sits two levels
 * below `backend/`, so the manifest is `../../package.json`.
 */
function packageVersion(): string {
  try {
    const manifest = JSON.parse(readFileSync(join(__dirname, '..', '..', 'package.json'), 'utf8')) as { version?: string };
    return manifest.version ?? '0.0.0';
  } catch {
    return '0.0.0';
  }
}

const VERSION = packageVersion();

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
    return { status: db === 'ok' && cache === 'ok' ? 'ok' : 'degraded', db, cache, version: VERSION, timestamp: new Date().toISOString() };
  }
}
