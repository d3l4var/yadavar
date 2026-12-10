import { Module } from '@nestjs/common';
import { AiController } from './ai.controller';
import { AiService } from './ai.service';
import { AiAuditService } from './audit.service';
import { AiEventBus } from './events';
import { ModelRegistryModule } from './registry/registry.module';

@Module({
  imports: [ModelRegistryModule],
  controllers: [AiController],
  providers: [AiService, AiAuditService, AiEventBus],
  exports: [AiService, AiAuditService, AiEventBus],
})
export class AiModule {}
