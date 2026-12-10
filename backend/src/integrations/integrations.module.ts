import { Module } from '@nestjs/common';
import { PrismaModule } from '../common/prisma/prisma.module';
import { AuditModule } from '../audit/audit.module';
import { EventBusModule } from '../common/event-bus/event-bus.module';
import { ServiceTokenService } from './service-token.service';
import { ServiceTokenController } from './service-token.controller';
import { ServiceTokenGuard } from './service-token.guard';

@Module({
  imports: [PrismaModule, AuditModule, EventBusModule],
  providers: [ServiceTokenService, ServiceTokenGuard],
  controllers: [ServiceTokenController],
  exports: [ServiceTokenService, ServiceTokenGuard],
})
export class IntegrationsModule {}
