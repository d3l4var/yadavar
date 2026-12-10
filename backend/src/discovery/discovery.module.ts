import { Module } from '@nestjs/common';
import { PrismaModule } from '../common/prisma/prisma.module';
import { AuditModule } from '../audit/audit.module';
import { EventBusModule } from '../common/event-bus/event-bus.module';
import { PrivacyModule } from '../privacy/privacy.module';
import { IntegrationsModule } from '../integrations/integrations.module';
import { IngestionService } from './ingestion.service';
import { DiscoveryInboundController } from './discovery-inbound.controller';
import { DiscoverySchemas } from './discovery.schemas';

@Module({
  imports: [
    PrismaModule,
    AuditModule,
    EventBusModule,
    PrivacyModule,
    IntegrationsModule,
  ],
  providers: [IngestionService, DiscoverySchemas],
  controllers: [DiscoveryInboundController],
  exports: [IngestionService],
})
export class DiscoveryModule {}
