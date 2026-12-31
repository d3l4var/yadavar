import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../common/prisma/prisma.service';
import type { HealthState } from './resolver.v2';

export interface ProviderHealthObservation {
  provider_id: string;
  model_revision_id: string;
  state: Exclude<HealthState, 'UNKNOWN'>;
  reason: string;
  observed_at: Date;
}

/**
 * Records runtime availability separately from immutable capability evidence.
 * Health writes are best-effort: telemetry failure must never fail a user request.
 */
@Injectable()
export class ProviderHealthWriter {
  private readonly logger = new Logger(ProviderHealthWriter.name);

  constructor(private readonly prisma: PrismaService) {}

  async record(observation: ProviderHealthObservation): Promise<void> {
    try {
      await this.prisma.$executeRaw`
        INSERT INTO ai_provider_health
          (provider_id, model_revision_id, state, observed_at, reason, source)
        VALUES
          (${observation.provider_id}::uuid, ${observation.model_revision_id}::uuid,
           ${observation.state}::ai_health_state, ${observation.observed_at},
           ${observation.reason.slice(0, 300)}, 'orchestrator')
        ON CONFLICT (provider_id, model_revision_id)
        DO UPDATE SET
          state = EXCLUDED.state,
          observed_at = EXCLUDED.observed_at,
          reason = EXCLUDED.reason,
          source = EXCLUDED.source
        WHERE ai_provider_health.observed_at <= EXCLUDED.observed_at
      `;
    } catch {
      // Do not log SQL errors or provider-supplied text; they may contain secrets.
      this.logger.error('provider health write failed');
    }
  }
}
