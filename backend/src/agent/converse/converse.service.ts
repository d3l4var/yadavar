import { Injectable, Logger } from '@nestjs/common';
import { ToolError, type ToolContext } from '../tool-contract';
import { AgentAskService, formatRead } from '../agent-ask.service';
import { AgentProposalsService } from '../agent-proposals.service';
import { AgentRunService } from '../agent-run.service';
import { ToolRouterService } from '../tool-router.service';
import { LlmGateService } from '../llm/llm-gate.service';
import { AgentConverseConsentService } from '../plans/agent-converse-consent.service';
import { AgentPlansService } from '../plans/agent-plans.service';
import { analyzeTurn, type TurnShape } from './turn-shape';
import type { ActivityShape } from '../activity/activity-shape';
import type { PlanBody, PlanStep } from '../plans/plan-contract';
import { planSummary } from '../plans/plan-builder';
import {
  buildComposePrompt,
  buildDecisionPrompt,
  ConverseDecisionSchema,
  sanitizeHistory,
  templateTurnAnswer,
  validateComposedAnswer,
  MAX_WRITES_PER_TURN,
  type CatalogueTool,
  type ConverseMode,
  type ConverseRequest,
  type ConverseStep,
} from './converse-contract';

/**
 * A4 — the converse turn: chat as THE interface.
 *
 * The order of attempts is the opposite of A3's, and that is the whole point of
 * this file. A3 asked the rule-based planner first and offered the provider only
 * a refusal to salvage, one tool at a time. A converse turn asks the provider
 * first — with the conversation, the whole tool catalogue and the clock — and
 * falls back to the A3 pipeline when the provider is off, unconsented, late or
 * unreadable. The deterministic path stops being the product and becomes the
 * safety net.
 *
 * What never changed:
 *   * a write is a proposal (or a PENDING plan), never an execution — the model
 *     decides *what to ask for*, the human decides *what happens*;
 *   * every call goes through the router, so scopes, validation and the ledger
 *     apply exactly as they do for a direct call;
 *   * the ledger records intents and tool calls, never the sentence.
 */

/** The whole turn (both provider calls + tool time) must fit the 10s API cap. */
const TURN_BUDGET_MS = Number(process.env.CONVERSE_TURN_BUDGET_MS ?? 8_000);
/** Below this the compose call cannot fit — the template answers instead. */
const MIN_COMPOSE_BUDGET_MS = 2_200;

export interface ConverseProposalView {
  id: string;
  tool: string;
  summary: string;
  expires_at: string;
}

export interface ConversePlanView {
  id: string;
  status: string;
  expires_at: string | null;
  steps: number;
  reads: number;
  writes: number;
}

export interface ConverseResponse {
  run_id: string;
  correlation_id: string;
  planner: string;
  mode: ConverseMode | 'FALLBACK';
  intent: string;
  answer: string;
  /** Converse — the shape of the question (one/many requests, continuation, companionship). */
  turn: TurnShape;
  citations: Array<{ type: 'task' | 'event' | 'note'; id: string; title: string }>;
  sources: Array<{ id: string; title: string; source_ref: string | null }>;
  answer_engine: 'llm' | 'template' | null;
  deterministic: boolean;
  /** The first write of the turn, for the A1-era UI contract. */
  proposal: ConverseProposalView | null;
  /** Every write the turn prepared. */
  proposals: ConverseProposalView[];
  /** Present only in PLAN mode: one batched approval with undo. */
  plan: ConversePlanView | null;
  tool_calls: Array<{ tool: string; reason: string; status: 'OK' | 'FAILED'; error: string | null }>;
  /** Activity details (fallback turns): the four details and the draft while one is missing. */
  activity?: ActivityShape | null;
  activity_draft?: ActivityShape | null;
}

@Injectable()
export class ConverseService {
  private readonly logger = new Logger(ConverseService.name);

  constructor(
    private readonly router: ToolRouterService,
    private readonly runs: AgentRunService,
    private readonly asker: AgentAskService,
    private readonly proposals: AgentProposalsService,
    private readonly llm: LlmGateService,
    private readonly converseConsent: AgentConverseConsentService,
    private readonly plans: AgentPlansService,
  ) {}

  async converse(
    user: { userId: string; scopes: string[] },
    request: ConverseRequest,
  ): Promise<ConverseResponse> {
    // No provider, or the user never consented: the turn IS the A3 turn. Same
    // planner, same templates, same refusals — nothing here may widen what a
    // non-consented user can reach.
    const activity = {
      draft: (request.activity_draft as ActivityShape | undefined) ?? undefined,
      utcOffsetMinutes: request.utc_offset_minutes,
    };
    if (!(await this.llm.configuredFor(user.userId)) || !(await this.llm.allowed(user.userId))) {
      return this.fallback(user, request.message, request.locale, request.context, request.history, activity);
    }

    const ctx = await this.runs.begin(user.userId, user.scopes, undefined, 'agent.converse');
    const startedAt = Date.now();

    try {
      const decision = await this.decide(user, request, startedAt);
      if (!decision) {
        await this.runs.finish(ctx.runId, 'COMPLETED');
        return this.fallback(user, request.message, request.locale, request.context, request.history, activity);
      }

      const response = await this.apply(user, request, decision, ctx, startedAt);
      await this.runs.finish(ctx.runId, 'COMPLETED');
      return response;
    } catch (error) {
      // The provider path is additive: any unexpected failure lands the user on
      // the same deterministic pipeline they had before this file existed.
      this.logger.warn(`converse turn failed, falling back: ${(error as Error).message}`);
      try {
        await this.runs.finish(ctx.runId, 'COMPLETED');
        return this.fallback(user, request.message, request.locale, request.context, request.history, activity);
      } catch (fallbackError) {
        await this.runs.finish(ctx.runId, 'FAILED');
        throw fallbackError;
      }
    }
  }

  /**
   * The A3 pipeline, wrapped in the A4 envelope. One place maps the ask
   * response into the converse shape, so the fallback cannot drift from the
   * contract the way four copies would.
   */
  private async fallback(
    user: { userId: string; scopes: string[] },
    message: string,
    locale?: 'fa' | 'en',
    context?: { last_entity?: { type: 'task' | 'note' | 'event'; id: string; title?: string } },
    history?: Array<{ role: 'user' | 'assistant'; text: string }>,
    activity?: { draft?: ActivityShape | null; utcOffsetMinutes?: number },
  ): Promise<ConverseResponse> {
    const ask = await this.asker.ask(user, message, locale, context, history, activity);
    const proposal = ask.proposal
      ? {
          id: ask.proposal.id,
          tool: ask.proposal.tool,
          summary: ask.proposal.summary,
          expires_at: new Date(ask.proposal.expires_at).toISOString(),
        }
      : null;
    return {
      run_id: ask.run_id,
      correlation_id: ask.correlation_id,
      planner: 'rule-based',
      mode: 'FALLBACK',
      intent: ask.intent,
      answer: ask.answer,
      turn: analyzeTurn(message, history ?? []),
      citations: ask.citations,
      sources: ask.sources,
      answer_engine: ask.answer_engine,
      deterministic: ask.deterministic,
      proposal,
      proposals: proposal ? [proposal] : [],
      plan: null,
      tool_calls: ask.tool_calls.map((call) => ({
        tool: call.tool,
        reason: call.reason,
        status: call.status === 'FAILED' ? ('FAILED' as const) : ('OK' as const),
        error: call.error,
      })),
      activity: ask.activity ?? null,
      activity_draft: ask.activity_draft ?? null,
    };
  }

  /** Call 1 — the decision. Returns null when the provider gave nothing usable. */
  private async decide(
    user: { userId: string; scopes: string[] },
    request: ConverseRequest,
    _startedAt: number,
  ) {
    const kinds = this.toolKinds(user.scopes);
    const catalogue: CatalogueTool[] = [...kinds.entries()].map(([name, kind]) => {
      const definition = [...this.router.list(user.scopes, kind)].find((tool) => tool.name === name)!;
      return { name, kind, description: definition.description, input_schema: definition.input_schema };
    });

    const prompt = buildDecisionPrompt(
      request.message,
      sanitizeHistory(request.history),
      catalogue,
      new Date(),
      request.context?.last_entity,
    );

    try {
      const answer = await this.llm.generateResponseFor(user.userId, { ...prompt, sources: [] }, {
        maxTokens: 320,
        temperature: 0.1,
      });
      const parsed: unknown = JSON.parse(answer.text);
      const validated = ConverseDecisionSchema.safeParse(parsed);
      if (!validated.success) {
        this.logger.warn(`converse decision failed validation: ${validated.error.issues.length} issue(s)`);
        return null;
      }
      return validated.data;
    } catch (error) {
      this.logger.warn(`converse decision unavailable: ${(error as Error).message}`);
      return null;
    }
  }

  /** The decision became a turn: reads run, writes become proposals or a plan. */
  private async apply(
    user: { userId: string; scopes: string[] },
    request: ConverseRequest,
    decision: { mode: ConverseMode; reply?: string; steps?: ConverseStep[] },
    ctx: ToolContext,
    startedAt: number,
  ): Promise<ConverseResponse> {
    const persian = request.locale ? request.locale === 'fa' : /[\u0600-\u06FF]/.test(request.message);
    const kinds = this.toolKinds(user.scopes);

    // --- ANSWER / CLARIFY: the model's own words, validated then shown ---------
    if (decision.mode === 'ANSWER' || decision.mode === 'CLARIFY') {
      const reply = validateComposedAnswer(decision.reply);
      if (reply) {
        return {
          run_id: ctx.runId,
          correlation_id: ctx.correlationId,
          planner: 'llm-orchestrated',
          mode: decision.mode,
          intent: decision.mode,
          answer: reply,
          turn: analyzeTurn(request.message, request.history ?? []),
          citations: [],
          sources: [],
          answer_engine: 'llm',
          deterministic: false,
          proposal: null,
          proposals: [],
          plan: null,
          tool_calls: [],
        };
      }
      // An unusable reply is a fallback, not an empty answer.
      return this.fallback(user, request.message, request.locale, request.context, request.history);
    }

    // --- TOOLS / PLAN: the step list is filtered, then executed ----------------
    const validated = (decision.steps ?? []).filter((step) => kinds.has(step.tool));
    // Only unknown tools are "dropped"; a list over the per-turn cap is truncated.
    const dropped = (decision.steps ?? []).length - validated.length;
    const known = validated.slice(0, 5);
    const reads = known.filter((step) => kinds.get(step.tool) === 'read');
    const allWrites = known.filter((step) => kinds.get(step.tool) === 'write');

    const planWanted = decision.mode === 'PLAN' && allWrites.length >= 1;
    const planAllowed = planWanted ? await this.converseConsent.hasConsent(user.userId) : false;

    // Reads run through the router like every other caller.
    const readResults: Array<{ tool: string; data: unknown; error?: string }> = [];
    const toolCalls: ConverseResponse['tool_calls'] = [];
    for (const step of reads) {
      try {
        const result = await this.router.invoke(step.tool, step.input ?? {}, ctx);
        readResults.push({ tool: step.tool, data: result.data });
        toolCalls.push({ tool: step.tool, reason: step.why ?? 'خواندن برای پاسخ', status: 'OK', error: null });
      } catch (error) {
        const code = error instanceof ToolError ? error.code : 'TOOL_FAILED';
        readResults.push({ tool: step.tool, data: null, error: code });
        toolCalls.push({ tool: step.tool, reason: step.why ?? 'خواندن برای پاسخ', status: 'FAILED', error: code });
      }
    }

    // --- PLAN: one batched approval with undo, via the AX machinery -----------
    // When the plan is stored, the writes live ONLY there: approving the plan
    // executes every step, so per-item proposals would double-create. The
    // proposals below are the fallback path, not an addition.
    let plan: ConversePlanView | null = null;
    if (planWanted && planAllowed) {
      try {
        const planBody = this.toPlanBody(known, kinds);
        const stored = await this.plans.storeAuthored(user.userId, {
          message: request.message,
          plan: planBody,
          model: await this.llm.modelFor(user.userId),
        });
        plan = {
          id: stored.id,
          status: 'PENDING',
          expires_at: stored.expires_at,
          steps: planBody.steps.length,
          reads: reads.length,
          writes: allWrites.length,
        };
        for (const step of allWrites) {
          toolCalls.push({ tool: step.tool, reason: step.why ?? 'گامی از برنامه', status: 'OK', error: null });
        }
      } catch (error) {
        this.logger.warn(`plan storage failed, falling back to proposals: ${(error as Error).message}`);
      }
    }

    // Writes are proposals: the input the model produced is validated by the
    // registry when the proposal is built, so a bad shape is a refusal here.
    const proposalViews: ConverseProposalView[] = [];
    if (!plan) {
      const writes = allWrites.slice(0, MAX_WRITES_PER_TURN);
      for (const step of writes) {
        try {
          const created = await this.proposals.propose(user.userId, user.scopes, step.tool, step.input ?? {});
          const view = {
            id: created.id,
            tool: created.tool,
            summary: created.summary,
            expires_at: new Date(created.expires_at).toISOString(),
          };
          proposalViews.push(view);
          toolCalls.push({ tool: step.tool, reason: step.why ?? 'پیشنهاد تغییر', status: 'OK', error: null });
        } catch (error) {
          const code = error instanceof ToolError ? error.code : 'TOOL_FAILED';
          toolCalls.push({ tool: step.tool, reason: step.why ?? 'پیشنهاد تغییر', status: 'FAILED', error: code });
        }
      }
    }

    // --- The sentence: composed from real results when there is time ----------
    const readSummaries: string[] = [];
    const citations: ConverseResponse['citations'] = [];
    for (const result of readResults) {
      if (result.error) continue;
      const formatted = formatRead(result.tool, result.data, persian);
      readSummaries.push(formatted.answer);
      citations.push(...formatted.citations);
    }

    let answer: string;
    let engine: 'llm' | 'template' | null;
    if (readSummaries.length > 0) {
      const remaining = TURN_BUDGET_MS - (Date.now() - startedAt);
      if (remaining >= MIN_COMPOSE_BUDGET_MS) {
        try {
          const prompt = buildComposePrompt(request.message, readResults.filter((entry) => !entry.error), persian);
          const composed = await this.llm.generateResponseFor(user.userId, { ...prompt, sources: [] }, {
            maxTokens: 220,
            temperature: 0.3,
          });
          const validated = validateComposedAnswer(composed.text);
          if (validated) {
            answer = validated;
            engine = 'llm';
          } else {
            answer = templateTurnAnswer(readSummaries, proposalViews, persian);
            engine = 'template';
          }
        } catch {
          answer = templateTurnAnswer(readSummaries, proposalViews, persian);
          engine = 'template';
        }
      } else {
        answer = templateTurnAnswer(readSummaries, proposalViews, persian);
        engine = 'template';
      }
    } else {
      answer = templateTurnAnswer(readSummaries, proposalViews, persian);
      engine = proposalViews.length > 0 ? 'template' : 'llm';
    }

    // A batched plan supersedes per-item proposals in the answer: approving the
    // plan executes every step; the individual proposals stay approvable too.
    if (plan) {
      const note = persian
        ? `این درخواست را به یک برنامهٔ ${plan.steps} مرحله‌ای تبدیل کردم — با یک تأیید اجرا و با یک undo برمی‌گردد.`
        : `Turned this into a ${plan.steps}-step plan — one approval runs it, one undo reverts it.`;
      answer = `${planSummary({ steps: planBodySteps(known, kinds) }, persian)}\n${note}`;
      engine = 'template';
    } else if (planWanted && !planAllowed) {
      const note = persian
        ? 'برای تأیید دسته‌ای چندمرحله‌ای، اجازهٔ «برنامهٔ گفت‌وگویی» را در تنظیمات فعال کن؛ فعلاً هر تغییر جداگانه آمادهٔ تأیید است.'
        : 'Enable the conversational-plan consent in Settings for batched multi-step approvals; each change is a separate proposal for now.';
      answer = `${answer}\n${note}`;
    }

    return {
      run_id: ctx.runId,
      correlation_id: ctx.correlationId,
      planner: 'llm-orchestrated',
      mode: plan ? 'PLAN' : planWanted ? 'TOOLS' : decision.mode,
      intent: plan ? 'MULTI_STEP_PLAN' : decision.mode,
      answer: dropped > 0 ? `${answer}\n(${persian ? `${dropped} گام ناشناخته نادیده گرفته شد.` : `${dropped} unknown step(s) skipped.`})` : answer,
      turn: analyzeTurn(request.message, request.history ?? []),
      citations,
      sources: [],
      answer_engine: engine,
      deterministic: engine !== 'llm',
      proposal: proposalViews[0] ?? null,
      proposals: proposalViews,
      plan,
      tool_calls: toolCalls,
    };
  }

  /** name → kind for every tool this caller may see, reads and writes. */
  private toolKinds(scopes: string[]): Map<string, 'read' | 'write'> {
    const kinds = new Map<string, 'read' | 'write'>();
    for (const kind of ['read', 'write'] as const) {
      for (const tool of this.router.list(scopes, kind)) kinds.set(tool.name, kind);
    }
    return kinds;
  }

  /** Converse steps → the PlanBody the plans table stores and the executor runs. */
  private toPlanBody(steps: ConverseStep[], kinds: ReadonlyMap<string, 'read' | 'write'>): PlanBody {
    return { steps: planBodySteps(steps, kinds) };
  }
}

/** A plan step needs the AX-1 shape: kind, input_shape, why, needs_data. */
function planBodySteps(steps: ConverseStep[], kinds: ReadonlyMap<string, 'read' | 'write'>): PlanStep[] {
  return steps.map((step) => {
    const kind = kinds.get(step.tool) ?? 'read';
    const input = step.input ?? {};
    return {
      tool: step.tool,
      input_shape: Object.fromEntries(Object.keys(input).map((key) => [key, typeof input[key]])),
      input,
      why: step.why && step.why.length >= 2 ? step.why.slice(0, 300) : 'گامی از درخواست تو',
      kind: kind as 'read' | 'write',
      needs_data: true,
    };
  });
}
