import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../common/prisma/prisma.service';
import type { AiCapability, AiDataClass, ModelCandidate, ProviderKind, CapabilitySupport } from './resolver';

/**
 * PS1 — the capability registry.
 *
 * Owns one question: *which models could answer this capability, and in what
 * order?* It knows nothing about notes, users, entitlement or adapters, and it
 * makes no decision about privacy — it only reports what the catalogue says.
 *
 * The catalogue is small (tens of rows), so it is loaded as a snapshot and
 * served from memory. `refresh()` is the only way it changes; a TTL keeps a
 * process from serving a stale catalogue forever without a restart.
 */

export interface RoutingRule {
  capability: AiCapability;
  data_class: AiDataClass;
  preferred_model_id: string;
  fallback_model_id: string | null;
  max_cost_per_call: number | null;
}

export interface RegistrySnapshot {
  candidates: ModelCandidate[];
  rules: RoutingRule[];
  loaded_at: number;
}

const DEFAULT_TTL_MS = 60_000;

interface ModelRow {
  model_id: string;
  model_code: string;
  model_status: 'ACTIVE' | 'DEPRECATED' | 'RETIRED';
  model_enabled: boolean;
  context_window: number;
  max_input_tokens: number | null;
  cost_input_per_1k: string | number;
  cost_output_per_1k: string | number;
  provider_id: string;
  provider_code: string;
  provider_kind: ProviderKind;
  provider_enabled: boolean;
  capability: AiCapability;
  support: CapabilitySupport;
  quality_tier: number;
}

interface RuleRow {
  capability: AiCapability;
  data_class: AiDataClass;
  preferred_model_id: string;
  fallback_model_id: string | null;
  max_cost_per_call: string | number | null;
}

const num = (value: string | number | null | undefined): number =>
  value === null || value === undefined ? 0 : typeof value === 'number' ? value : Number(value);

@Injectable()
export class ModelCapabilityRegistryService {
  private readonly logger = new Logger(ModelCapabilityRegistryService.name);
  private snapshot: RegistrySnapshot | null = null;
  private inflight: Promise<RegistrySnapshot> | null = null;

  constructor(private readonly prisma: PrismaService) {}

  /** Loads (or reuses) the catalogue. Concurrent callers share one query. */
  async get(ttlMs = DEFAULT_TTL_MS): Promise<RegistrySnapshot> {
    if (this.snapshot && Date.now() - this.snapshot.loaded_at < ttlMs) return this.snapshot;
    if (this.inflight) return this.inflight;
    this.inflight = this.load()
      .then((snapshot) => {
        this.snapshot = snapshot;
        return snapshot;
      })
      .finally(() => {
        this.inflight = null;
      });
    return this.inflight;
  }

  /** Drops the cache. Called after a catalogue write, and by tests. */
  invalidate(): void {
    this.snapshot = null;
  }

  async refresh(): Promise<RegistrySnapshot> {
    this.invalidate();
    return this.get(0);
  }

  /**
   * The candidates for one (capability, data_class), in the order the resolver
   * should consider them.
   *
   * A rule's preferred model comes first, its fallback second. When no rule is
   * active the catalogue itself is ranked — that is what makes the registry
   * usable before anyone writes a policy, and it is why a missing rule degrades
   * to "best capable model" instead of "no model".
   */
  async candidatesFor(capability: AiCapability, dataClass: AiDataClass): Promise<ModelCandidate[]> {
    const snapshot = await this.get();
    const capable = snapshot.candidates.filter(
      (candidate) => candidate.capability === capability && candidate.support !== 'UNSUPPORTED',
    );

    const rule = snapshot.rules.find((entry) => entry.capability === capability && entry.data_class === dataClass);
    if (!rule) return capable.map((candidate) => ({ ...candidate, role: 'PREFERRED' as const, max_cost_per_call: null }));

    const ordered: ModelCandidate[] = [];
    const preferred = capable.find((candidate) => candidate.model_id === rule.preferred_model_id);
    if (preferred) ordered.push({ ...preferred, role: 'PREFERRED', max_cost_per_call: rule.max_cost_per_call });
    if (rule.fallback_model_id) {
      const fallback = capable.find((candidate) => candidate.model_id === rule.fallback_model_id);
      if (fallback) ordered.push({ ...fallback, role: 'FALLBACK', max_cost_per_call: rule.max_cost_per_call });
    }
    // Anything else capable is still a legal last resort; the resolver ranks it
    // below the rule's own chain because of the role tag.
    for (const candidate of capable) {
      if (!ordered.some((entry) => entry.model_id === candidate.model_id)) {
        ordered.push({ ...candidate, role: 'FALLBACK', max_cost_per_call: rule.max_cost_per_call });
      }
    }
    return ordered;
  }

  /** Every capability the catalogue can serve today — used by the settings view. */
  async capabilities(): Promise<AiCapability[]> {
    const snapshot = await this.get();
    const seen = new Set<AiCapability>();
    for (const candidate of snapshot.candidates) {
      if (candidate.support !== 'UNSUPPORTED' && candidate.model_enabled && candidate.provider_enabled) {
        seen.add(candidate.capability);
      }
    }
    return [...seen].sort();
  }

  private async load(): Promise<RegistrySnapshot> {
    const models = await this.prisma.$queryRaw<ModelRow[]>`
      SELECT m.id                AS model_id,
             m.code              AS model_code,
             m.status            AS model_status,
             m.is_enabled        AS model_enabled,
             m.context_window    AS context_window,
             c.max_input_tokens  AS max_input_tokens,
             m.cost_input_per_1k AS cost_input_per_1k,
             m.cost_output_per_1k AS cost_output_per_1k,
             p.id                AS provider_id,
             p.code              AS provider_code,
             p.kind              AS provider_kind,
             p.is_enabled        AS provider_enabled,
             c.capability        AS capability,
             c.support           AS support,
             c.quality_tier      AS quality_tier
        FROM ai_models m
        JOIN ai_providers p ON p.id = m.provider_id
        JOIN ai_model_capabilities c ON c.model_id = m.id`;

    const rules = await this.prisma.$queryRaw<RuleRow[]>`
      SELECT capability, data_class, preferred_model_id, fallback_model_id, max_cost_per_call
        FROM ai_routing_rules
       WHERE is_active`;

    const candidates: ModelCandidate[] = models.map((row) => ({
      model_id: row.model_id,
      model_code: row.model_code,
      provider_id: row.provider_id,
      provider_code: row.provider_code,
      provider_kind: row.provider_kind,
      provider_enabled: row.provider_enabled,
      model_enabled: row.model_enabled,
      model_status: row.model_status,
      capability: row.capability,
      support: row.support,
      quality_tier: row.quality_tier,
      max_input_tokens: row.max_input_tokens,
      context_window: row.context_window,
      cost_input_per_1k: num(row.cost_input_per_1k),
      cost_output_per_1k: num(row.cost_output_per_1k),
      role: 'PREFERRED',
      max_cost_per_call: null,
    }));

    const snapshot: RegistrySnapshot = {
      candidates,
      rules: rules.map((row) => ({
        capability: row.capability,
        data_class: row.data_class,
        preferred_model_id: row.preferred_model_id,
        fallback_model_id: row.fallback_model_id,
        max_cost_per_call: row.max_cost_per_call === null ? null : num(row.max_cost_per_call),
      })),
      loaded_at: Date.now(),
    };

    this.logger.log(
      `registry loaded: ${candidates.length} capability rows, ${snapshot.rules.length} active routing rules`,
    );
    return snapshot;
  }
}
