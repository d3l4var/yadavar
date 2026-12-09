import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { installBigIntSerializer } from '../bigint-serializer';

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  constructor() {
    super();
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
