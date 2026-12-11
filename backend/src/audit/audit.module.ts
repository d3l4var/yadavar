import { Module } from '@nestjs/common';
import { AiModule } from '../ai/ai.module';
import { AuditService } from './audit.service';

/**
 * Audit module.
 *
 * It imports `AiModule` for one reason: `AiAuditService` is the single writer of
 * `ai_audit_log`, and `AuditService` is now an adapter over it (see the service
 * docblock). Keeping the writer in `ai/` is what avoids a cycle — `PlanningModule`
 * and `AiModule` already sit below this one, and nothing in `ai/` imports `audit/`.
 *
 * `GET /users/me/ai-audit-log` is served by `AiController`; a second controller
 * on the same path used to live here, unregistered, and is deleted.
 */
@Module({
  imports: [AiModule],
  providers: [AuditService],
  exports: [AuditService],
})
export class AuditModule {}
