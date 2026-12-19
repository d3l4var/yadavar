import { Injectable, Logger } from '@nestjs/common';
import { AiAuditService } from '../ai/audit.service';

export type AiActorType = 'DISCOVERY' | 'PLANNING' | 'AI_ENHANCEMENT' | 'EXTERNAL';
export type AiAuditAction = 'READ' | 'WRITE' | 'DENIED' | 'SUGGEST';

export interface AuditEntry {
  actorType: AiActorType;
  actorId?: string;
  userId: string;
  action: AiAuditAction;
  targetEntity?: string;
  targetId?: string;
  privacyLevel?: string;
  autonomyLevel?: string;
  reason?: string;
  metadata?: Record<string, unknown>;
}

/**
 * Audit Trail — Cross-Module Oversight §10.
 *
 * **One writer, one shape.** This service used to insert into `ai_audit_log`
 * itself while `AiAuditService` inserted into the same table from the AI and
 * planning modules — with different defaults (`metadata: {}` here, `null`
 * there), a different `target_entity` default (NULL vs a value) and only one of
 * them publishing an event. Two writers on one audit table means two answers to
 * "what does an audit row look like?", which is exactly what an audit trail must
 * not have.
 *
 * It is now a thin adapter: the camelCase entry that the discovery and
 * integration modules already use is mapped onto the canonical entry and written
 * by `AiAuditService`, so every row gets the same defaults, the same failure
 * policy and the same event. The call sites are deliberately unchanged — the
 * point is one implementation, not a new API.
 *
 * Writes stay fire-and-forget: a failed audit write logs a warning and never
 * breaks the operation that triggered it. Making that durable is a separate
 * decision (transaction vs outbox), tracked outside this adapter.
 */
@Injectable()
export class AuditService {
  private readonly logger = new Logger(AuditService.name);

  constructor(private readonly audit: AiAuditService) {}

  /** Records one access through the single canonical writer. */
  async log(entry: AuditEntry): Promise<void> {
    try {
      await this.audit.record({
        user_id: entry.userId,
        actor_type: entry.actorType,
        actor_id: entry.actorId ?? null,
        action: entry.action,
        // `target_entity` is NOT NULL in the canonical entry: an audit row that
        // does not say what was touched is not an audit row.
        target_entity: entry.targetEntity ?? 'unknown',
        target_id: entry.targetId ?? null,
        privacy_level: (entry.privacyLevel ?? 'NA') as 'PUBLIC' | 'STANDARD' | 'PRIVATE' | 'NA',
        autonomy_level: (entry.autonomyLevel ?? 'NA') as 'AUTO' | 'USER_APPROVAL' | 'PENDING' | 'DENIED' | 'NA',
        reason: entry.reason ?? null,
        metadata: entry.metadata ?? null,
      });
    } catch (error) {
      // AiAuditService already swallows its own write failures; this guard exists
      // so a future change there cannot break a discovery or integration request.
      this.logger.warn(`audit adapter failed: ${(error as Error).message}`);
    }
  }
}
