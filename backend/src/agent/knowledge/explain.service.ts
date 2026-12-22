/**
 * KAP-6 — "why did this one come first?", in prose.
 *
 * The ranking engine already explains itself with reason codes and component values,
 * and the UI translates those codes. What it cannot do is *connect* them: "due soon"
 * plus "capacity is nearly full" is a story about time blindness, and the knowledge
 * base is where that story is written down.
 *
 * Three boundaries hold this together:
 *
 *   1. **No title, no notes, no ids leave the server.** The prompt carries reason
 *      codes, component values and the free-capacity number — nothing a person wrote.
 *   2. **The model explains; it does not decide.** The rank and the reasons are the
 *      engine's; the prose only frames them. A model that contradicts them is not
 *      given the authority to change what the card shows.
 *   3. **No prose without a provider.** When the gate is closed or the call fails,
 *      `answer` is null and the UI keeps its reason chips — inventing a sentence here
 *      would be worse than saying nothing.
 */

import { Injectable, Logger } from '@nestjs/common';
import { AppError } from '../../common/http/app-error';
import { RankingService } from '../../ranking/ranking.service';
import { LlmGateService } from '../llm/llm-gate.service';
import { KnowledgeRetriever } from './retriever.service';
import { KnowledgeUsageService } from './knowledge-usage.service';
import { buildExplainPrompt } from './prompt-builder';
import { validateResponse } from './validator';
import type { RetrievedEntry } from './retriever-logic';

export interface ExplainResult {
  /** The explanation, or null when no provider answered. */
  answer: string | null;
  /** KB entries that informed it. */
  sources: Array<{ id: string; title: string; source_ref: string | null }>;
  engine: 'llm' | 'template';
  model: string | null;
  /** Why there is no prose, when there is none. */
  fallback_reason?: string;
  /** The engine's own answer to the question, always present. */
  reasons: string[];
  rank: number;
}

@Injectable()
export class ExplainService {
  private readonly logger = new Logger(ExplainService.name);

  constructor(
    private readonly ranking: RankingService,
    private readonly retriever: KnowledgeRetriever,
    private readonly llmGate: LlmGateService,
    private readonly usage: KnowledgeUsageService,
  ) {}

  async explain(params: {
    userId: string;
    runId?: string | null;
    taskId: string;
    persian: boolean;
  }): Promise<ExplainResult> {
    const { userId, taskId, persian } = params;

    const { ranked, meta } = await this.ranking.rank(userId);
    const scored = ranked.ready.find((item) => item.task_id === taskId);
    if (!scored) {
      // Not among the ready work: either it is not the user's, or it is blocked or
      // done. Both are the same answer from here — do not confirm which.
      throw AppError.notFound('ReadyTask', taskId);
    }

    const base = { reasons: scored.reasons, rank: scored.rank };

    if (!(await this.llmGate.configuredFor(userId))) {
      return this.withoutProse(base, 'PROVIDER_NOT_CONFIGURED', userId, params.runId);
    }
    if (!(await this.llmGate.allowed(userId))) {
      return this.withoutProse(base, 'NO_CONSENT', userId, params.runId);
    }

    let knowledge: RetrievedEntry[] = [];
    try {
      knowledge = await this.retriever.retrieve({
        intent: 'PLAN',
        language: persian ? 'fa' : 'en',
        limit: 2,
      });
    } catch (error) {
      this.logger.debug(`explain KB retrieval failed: ${(error as Error).message}`);
    }

    const prompt = buildExplainPrompt(
      {
        reasons: scored.reasons,
        components: Object.entries(scored.components).map(([key, component]) => ({
          key,
          state: component.state,
          value: component.state === 'known' ? component.value : null,
        })),
        capacity: {
          time_minutes: meta?.capacity?.time_minutes ?? null,
          source: meta?.capacity?.source ?? null,
        },
        rank: scored.rank,
        knowledge,
      },
      persian,
    );

    let text: string;
    let model: string;
    let tokensUsed: number | null = null;
    try {
      const response = await this.llmGate.generateResponseFor(userId, prompt);
      text = response.text;
      model = response.model;
      tokensUsed = response.tokensUsed;
    } catch (error) {
      this.logger.warn(`explain LLM call failed: ${(error as Error).message}`);
      const reason = LlmGateService.isLlmError(error) ? error.code : 'LLM_CALL_FAILED';
      return this.withoutProse(base, reason, userId, params.runId);
    }

    const check = validateResponse(text);
    if (!check.valid) {
      this.logger.warn(`explain response rejected: ${check.reason}`);
      return this.withoutProse(base, check.reason ?? 'INVALID_RESPONSE', userId, params.runId);
    }

    await this.usage.record({
      userId,
      runId: params.runId ?? null,
      entryIds: prompt.sources.map((source) => source.id),
      intent: 'PLAN',
      provider: model,
      tokensUsed,
      accepted: true,
    });

    return {
      answer: text.trim(),
      sources: prompt.sources,
      engine: 'llm',
      model,
      ...base,
    };
  }

  private async withoutProse(
    base: { reasons: string[]; rank: number },
    reason: string,
    userId: string,
    runId?: string | null,
  ): Promise<ExplainResult> {
    await this.usage.record({
      userId,
      runId: runId ?? null,
      entryIds: [],
      intent: 'PLAN',
      accepted: false,
      rejectionReason: reason,
    });
    return { answer: null, sources: [], engine: 'template', model: null, fallback_reason: reason, ...base };
  }
}
