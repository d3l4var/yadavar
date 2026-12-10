import { Module } from '@nestjs/common';
import { PrismaModule } from '../common/prisma/prisma.module';
import { AuditService } from './audit.service';

@Module({
  imports: [PrismaModule],
  providers: [AuditService],
  exports: [AuditService],
})
// GET /users/me/ai-audit-log is served by AiController (ai/), the implementation
// the probes cover. A second controller on the same path made the winner depend
// on module load order.
export class AuditModule {}
