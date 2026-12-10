import { Module } from '@nestjs/common';
import { PrismaModule } from '../common/prisma/prisma.module';
import { AuditModule } from '../audit/audit.module';
import { EventBusModule } from '../common/event-bus/event-bus.module';
import { PrivacyModule } from '../privacy/privacy.module';
import { IntegrationsModule } from '../integrations/integrations.module';
import { IngestionService } from './ingestion.service';
import { DiscoveryInboundController } from './discovery-inbound.controller';
import { DiscoverySchemas } from './discovery.schemas';
import { ConnectorRegistry } from './connectors/connector.registry';
import { CustomHttpConnector } from './connectors/custom-http.connector';
import { EventbriteConnector } from './connectors/eventbrite.connector';

@Module({
  imports: [
    PrismaModule,
    AuditModule,
    EventBusModule,
    PrivacyModule,
    IntegrationsModule,
  ],
  providers: [
    IngestionService,
    DiscoverySchemas,
    ConnectorRegistry,
    CustomHttpConnector,
    EventbriteConnector,
  ],
  controllers: [DiscoveryInboundController],
  exports: [IngestionService, ConnectorRegistry],
})
export class DiscoveryModule {
  constructor(
    private registry: ConnectorRegistry,
    customHttp: CustomHttpConnector,
    eventbrite: EventbriteConnector,
  ) {
    // Register the two P3.1 connectors. P3.2 will add evand, cinema_isman,
    // telegram_channel here.
    this.registry.register(customHttp);
    this.registry.register(eventbrite);
  }
}
