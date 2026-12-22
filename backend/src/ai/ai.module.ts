import { Module } from '@nestjs/common';
import { AiController } from './ai.controller';
import { AiService } from './ai.service';
import { AiAuditService } from './audit.service';
import { AuditOutboxService } from './audit-outbox.service';
import { AiEventBus } from './events';
import { ModelRegistryModule } from './registry/registry.module';
import { ProviderController } from './provider/provider.controller';
import { ProviderService } from './provider/provider.service';

@Module({
  imports: [ModelRegistryModule],
  controllers: [AiController, ProviderController],
  providers: [AiService, AiAuditService, AuditOutboxService, AiEventBus, ProviderService],
  // BYOK — LlmGateService (agent module) resolves the caller's own provider row.
  exports: [AiService, AiAuditService, AuditOutboxService, AiEventBus, ProviderService],
})
export class AiModule {}
