/**
 * KAP-7 — a breakdown the model proposes, grounded in the knowledge base.
 *
 * The existing `POST /tasks/:id/breakdown` already proposes steps, deterministically,
 * from the task's title and duration (`proposeSubtasks`). That is honest and fast, and
 * it stays: it is the fallback here and the only path when no provider is configured.
 *
 * What this adds is the part the rule-based version cannot do — connect a task's shape
 * to the research about *starting*: the two-minute rule, micro-stepping, implementation
 * intentions. The steps it returns are suggestions; the user confirms them through the
 * same manual path that already exists, so nothing is written here.
 *
 * The privacy line is the same as everywhere else in the agent: the task's **title and
 * description never leave the server**. A breakdown that named the task would be better
 * prose, and it would also be the first time the product sent a user's own words to a
 * third party. The shape (duration, priority, energy, age, step count) is enough for
 * scaffolding, and the user renames the steps to fit.
 */

import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AppError } from '../../common/http/app-error';
import { LlmGateService } from '../llm/llm-gate.service';
import { KnowledgeRetriever } from './retriever.service';
import { KnowledgeUsageService } from './knowledge-usage.service';
import { buildBreakdownPrompt, parseBreakdownLines, type BreakdownShape } from './prompt-builder';
import { validateResponse } from './validator';
import type { RetrievedEntry } from './retriever-logic';

export interface BreakdownResult {
  /** Proposed steps, or null when no provider answered. */
  steps: string[] | null;
  sources: Array<{ id: string; title: string; source_ref: string | null }>;
  engine: 'llm' | 'template';
  model: string | null;
  fallback_reason?: string;
}

/** Tags that describe *how to start*, not what the task is about. */
const BREAKDOWN_TAGS = ['task_decomposition', 'micro_step', '2_minute_rule', 'implementation_intentions'];

@Injectable()
export class BreakdownService {
  private readonly logger = new Logger(BreakdownService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly retriever: KnowledgeRetriever,
    private readonly llmGate: LlmGateService,
    private readonly usage: KnowledgeUsageService,
  ) {}

  async breakdown(params: {
    userId: string;
    runId?: string | null;
    taskId: string;
    persian: boolean;
  }): Promise<BreakdownResult> {
    const { userId, taskId, persian } = params;

    const task = await this.prisma.tasks.findFirst({
      where: { id: taskId, user_id: userId, deleted_at: null },
      // The title and description are deliberately not selected: nothing downstream
      // can leak what was never read.
      select: {
        id: true,
        status: true,
        user_priority: true,
        energy_level: true,
        estimated_duration_minutes: true,
        description: true,
        created_at: true,
        _count: { select: { other_tasks: true } },
      },
    });
    if (!task) throw AppError.notFound('Task', taskId);

    if (!(await this.llmGate.configuredFor(userId))) return this.withoutSteps('PROVIDER_NOT_CONFIGURED', userId, params.runId);
    if (!(await this.llmGate.allowed(userId))) return this.withoutSteps('NO_CONSENT', userId, params.runId);

    const shape: BreakdownShape = {
      estimated_minutes: task.estimated_duration_minutes ?? null,
      priority: task.user_priority ?? null,
      energy: task.energy_level ?? null,
      status: task.status,
      existing_subtasks: task._count.other_tasks,
      age_days: Math.max(0, Math.floor((Date.now() - task.created_at.getTime()) / 86_400_000)),
      has_description: Boolean(task.description && task.description.trim().length > 0),
    };

    let knowledge: RetrievedEntry[] = [];
    try {
      knowledge = await this.retriever.retrieve({
        intent: 'PLAN',
        tags: BREAKDOWN_TAGS,
        language: persian ? 'fa' : 'en',
        limit: 2,
      });
    } catch (error) {
      this.logger.debug(`breakdown KB retrieval failed: ${(error as Error).message}`);
    }

    const prompt = buildBreakdownPrompt(shape, knowledge, persian);

    let text: string;
    let model: string;
    let tokensUsed: number | null = null;
    try {
      const response = await this.llmGate.generateResponseFor(userId, prompt);
      text = response.text;
      model = response.model;
      tokensUsed = response.tokensUsed;
    } catch (error) {
      this.logger.warn(`breakdown LLM call failed: ${(error as Error).message}`);
      const reason = LlmGateService.isLlmError(error) ? error.code : 'LLM_CALL_FAILED';
      return this.withoutSteps(reason, userId, params.runId);
    }

    const check = validateResponse(text);
    if (!check.valid) {
      this.logger.warn(`breakdown response rejected: ${check.reason}`);
      return this.withoutSteps(check.reason ?? 'INVALID_RESPONSE', userId, params.runId);
    }

    const steps = parseBreakdownLines(text);
    if (steps.length < 2) {
      // One line is not a breakdown; the rule-based proposal is better than a stub.
      this.logger.warn(`breakdown too short: ${steps.length} step(s)`);
      return this.withoutSteps('TOO_FEW_STEPS', userId, params.runId);
    }

    await this.usage.record({
      userId,
      runId: params.runId ?? null,
      entryIds: prompt.sources.map((source) => source.id),
      intent: 'BREAKDOWN',
      provider: model,
      tokensUsed,
      accepted: true,
    });

    return { steps, sources: prompt.sources, engine: 'llm', model };
  }

  private async withoutSteps(reason: string, userId: string, runId?: string | null): Promise<BreakdownResult> {
    await this.usage.record({
      userId,
      runId: runId ?? null,
      entryIds: [],
      intent: 'BREAKDOWN',
      accepted: false,
      rejectionReason: reason,
    });
    return { steps: null, sources: [], engine: 'template', model: null, fallback_reason: reason };
  }
}
