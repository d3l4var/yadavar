import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AppError } from '../../common/http/app-error';
import { ModelResolverService, type ResolvedModel } from './resolver.service';
import { ModelResolverServiceV2 } from './resolver-v2.service';
import { ModelCapabilityRegistryService } from './registry.service';
import { ProviderHealthWriter } from './provider-health.writer';
import {
  ModelAdapterError,
  estimateTokens,
  roundCost,
  type ModelInvocationInput,
  type ModelUsage,
} from './adapter';
import type { AiCapability, AiDataClass } from './resolver';

/**
 * PS1 — the orchestrator: resolve, invoke, record.
 *
 * This is the seam the rest of the product talks to. It never names a model, a
 * provider or an adapter; it takes a capability and a data class and returns an
 * answer plus the accounting that proves what happened.
 *
 * The ledger write is best-effort: a broken counter must not fail a user's
 * request, but it is logged because a missing row means a quota that under-counts.
 */

export interface OrchestrationRequest {
  capability: AiCapability;
  data_class: AiDataClass;
  input: Omit<ModelInvocationInput, 'capability'>;
  trace_id?: string;
}

export interface OrchestrationResult {
  output: Record<string, unknown>;
  confidence: number;
  model_code: string;
  provider_code: string;
  usage: ModelUsage;
  latency_ms: number;
  reason: string;
}

const DEFAULT_TIMEOUT_MS = 15_000;

@Injectable()
export class AiOrchestratorService {
  private readonly logger = new Logger(AiOrchestratorService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly resolver: ModelResolverService,
    private readonly resolverV2: ModelResolverServiceV2,
    private readonly registry: ModelCapabilityRegistryService,
    private readonly config: ConfigService,
    private readonly providerHealth: ProviderHealthWriter,
  ) {}

  /**
   * PS1.5 — the switch between the two resolvers.
   *
   * `AI_REGISTRY_V2_ENABLED` defaults to false: the revision resolver ships
   * dark, the old one keeps serving, and the parity gate compares them before
   * anything is retired. Both return the same shape, so nothing downstream
   * knows which one answered.
   */
  private useRevisionResolver(): boolean {
    return String(this.config.get<string | boolean>('AI_REGISTRY_V2_ENABLED') ?? 'false') === 'true';
  }

  private resolveModel(
    userId: string,
    request: { capability: AiCapability; data_class: AiDataClass; estimated_input_tokens?: number },
  ): Promise<ResolvedModel> {
    return this.useRevisionResolver()
      ? this.resolverV2.resolve(userId, request)
      : this.resolver.resolve(userId, request);
  }

  async run(userId: string, request: OrchestrationRequest): Promise<OrchestrationResult> {
    const resolved = await this.resolveModel(userId, {
      capability: request.capability,
      data_class: request.data_class,
      estimated_input_tokens: estimateTokens(`${request.input.title ?? ''} ${request.input.text}`),
    });

    // Only the revision resolver returns an immutable revision identifier.
    // Legacy routing must not fabricate a health row for an unknown revision.
    const revisionId = (resolved as { revision_id?: string }).revision_id ?? null;
    const deadline = this.timeoutMs();
    const started = Date.now();

    try {
      const result = await resolved.adapter.invoke(
        { ...request.input, capability: request.capability },
        { deadline_ms: deadline, trace_id: request.trace_id },
      );
      const latency = Date.now() - started;

      await this.record(userId, {
        model_id: resolved.model.model_id,
        model_revision_id: revisionId,
        capability: request.capability,
        data_class: request.data_class,
        outcome: 'OK',
        usage: result.usage,
        latency_ms: latency,
        trace_id: request.trace_id,
        funding_source: resolved.entitlement.funding_source ?? 'SUBSCRIPTION',
      });

      if (revisionId) {
        // Health is telemetry, not part of the user-facing critical path.
        // ProviderHealthWriter catches persistence errors; deliberately do not await it.
        void this.providerHealth.record({
          provider_id: resolved.model.provider_id,
          model_revision_id: revisionId,
          state: 'HEALTHY',
          reason: 'INVOCATION_SUCCEEDED',
          observed_at: new Date(),
        });
      }

      return {
        output: result.output,
        confidence: result.confidence,
        model_code: resolved.model.model_code,
        provider_code: resolved.model.provider_code,
        usage: result.usage,
        latency_ms: latency,
        reason: resolved.reason,
      };
    } catch (error) {
      const latency = Date.now() - started;
      const adapterError = error instanceof ModelAdapterError ? error : null;
      const code = adapterError?.code ?? 'PROVIDER_ERROR';

      await this.record(userId, {
        model_id: resolved.model.model_id,
        model_revision_id: revisionId,
        capability: request.capability,
        data_class: request.data_class,
        outcome: code === 'TIMEOUT' ? 'TIMEOUT' : 'ERROR',
        usage: { tokens_in: 0, tokens_out: 0, cost_usd: 0 },
        latency_ms: latency,
        trace_id: request.trace_id,
        error_code: code,
        funding_source: resolved.entitlement.funding_source ?? 'SUBSCRIPTION',
      });

      if (revisionId) {
        // Keep failure telemetry off the response path as well.
        void this.providerHealth.record({
          provider_id: resolved.model.provider_id,
          model_revision_id: revisionId,
          state: 'DEGRADED',
          reason: code,
          observed_at: new Date(),
        });
      }

      // 5xx responses never echo internal messages (error-contract rule).
      this.logger.warn(`model ${resolved.model.model_code} failed (${code}) after ${latency}ms`);
      throw AppError.serviceUnavailable('The AI provider could not complete the request', {
        reason: code,
        model_code: resolved.model.model_code,
      });
    }
  }

  /** Which models are available for a capability — for the settings view. */
  async describeAvailability(capability: AiCapability): Promise<Array<{ model_code: string; provider_code: string }>> {
    const candidates = await this.registry.candidatesFor(capability, 'PUBLIC');
    return candidates.map((candidate) => ({
      model_code: candidate.model_code,
      provider_code: candidate.provider_code,
    }));
  }

  private timeoutMs(): number {
    const raw = Number(this.config.get<string | number>('AI_INVOCATION_TIMEOUT_MS') ?? DEFAULT_TIMEOUT_MS);
    return Number.isFinite(raw) && raw > 0 ? raw : DEFAULT_TIMEOUT_MS;
  }

  private async record(
    userId: string,
    entry: {
      model_id: string;
      model_revision_id?: string | null;
      capability: AiCapability;
      data_class: AiDataClass;
      outcome: 'OK' | 'ERROR' | 'TIMEOUT';
      usage: ModelUsage;
      latency_ms: number;
      trace_id?: string;
      error_code?: string;
      funding_source?: 'SUBSCRIPTION' | 'BYOK';
    },
  ): Promise<void> {
    try {
      await this.prisma.ai_model_invocations.create({
        data: {
          user_id: userId,
          model_id: entry.model_id,
          model_revision_id: entry.model_revision_id ?? null,
          capability: entry.capability,
          data_class: entry.data_class,
          outcome: entry.outcome,
          tokens_in: Math.max(0, Math.trunc(entry.usage.tokens_in)),
          tokens_out: Math.max(0, Math.trunc(entry.usage.tokens_out)),
          cost_usd: new Prisma.Decimal(roundCost(entry.usage.cost_usd)),
          latency_ms: Math.max(0, Math.trunc(entry.latency_ms)),
          trace_id: entry.trace_id ?? null,
          error_code: entry.error_code ?? null,
          funding_source: entry.funding_source ?? 'SUBSCRIPTION',
          adapter_version: 'v1',
          cost_status: 'ADAPTER_ESTIMATED',
        },
      });
    } catch (error) {
      this.logger.error(`invocation ledger write failed: ${(error as Error).message}`);
    }
  }
}
