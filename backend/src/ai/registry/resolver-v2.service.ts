import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AppError } from '../../common/http/app-error';
import { ModelAdapterRegistry } from './adapter-registry';
import { ModelResolverService, type EntitlementFacts, type ResolvedModel } from './resolver.service';
import { ModelAdapterError, type ModelAdapter } from './adapter';
import {
  PROFILE_FOR_CAPABILITY,
  selectRevision,
  type Assertion,
  type HealthState,
  type Requirement,
  type RevisionCandidate,
  type RevisionStatus,
  type SelectionFailure,
  type SupportLevel,
  type VerificationStatus,
} from './resolver.v2';
import type { AiCapability, AiDataClass, ModelCandidate } from './resolver';

/**
 * PS1.5 — the revision-based resolver, behind `AI_REGISTRY_V2_ENABLED`.
 *
 * Same contract as the PS1 resolver (`resolve` → a model + adapter + entitlement)
 * so the orchestrator does not change, but the decision is made from verified
 * revisions and profile requirements instead of a routing rule.
 *
 * The old resolver stays in place and keeps working: the parity gate compares
 * the two before anything is retired.
 */

export interface ResolvedRevision extends ResolvedModel {
  revision_id: string;
  profile_id: string;
  /** Why this revision, in one line — recorded with the invocation. */
  selection_reason: string;
}

interface RevisionRow {
  revision_id: string;
  model_id: string;
  model_code: string;
  model_enabled: boolean;
  revision_status: RevisionStatus;
  adapter_id: string;
  adapter_contract_version: string;
  context_window: number | null;
  max_output_tokens: number | null;
  data_policy: Record<string, unknown> | null;
  provider_id: string;
  provider_code: string;
  provider_kind: 'LOCAL' | 'EXTERNAL';
  provider_active: boolean;
}

interface AssertionRow {
  model_revision_id: string;
  capability_key: string;
  support_level: SupportLevel;
  verification_status: VerificationStatus;
  quality_score: string | number | null;
  quality_threshold: string | number | null;
  verified_at: Date | null;
  expires_at: Date | null;
}

const num = (value: string | number | null): number | null =>
  value === null ? null : typeof value === 'number' ? value : Number(value);

const FAILURE_MESSAGES: Record<SelectionFailure, string> = {
  NO_ELIGIBLE_MODEL: 'No verified model satisfies this request',
  CAPABILITY_UNVERIFIED: 'No verified evidence for the required capability',
  DATA_POLICY_MISMATCH: 'No model is allowed to process this data class',
  PROVIDER_SUSPENDED: 'Every candidate provider is suspended or unavailable',
  REGISTRY_STALE: 'The capability evidence has expired',
  BUDGET_UNAVAILABLE: 'No budget is available for this request',
  CONTEXT_TOO_SMALL: 'The content is too large for every eligible model',
};

@Injectable()
export class ModelResolverServiceV2 {
  private readonly logger = new Logger(ModelResolverServiceV2.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly adapters: ModelAdapterRegistry,
    private readonly legacy: ModelResolverService,
  ) {}

  async resolve(
    userId: string,
    request: { capability: AiCapability; data_class: AiDataClass; estimated_input_tokens?: number },
  ): Promise<ResolvedRevision> {
    const entitlement = await this.legacy.entitlementFor(userId);
    this.legacy.assertQuota(entitlement);

    const profileId = PROFILE_FOR_CAPABILITY[request.capability];
    const requirements = await this.requirementsFor(profileId);
    if (!requirements.length) {
      throw AppError.serviceUnavailable('No capability profile covers this request', {
        reason: 'NO_ELIGIBLE_MODEL',
        profile_id: profileId,
      });
    }

    const candidates = await this.candidates();
    const outcome = selectRevision(candidates, requirements, {
      data_class: request.data_class,
      allows_external: entitlement.allows_external,
      allowed_data_classes: await this.allowedDataClasses(profileId),
      estimated_input_tokens: request.estimated_input_tokens,
      required_data_properties: await this.requiredDataProperties(),
      now: new Date(),
    });

    if (!outcome.ok) {
      throw this.rejection(outcome.reason, {
        profile_id: profileId,
        data_class: request.data_class,
        rejected: outcome.rejected,
      });
    }

    const adapter = this.adapterFor(outcome.chosen);
    const model: ModelCandidate = {
      model_id: outcome.chosen.model_id,
      model_code: outcome.chosen.model_code,
      provider_id: outcome.chosen.provider_id,
      provider_code: outcome.chosen.provider_code,
      provider_kind: outcome.chosen.provider_kind,
      provider_enabled: outcome.chosen.provider_active,
      model_enabled: outcome.chosen.model_enabled,
      model_status: outcome.chosen.revision_status === 'DEPRECATED' ? 'DEPRECATED' : 'ACTIVE',
      capability: request.capability,
      support: 'NATIVE',
      quality_tier: Math.max(1, Math.min(5, Math.round(outcome.score * 5))),
      max_input_tokens: outcome.chosen.context_window,
      context_window: outcome.chosen.context_window ?? 0,
      cost_input_per_1k: outcome.chosen.cost_input_per_1k ?? 0,
      cost_output_per_1k: outcome.chosen.cost_output_per_1k ?? 0,
      role: 'PREFERRED',
      max_cost_per_call: null,
    };

    return {
      model,
      adapter,
      entitlement,
      reason: `profile ${profileId} v1 → revision ${outcome.chosen.revision_id}`,
      revision_id: outcome.chosen.revision_id,
      profile_id: profileId,
      selection_reason: `score ${outcome.score}`,
    };
  }

  /** The profile's hard requirements, as the pure selector wants them. */
  async requirementsFor(profileId: string): Promise<Requirement[]> {
    const rows = await this.prisma.$queryRaw<
      Array<{ capability_key: string; minimum_support: SupportLevel; minimum_score: string | number | null }>
    >`
      SELECT r.capability_key, r.minimum_support, r.minimum_score
        FROM ai_capability_profile_requirements r
        JOIN ai_capability_profiles p
          ON p.profile_id = r.profile_id AND p.profile_version = r.profile_version
       WHERE r.profile_id = ${profileId}
         AND p.is_active = true
       ORDER BY r.capability_key`;

    return rows.map((row) => ({
      capability_key: row.capability_key,
      minimum_support: row.minimum_support,
      minimum_score: num(row.minimum_score),
    }));
  }

  /** Every revision the registry knows, flattened with its evidence. */
  async candidates(): Promise<RevisionCandidate[]> {
    const revisions = await this.prisma.$queryRaw<RevisionRow[]>`
      SELECT r.id                    AS revision_id,
             m.id                    AS model_id,
             m.code                  AS model_code,
             m.is_enabled            AS model_enabled,
             r.revision_status       AS revision_status,
             r.adapter_id            AS adapter_id,
             r.adapter_contract_version AS adapter_contract_version,
             r.context_window        AS context_window,
             r.max_output_tokens     AS max_output_tokens,
             r.data_policy           AS data_policy,
             p.id                    AS provider_id,
             p.code                  AS provider_code,
             p.kind                  AS provider_kind,
             (p.is_enabled AND p.status = 'ACTIVE') AS provider_active
        FROM ai_model_revisions r
        JOIN ai_models m ON m.id = r.model_id
        JOIN ai_providers p ON p.id = m.provider_id`;

    if (!revisions.length) return [];

    const assertions = await this.prisma.$queryRaw<AssertionRow[]>`
      SELECT model_revision_id, capability_key, support_level, verification_status,
             quality_score, quality_threshold, verified_at, expires_at
        FROM ai_capability_assertions`;

    const pricing = await this.prisma.$queryRaw<
      Array<{ model_revision_id: string; unit_type: string; rate: string | number }>
    >`
      SELECT model_revision_id, unit_type, rate
        FROM ai_pricing_records
       WHERE model_revision_id IS NOT NULL
         AND (effective_to IS NULL OR effective_to > now())`;

    const health = await this.prisma.$queryRaw<Array<{ model_revision_id: string; state: HealthState }>>`
      SELECT model_revision_id, state FROM ai_provider_health`;

    const assertionsByRevision = new Map<string, Assertion[]>();
    for (const row of assertions) {
      const list = assertionsByRevision.get(row.model_revision_id) ?? [];
      list.push({
        capability_key: row.capability_key,
        support_level: row.support_level,
        verification_status: row.verification_status,
        quality_score: num(row.quality_score),
        quality_threshold: num(row.quality_threshold),
        verified_at: row.verified_at,
        expires_at: row.expires_at,
      });
      assertionsByRevision.set(row.model_revision_id, list);
    }

    const cost = new Map<string, { input: number | null; output: number | null }>();
    for (const row of pricing) {
      const entry = cost.get(row.model_revision_id) ?? { input: null, output: null };
      if (row.unit_type === 'INPUT_TOKEN') entry.input = num(row.rate);
      if (row.unit_type === 'OUTPUT_TOKEN') entry.output = num(row.rate);
      cost.set(row.model_revision_id, entry);
    }

    const healthByRevision = new Map(health.map((row) => [row.model_revision_id, row.state]));

    return revisions.map((row) => ({
      revision_id: row.revision_id,
      model_id: row.model_id,
      model_code: row.model_code,
      provider_id: row.provider_id,
      provider_code: row.provider_code,
      provider_kind: row.provider_kind,
      provider_active: row.provider_active,
      model_enabled: row.model_enabled,
      revision_status: row.revision_status,
      adapter_id: row.adapter_id,
      adapter_contract_version: row.adapter_contract_version,
      context_window: row.context_window,
      max_output_tokens: row.max_output_tokens,
      cost_input_per_1k: cost.get(row.revision_id)?.input ?? null,
      cost_output_per_1k: cost.get(row.revision_id)?.output ?? null,
      health: healthByRevision.get(row.revision_id) ?? 'UNKNOWN',
      data_policy: row.data_policy,
      assertions: assertionsByRevision.get(row.revision_id) ?? [],
    }));
  }

  /** The profile's own data-class restriction, when it declares one. */
  async allowedDataClasses(profileId: string): Promise<AiDataClass[] | undefined> {
    const rows = await this.prisma.$queryRaw<Array<{ hard_constraints: Record<string, unknown> | null }>>`
      SELECT hard_constraints FROM ai_capability_profiles
       WHERE profile_id = ${profileId} AND is_active = true
       ORDER BY profile_version DESC LIMIT 1`;
    const declared = rows[0]?.hard_constraints?.dataClassesAllowed;
    return Array.isArray(declared) ? (declared as AiDataClass[]) : undefined;
  }

  /** Registry setting; an absent or null value means "no required property". */
  async requiredDataProperties(): Promise<string[]> {
    const rows = await this.prisma.$queryRaw<Array<{ value: unknown }>>`
      SELECT value FROM ai_registry_settings WHERE key = 'policy.required_data_properties'`;
    const value = rows[0]?.value;
    return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === 'string') : [];
  }

  private adapterFor(revision: RevisionCandidate): ModelAdapter {
    try {
      return this.adapters.get(revision.provider_code);
    } catch (error) {
      if (error instanceof ModelAdapterError) {
        throw AppError.serviceUnavailable('No adapter is registered for the selected revision', {
          reason: error.code,
          provider_code: revision.provider_code,
          revision_id: revision.revision_id,
        });
      }
      throw error;
    }
  }

  private rejection(reason: SelectionFailure, details: Record<string, unknown>) {
    if (reason === 'DATA_POLICY_MISMATCH') {
      return AppError.privacy(FAILURE_MESSAGES[reason], { reason, ...details });
    }
    if (reason === 'CONTEXT_TOO_SMALL') {
      return AppError.validation(FAILURE_MESSAGES[reason], { reason, ...details });
    }
    return AppError.serviceUnavailable(FAILURE_MESSAGES[reason], { reason, ...details });
  }
}
