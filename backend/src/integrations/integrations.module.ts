import { Module } from '@nestjs/common';
import { PrismaModule } from '../common/prisma/prisma.module';
import { AuditModule } from '../audit/audit.module';
import { EventBusModule } from '../common/event-bus/event-bus.module';
import { CryptoModule } from '../common/crypto/crypto.module';
import { ServiceTokenService } from './service-token.service';
import { ServiceTokenController } from './service-token.controller';
import { ServiceTokenGuard } from './service-token.guard';
import { WebhooksService } from './webhooks.service';
import { WebhooksController } from './webhooks.controller';

@Module({
  imports: [PrismaModule, AuditModule, EventBusModule, CryptoModule],
  providers: [ServiceTokenService, ServiceTokenGuard, WebhooksService],
  controllers: [ServiceTokenController, WebhooksController],
  // WebhooksService is exported so domain services can dispatch without
  // importing the whole integrations module graph.
  exports: [ServiceTokenService, ServiceTokenGuard, WebhooksService],
})
export class IntegrationsModule {}
