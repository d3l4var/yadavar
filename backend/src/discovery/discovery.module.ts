import { Module } from '@nestjs/common';
import { PrismaModule } from '../common/prisma/prisma.module';
import { AuditModule } from '../audit/audit.module';
import { EventBusModule } from '../common/event-bus/event-bus.module';
import { PrivacyModule } from '../privacy/privacy.module';
import { IntegrationsModule } from '../integrations/integrations.module';
import { GeoModule } from '../geo/geo.module';
import { PlanningModule } from '../planning/planning.module';
import { IngestionService } from './ingestion.service';
import { DiscoveryInboundController } from './discovery-inbound.controller';
import { DiscoveryUserController } from './discovery-user.controller';
import { DiscoverySourceController } from './discovery-source.controller';
import { DiscoverySchemas } from './discovery.schemas';
import { DiscoveryService } from './discovery.service';
import { DiscoverySourceService } from './discovery-source.service';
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
    GeoModule,
    PlanningModule,
  ],
  providers: [
    IngestionService,
    DiscoveryService,
    DiscoverySourceService,
    DiscoverySchemas,
    ConnectorRegistry,
    CustomHttpConnector,
    EventbriteConnector,
  ],
  controllers: [
    DiscoveryInboundController,
    DiscoveryUserController,
    DiscoverySourceController,
  ],
  exports: [IngestionService, DiscoveryService, ConnectorRegistry],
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
