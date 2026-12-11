import { Module } from '@nestjs/common';
import { AiController } from './ai.controller';
import { AiService } from './ai.service';
import { AiAuditService } from './audit.service';
import { AuditOutboxService } from './audit-outbox.service';
import { AiEventBus } from './events';
import { ModelRegistryModule } from './registry/registry.module';

@Module({
  imports: [ModelRegistryModule],
  controllers: [AiController],
  providers: [AiService, AiAuditService, AuditOutboxService, AiEventBus],
  exports: [AiService, AiAuditService, AuditOutboxService, AiEventBus],
})
export class AiModule {}
