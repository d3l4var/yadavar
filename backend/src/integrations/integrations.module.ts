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
import { OAuthService } from './oauth/oauth.service';
import { OAuthController } from './oauth/oauth.controller';

@Module({
  imports: [PrismaModule, AuditModule, EventBusModule, CryptoModule],
  providers: [ServiceTokenService, ServiceTokenGuard, WebhooksService, OAuthService],
  controllers: [ServiceTokenController, WebhooksController, OAuthController],
  // WebhooksService is exported so domain services can dispatch without
  // importing the whole integrations module graph.
  exports: [ServiceTokenService, ServiceTokenGuard, WebhooksService, OAuthService],
})
export class IntegrationsModule {}