import { Injectable } from '@nestjs/common';
import { AgentRunService } from './agent-run.service';
import { ToolRouterService } from './tool-router.service';
import { ToolError } from './tool-contract';
import { RuleBasedPlanner, type Planner } from './planner';
import { AgentProposalsService } from './agent-proposals.service';

/**
 * A1 — one agent turn.
 *
 * The order is the same as the router's, one level up:
 *
 *   1. the planner decides which tools a question needs (bounded to four — a
 *      question that needs more than four reads is not a question, it is a report),
 *   2. the router runs them, so scopes, input validation and the ledger apply
 *      exactly as they do for a direct call,
 *   3. a tool failure is *reported*, not swallowed: the answer is built from what
 *      succeeded and the response says what could not be read. An answer that
 *      quietly omits half the data is worse than one that admits it.
 *
 * There is no write path here. A1 cannot create, move or delete anything — the
 * router would refuse it, and the planner never plans it.
 */

export const MAX_CALLS_PER_TURN = 4;

const MAX_QUESTION = 500;

@Injectable()
export class AgentAskService {
  private readonly planner: Planner = new RuleBasedPlanner();

  constructor(
    private readonly router: ToolRouterService,
    private readonly runs: AgentRunService,
    private readonly proposals: AgentProposalsService,
  ) {}

  async ask(user: { userId: string; scopes: string[] }, question: string, locale?: 'fa' | 'en') {
    const trimmed = (question ?? '').trim().slice(0, MAX_QUESTION);
    const now = new Date();
    const plan = this.planner.plan(trimmed, now);

    const ctx = await this.runs.begin(user.userId, user.scopes, undefined, `ask: ${trimmed.slice(0, 120)}`);

    const results: Array<{ tool: string; data: unknown; error?: string }> = [];
    const calls = plan.calls.slice(0, MAX_CALLS_PER_TURN);

    for (const call of calls) {
      try {
        const result = await this.router.invoke(call.tool, call.input, ctx);
        results.push({ tool: call.tool, data: result.data });
      } catch (error) {
        // A refusal (scope, unknown tool) is recorded by the router; a failure is
        // surfaced in the answer instead of aborting the turn.
        const code = error instanceof ToolError ? error.code : 'TOOL_FAILED';
        results.push({ tool: call.tool, data: null, error: code });
      }
    }

    // A2 — a suggested write becomes a proposal, never an execution. The planner can
    // only *ask*; the proposal is what the user decides on.
    let proposal: { id: string; summary: string; expires_at: Date; tool: string } | null = null;
    if (plan.proposal) {
      try {
        const created = await this.proposals.propose(user.userId, user.scopes, plan.proposal.tool, plan.proposal.input);
        proposal = { id: created.id, summary: created.summary, expires_at: created.expires_at, tool: created.tool };
      } catch (error) {
        const code = error instanceof ToolError ? error.code : 'TOOL_FAILED';
        results.push({ tool: plan.proposal.tool, data: null, error: code });
      }
    }

    const answer = this.planner.answer({ question: trimmed, plan, results, now, locale });
    const text = proposal
      ? `${answer.answer}\n\n${locale === 'en' ? 'Proposed' : 'پیشنهاد'}: ${proposal.summary}`
      : answer.answer;
    await this.runs.finish(ctx.runId, 'COMPLETED');

    return {
      run_id: ctx.runId,
      correlation_id: ctx.correlationId,
      planner: this.planner.name,
      intent: plan.intent,
      answer: text,
      citations: answer.citations,
      deterministic: answer.deterministic,
      /** What the agent read, so the UI can show it rather than ask for trust. */
      /** Present only when the planner suggested a write; nothing has changed yet. */
      proposal,
      tool_calls: calls.map((call, index) => ({
        tool: call.tool,
        reason: call.reason,
        status: results[index]?.error ? 'FAILED' : 'OK',
        error: results[index]?.error ?? null,
      })),
    };
  }
}