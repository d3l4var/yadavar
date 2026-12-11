import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AppError } from '../../common/http/app-error';
import { ModelAdapterRegistry } from './adapter-registry';
import { ModelCapabilityRegistryService } from './registry.service';
import {
  resolveModel,
  type AiCapability,
  type AiDataClass,
  type ModelCandidate,
  type RejectReason,
} from './resolver';
import { ModelAdapterError, type ModelAdapter } from './adapter';

/**
 * PS1 — the resolver.
 *
 * It is the only place that answers "which model, and may this user use it?".
 * Three inputs, in this order, and the order is the feature:
 *
 *   1. **Entitlement** — what the account is allowed to do at all (plan, quota).
 *   2. **Privacy** — a PRIVATE_LOCAL_ONLY request can never reach an external
 *      provider, whatever the plan says.
 *   3. **Catalogue** — which capable model the routing rule prefers, and what
 *      the fallback is.
 *
 * Nothing here knows about notes, planning or calendar. The caller reports a
 * capability and a data class; it gets a model and an adapter back.
 */

export interface EntitlementFacts {
  plan_code: string;
  /** Immutable for the request: a fallback must not switch who pays. */
  funding_source: 'SUBSCRIPTION' | 'BYOK';
  allows_external: boolean;
  allowed_capabilities: AiCapability[];
  daily_call_quota: number | null;
  monthly_token_quota: number | null;
  calls_today: number;
  tokens_this_month: number;
}

export interface ResolvedModel {
  model: ModelCandidate;
  adapter: ModelAdapter;
  entitlement: EntitlementFacts;
  /** Why this model, in one line — recorded with the invocation. */
  reason: string;
}

interface EntitlementRow {
  plan_code: string;
  funding_source: 'SUBSCRIPTION' | 'BYOK';
  allow_external_override: boolean | null;
  daily_call_quota_override: number | null;
  effective_from: Date;
  effective_to: Date | null;
  allows_external: boolean;
  daily_call_quota: number | null;
  monthly_token_quota: bigint | null;
  allowed_capabilities: AiCapability[];
}

const REJECTION_MESSAGES: Record<RejectReason, string> = {
  CAPABILITY_NOT_IN_PLAN: 'This capability is not included in your plan',
  EXTERNAL_NOT_ENTITLED: 'External AI providers are not enabled for this account',
  EXTERNAL_FORBIDDEN_FOR_DATA_CLASS: 'Private content is never sent to an external provider',
  CONTEXT_TOO_SMALL: 'The content is too large for every available model',
  COST_ABOVE_RULE_LIMIT: 'Every available model exceeds the cost limit for this request',
  CAPABILITY_UNSUPPORTED: 'No available model can perform this capability',
  MODEL_RETIRED: 'Every model for this capability has been retired',
  MODEL_DISABLED: 'Every model for this capability is disabled',
  PROVIDER_DISABLED: 'Every provider for this capability is disabled',
};

@Injectable()
export class ModelResolverService {
  private readonly logger = new Logger(ModelResolverService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly registry: ModelCapabilityRegistryService,
    private readonly adapters: ModelAdapterRegistry,
  ) {}

  /**
   * Quota is checked before any candidate is considered: spending the last call
   * on a model that will then be refused is worse than refusing early.
   *
   * Shared with the revision resolver (V2) so the two paths cannot drift.
   */
  assertQuota(entitlement: EntitlementFacts): void {
    if (entitlement.daily_call_quota !== null && entitlement.calls_today >= entitlement.daily_call_quota) {
      throw AppError.quotaExceeded('Daily AI call quota exhausted', {
        reason: 'QUOTA_EXHAUSTED',
        plan_code: entitlement.plan_code,
        daily_call_quota: entitlement.daily_call_quota,
        calls_today: entitlement.calls_today,
      });
    }
    if (entitlement.monthly_token_quota !== null && entitlement.tokens_this_month >= entitlement.monthly_token_quota) {
      throw AppError.quotaExceeded('Monthly AI token quota exhausted', {
        reason: 'QUOTA_EXHAUSTED',
        plan_code: entitlement.plan_code,
        monthly_token_quota: Number(entitlement.monthly_token_quota),
        tokens_this_month: entitlement.tokens_this_month,
      });
    }
  }

  async resolve(
    userId: string,
    request: { capability: AiCapability; data_class: AiDataClass; estimated_input_tokens?: number },
  ): Promise<ResolvedModel> {
    const entitlement = await this.entitlementFor(userId);
    this.assertQuota(entitlement);

    const candidates = await this.registry.candidatesFor(request.capability, request.data_class);
    const outcome = resolveModel(candidates, {
      capability: request.capability,
      data_class: request.data_class,
      estimated_input_tokens: request.estimated_input_tokens,
      allows_external: entitlement.allows_external,
      allowed_capabilities: entitlement.allowed_capabilities,
    });

    if (!outcome.ok) {
      throw this.rejection(outcome.reason, {
        capability: request.capability,
        data_class: request.data_class,
        plan_code: entitlement.plan_code,
        rejected: outcome.rejected,
      });
    }

    // A catalogue entry whose provider has no adapter is a deployment error.
    // It must surface as a typed 503, not as a raw ModelAdapterError that the
    // exception filter would turn into an opaque 500 (found by the live probe).
    let adapter: ModelAdapter;
    try {
      adapter = this.adapters.get(outcome.chosen.provider_code);
    } catch (error) {
      if (error instanceof ModelAdapterError) {
        throw AppError.serviceUnavailable('No adapter is registered for the selected model', {
          reason: error.code,
          provider_code: outcome.chosen.provider_code,
          model_code: outcome.chosen.model_code,
        });
      }
      throw error;
    }
    // The catalogue and the code must agree: a model whose provider has no
    // adapter is a deployment error, and pretending otherwise would send the
    // request to the wrong place.
    if (adapter.model_code !== outcome.chosen.model_code) {
      this.logger.warn(
        `adapter/model mismatch: catalogue says ${outcome.chosen.model_code}, adapter is ${adapter.model_code}`,
      );
    }

    return {
      model: outcome.chosen,
      adapter,
      entitlement,
      reason: `${outcome.chosen.role.toLowerCase()} ${outcome.chosen.provider_kind.toLowerCase()} model for ${
        request.capability
      }/${request.data_class}`,
    };
  }

  /** Maps a resolution failure onto the API's error contract. */
  private rejection(reason: RejectReason | 'NO_CAPABLE_MODEL', details: Record<string, unknown>) {
    if (reason === 'CAPABILITY_NOT_IN_PLAN' || reason === 'EXTERNAL_NOT_ENTITLED') {
      return AppError.forbidden(REJECTION_MESSAGES[reason]);
    }
    if (reason === 'EXTERNAL_FORBIDDEN_FOR_DATA_CLASS') {
      // 422, not 403: the request is authenticated and valid; the privacy
      // policy is what refuses it. Same rule as the P2.6 gate.
      return AppError.privacy(REJECTION_MESSAGES[reason], { reason, ...details });
    }
    if (reason === 'CONTEXT_TOO_SMALL') {
      return AppError.validation(REJECTION_MESSAGES[reason], { reason, ...details });
    }
    return AppError.serviceUnavailable(
      reason === 'NO_CAPABLE_MODEL' ? 'No model is available for this capability' : REJECTION_MESSAGES[reason],
      { reason, ...details },
    );
  }

  /**
   * Plan + overrides + usage. A user with no entitlement row is on FREE — the
   * absence of a row must mean "the default plan", not "no access", or a fresh
   * account could not analyse anything.
   */
  async entitlementFor(userId: string): Promise<EntitlementFacts> {
    const rows = await this.prisma.$queryRaw<EntitlementRow[]>`
      SELECT e.plan_code,
             e.funding_source,
             e.allow_external_override,
             e.daily_call_quota_override,
             e.effective_from,
             e.effective_to,
             p.allows_external,
             p.daily_call_quota,
             p.monthly_token_quota,
             p.allowed_capabilities
        FROM ai_entitlements e
        JOIN ai_plans p ON p.code = e.plan_code
       WHERE e.user_id = ${userId}::uuid
         AND e.effective_from <= now()
         AND (e.effective_to IS NULL OR e.effective_to > now())
       LIMIT 1`;

    const row = rows[0];
    const plan = row ?? (await this.defaultPlan());
    const usage = await this.usageFor(userId);

    return {
      plan_code: plan.plan_code,
      funding_source: plan.funding_source ?? 'SUBSCRIPTION',
      allows_external: row?.allow_external_override ?? plan.allows_external,
      allowed_capabilities: plan.allowed_capabilities ?? [],
      daily_call_quota: row?.daily_call_quota_override ?? plan.daily_call_quota,
      monthly_token_quota: plan.monthly_token_quota === null ? null : Number(plan.monthly_token_quota),
      calls_today: usage.calls_today,
      tokens_this_month: usage.tokens_this_month,
    };
  }

  private async defaultPlan(): Promise<EntitlementRow> {
    const rows = await this.prisma.$queryRaw<EntitlementRow[]>`
      SELECT 'FREE'::varchar AS plan_code,
             'SUBSCRIPTION'::ai_funding_source AS funding_source,
             NULL::boolean   AS allow_external_override,
             NULL::integer   AS daily_call_quota_override,
             now()           AS effective_from,
             NULL::timestamptz AS effective_to,
             p.allows_external,
             p.daily_call_quota,
             p.monthly_token_quota,
             p.allowed_capabilities
        FROM ai_plans p
       WHERE p.code = 'FREE'
       LIMIT 1`;
    const row = rows[0];
    if (!row) {
      // A database without the FREE plan cannot answer anything; saying so is
      // better than silently granting unlimited access.
      throw AppError.serviceUnavailable('AI plans are not configured', { reason: 'NO_PLAN' });
    }
    return row;
  }

  /** Counters the quotas are measured against, straight from the ledger. */
  async usageFor(userId: string): Promise<{ calls_today: number; tokens_this_month: number }> {
    const rows = await this.prisma.$queryRaw<Array<{ calls_today: bigint; tokens_this_month: bigint | null }>>`
      SELECT count(*) FILTER (
               WHERE created_at >= date_trunc('day', now())
                 AND outcome <> 'DENIED'
             ) AS calls_today,
             coalesce(sum(tokens_in + tokens_out) FILTER (
               WHERE created_at >= date_trunc('month', now())
             ), 0) AS tokens_this_month
        FROM ai_model_invocations
       WHERE user_id = ${userId}::uuid`;
    const row = rows[0];
    return {
      calls_today: Number(row?.calls_today ?? 0),
      tokens_this_month: Number(row?.tokens_this_month ?? 0),
    };
  }
}
