import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { installBigIntSerializer } from '../bigint-serializer';
import { databaseUrl } from './database-url';

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  constructor() {
    // Prisma 7 requires a driver adapter instead of `datasource.url` in the
    // schema; PrismaPg is the direct PostgreSQL connection (no Rust engine).
    super({ adapter: new PrismaPg({ connectionString: databaseUrl() }) });
    // BIGINT columns (attachments.file_size) must be JSON-serialisable regardless
    // of how the app is bootstrapped (main.ts, e2e harness, workers).
    installBigIntSerializer();
  }

  async onModuleInit() {
    await this.$connect();
  }

  async onModuleDestroy() {
    await this.$disconnect();
  }
}
