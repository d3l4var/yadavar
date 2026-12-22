/**
 * AX-2/AX-3 — Plan Execution Service (ADR-A01 §4.3)
 *
 * Handles approve, reject, execute, and undo — the state transitions that
 * turn a PENDING plan into action (and back).
 *
 * AX-2: approve (read → invoke, write → propose), reject
 * AX-3: approve (read → invoke, write → batched: create proposal + auto-approve),
 *        undo (reverse write steps), undo_token generation
 * A3.2: undo also restores update steps — the action carries the full
 *        restore payload (undo_input), the service never re-derives it.
 *
 * Kept separate from agent-plans.service.ts (CRUD) so each service stays small.
 */
import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../common/prisma/prisma.service';
import { ToolRouterService } from '../tool-router.service';
import { ModelResolverService } from '../../ai/registry/resolver.service';
import { AgentRunService } from '../agent-run.service';
import { AgentProposalsService } from '../agent-proposals.service';
import { AppError } from '../../common/http/app-error';
import {
  type PlanBody,
} from './plan-contract';
import {
  selectSteps,
  classifyExecution,
  executionAnswer,
  validateStepIndices,
  type StepResult,
  type ExecutionResult,
} from './plan-executor';
import {
  computeUndoActions,
  undoAnswer,
  buildUndoInput,
} from './plan-undo';
import {
  shouldGenerateUndoToken,
  generateUndoToken,
  classifyUndo,
  type UndoResult,
} from './batched-approval';

/** A5 — scheduling window: at least a minute ahead, at most a month, TTL stretched past the due time. */
const MIN_SCHEDULE_LEAD_MS = 60_000;
const MAX_SCHEDULE_DAYS = 30;
const SCHEDULE_TTL_BUFFER_MS = 60 * 60_000;

const ALL_SCOPES = [
  'tasks.read', 'tasks.write',
  'calendar.read', 'calendar.write',
  'notes.read', 'notes.write',
  'planning.read', 'planning.write',
];

@Injectable()
export class PlanExecutionService {
  private readonly logger = new Logger(PlanExecutionService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly router: ToolRouterService,
    private readonly runs: AgentRunService,
    private readonly proposals: AgentProposalsService,
    private readonly resolver: ModelResolverService,
  ) {}

  /**
   * Approve a plan and execute its steps.
   *
   * AX-3: write steps now execute directly (create proposal → auto-approve),
   * instead of leaving them as PROPOSED. The plan approval IS the authorization.
   * An undo_token is generated if at least one write step succeeded.
   */
  async approve(
    userId: string,
    planId: string,
    stepIndices?: number[],
  ): Promise<ExecutionResult & { undo_token: string | null }> {
    // --- 1. Load the plan (owner-scoped) -------------------------------------
    const plan = await this.loadPlan(userId, planId);
    if (!plan) throw AppError.notFound('Plan');

    // --- 2. Validate step_indices -------------------------------------------
    if (stepIndices !== undefined) {
      const error = validateStepIndices(plan.body, stepIndices);
      if (error) throw AppError.validation(error);
    }

    // --- 3. Atomic claim PENDING → EXECUTING ---------------------------------
    const now = new Date();
    const claimed = await this.prisma.$executeRaw`
      UPDATE agent_plans
      SET status = 'EXECUTING', approved_at = ${now}, updated_at = ${now},
          approved_steps = ${stepIndices ?? Array.from({ length: plan.body.steps.length }, (_, i) => i)}::int[]
      WHERE id = ${planId}::uuid
        AND user_id = ${userId}::uuid
        AND status IN ('PENDING', 'SCHEDULED')
        AND expires_at > ${now}
    `;

    if (claimed === 0) {
      const current = await this.loadPlan(userId, planId);
      if (!current) throw AppError.notFound('Plan');
      if (
        current.status === 'EXPIRED' ||
        ((current.status === 'PENDING' || current.status === 'SCHEDULED') && new Date(current.expires_at) <= now)
      ) {
        throw AppError.conflictTime('Plan expired', { status: 'EXPIRED' });
      }
      throw AppError.conflictTime(`Plan is ${current.status.toLowerCase()}`, { status: current.status });
    }

    // --- 4. Select and execute steps ----------------------------------------
    const actions = selectSteps(plan.body, stepIndices);
    const ctx = await this.runs.begin(userId, ALL_SCOPES, undefined, `execute plan ${planId}`);

    const results: StepResult[] = [];
    for (const action of actions) {
      const stepResult = await this.executeStep(userId, action, ctx);
      results.push(stepResult);
    }

    await this.runs.finish(ctx.runId, results.some((r) => r.status === 'FAILED') ? 'FAILED' : 'COMPLETED');

    // --- 5. Classify, generate undo_token, update plan ------------------------
    const status = classifyExecution(results);
    const undoToken = shouldGenerateUndoToken(results) ? generateUndoToken() : null;
    const completedAt = new Date();

    await this.prisma.$executeRaw`
      UPDATE agent_plans
      SET status = ${status}::agent_plan_status,
          completed_at = ${completedAt},
          updated_at = ${completedAt},
          undo_token = ${undoToken}::uuid,
          execution_result = ${JSON.stringify(results)}::jsonb
      WHERE id = ${planId}::uuid AND user_id = ${userId}::uuid
    `;

    return {
      plan_id: planId,
      status,
      steps: results,
      final_answer: executionAnswer(results, true),
      undo_token: undoToken,
    };
  }

  /**
   * Reject a plan. Atomic claim PENDING → REJECTED.
   */
  async reject(userId: string, planId: string): Promise<{ id: string; status: string }> {
    const now = new Date();
    const claimed = await this.prisma.$executeRaw`
      UPDATE agent_plans
      SET status = 'REJECTED', approved_at = ${now}, updated_at = ${now}
      WHERE id = ${planId}::uuid
        AND user_id = ${userId}::uuid
        AND status IN ('PENDING', 'SCHEDULED')
        AND expires_at > ${now}
    `;

    if (claimed === 0) {
      const current = await this.loadPlan(userId, planId);
      if (!current) throw AppError.notFound('Plan');
      if ((current.status === 'PENDING' || current.status === 'SCHEDULED') && new Date(current.expires_at) <= now) {
        throw AppError.conflictTime('Plan expired', { status: 'EXPIRED' });
      }
      throw AppError.conflictTime(`Plan is ${current.status.toLowerCase()}`, { status: current.status });
    }

    return { id: planId, status: 'REJECTED' };
  }

  /**
   * A5.3/A5.4 — schedule an approved plan to run later.
   *
   * The user's approve click is the authorization; the clock is only the trigger.
   * Needs the BACKGROUND_EXECUTION capability (decision 3), moves the plan to
   * SCHEDULED with `scheduled_for`, and stretches the TTL past the schedule so a
   * plan made for tomorrow is not swept at the 30-minute mark.
   */
  async schedule(
    userId: string,
    planId: string,
    scheduledForIso: string,
  ): Promise<{ id: string; status: string; scheduled_for: string }> {
    const when = new Date(scheduledForIso);
    if (Number.isNaN(when.getTime())) throw AppError.validation('scheduled_for must be an ISO date-time');
    const now = new Date();
    if (when.getTime() < now.getTime() + MIN_SCHEDULE_LEAD_MS) {
      throw AppError.validation('scheduled_for must be at least a minute in the future');
    }
    if (when.getTime() > now.getTime() + MAX_SCHEDULE_DAYS * 86_400_000) {
      throw AppError.validation(`scheduled_for cannot be more than ${MAX_SCHEDULE_DAYS} days ahead`);
    }

    await this.assertBackgroundCapability(userId);

    const expiresAt = new Date(when.getTime() + SCHEDULE_TTL_BUFFER_MS);
    const claimed = await this.prisma.$executeRaw`
      UPDATE agent_plans
      SET status = 'SCHEDULED',
          scheduled_for = ${when},
          expires_at = GREATEST(expires_at, ${expiresAt}),
          updated_at = ${now}
      WHERE id = ${planId}::uuid
        AND user_id = ${userId}::uuid
        AND status = 'PENDING'
        AND expires_at > ${now}
    `;

    if (claimed === 0) {
      const current = await this.loadPlan(userId, planId);
      if (!current) throw AppError.notFound('Plan');
      if (current.status === 'PENDING' && new Date(current.expires_at) <= now) {
        throw AppError.conflictTime('Plan expired', { status: 'EXPIRED' });
      }
      throw AppError.conflictTime(`Plan is ${current.status.toLowerCase()}`, { status: current.status });
    }

    return { id: planId, status: 'SCHEDULED', scheduled_for: when.toISOString() };
  }

  /**
   * A5 tick — execute the plans whose scheduled_for has come.
   *
   * Entitlement is re-checked at run time (it can be revoked between scheduling
   * and the clock) and approve() is reused so the claim, execution and undo token
   * are exactly what a click would produce.
   */
  async runDueScheduled(now: Date = new Date()): Promise<{ due: number; executed: number; skipped: number; failed: number }> {
    const rows = await this.prisma.$queryRaw<Array<{ id: string; user_id: string }>>`
      SELECT id::text AS id, user_id::text AS user_id
      FROM agent_plans
      WHERE status = 'SCHEDULED'
        AND scheduled_for IS NOT NULL
        AND scheduled_for <= ${now}
        AND expires_at > ${now}
      ORDER BY scheduled_for ASC
      LIMIT 25
    `;

    let executed = 0;
    let skipped = 0;
    let failed = 0;
    for (const row of rows) {
      if (!(await this.hasBackgroundCapability(row.user_id))) {
        skipped += 1;
        continue;
      }
      try {
        await this.approve(row.user_id, row.id);
        executed += 1;
      } catch (error) {
        failed += 1;
        this.logger.warn(`scheduled plan ${row.id.slice(0, 8)} did not run: ${(error as Error).message}`);
      }
    }
    return { due: rows.length, executed, skipped, failed };
  }

  /** A5 decision 3 — background execution is its own capability, resolved from ai_entitlements. */
  private async hasBackgroundCapability(userId: string): Promise<boolean> {
    try {
      const facts = await this.resolver.entitlementFor(userId);
      return facts.allowed_capabilities.includes('BACKGROUND_EXECUTION');
    } catch {
      return false;
    }
  }

  private async assertBackgroundCapability(userId: string): Promise<void> {
    const facts = await this.resolver.entitlementFor(userId).catch(() => null);
    if (facts?.allowed_capabilities.includes('BACKGROUND_EXECUTION')) return;
    throw new AppError('ENTITLEMENT_REQUIRED', 'Scheduled execution needs the background-execution capability', 403, {
      capability: 'BACKGROUND_EXECUTION',
      plan_code: facts?.plan_code ?? null,
    });
  }

  /**
   * AX-3 — Undo a plan. Reverses write steps in reverse order.
   *
   * The user sends the undo_token (from the approve response). The plan
   * must be in COMPLETED or PARTIAL state. Read steps are not undone
   * (nothing was created). Create steps are reversed by calling the matching
   * delete tool on the created resource's id; update steps are reversed by
   * re-applying the previous values the tool recorded in its result (A3.2).
   */
  async undo(userId: string, planId: string, undoToken: string): Promise<UndoResult> {
    // --- 1. Load the plan (owner-scoped) -------------------------------------
    const plan = await this.loadPlanWithResult(userId, planId);
    if (!plan) throw AppError.notFound('Plan');

    // --- 2. Validate state: must be COMPLETED or PARTIAL ---------------------
    if (plan.status !== 'COMPLETED' && plan.status !== 'PARTIAL') {
      throw AppError.conflictTime(`Plan is ${plan.status.toLowerCase()}, cannot undo`, { status: plan.status });
    }

    // --- 3. Validate undo_token --------------------------------------------
    if (!plan.undo_token || plan.undo_token !== undoToken) {
      throw AppError.validation('Invalid undo token');
    }

    // --- 4. Atomic claim: one undo per token, before any delete runs ---------
    // The token is single-use and the claim is conditional, so two concurrent
    // undo requests cannot both delete the same resources.
    const now = new Date();
    const claimed = await this.prisma.$executeRaw`
      UPDATE agent_plans
      SET status = 'UNDONE', undo_token = NULL, updated_at = ${now}
      WHERE id = ${planId}::uuid AND user_id = ${userId}::uuid
        AND status IN ('COMPLETED', 'PARTIAL')
        AND undo_token = ${undoToken}::uuid
    `;
    if (claimed === 0) {
      throw AppError.conflictTime('Plan undo already claimed or already undone', { status: plan.status });
    }

    // --- 5. Compute undo actions (reverse order) ---------------------------
    const undoActions = computeUndoActions(plan.executionResult);

    // --- 6. Execute undo steps ----------------------------------------------
    const ctx = await this.runs.begin(userId, ALL_SCOPES, undefined, `undo plan ${planId}`);
    const undoSteps: { index: number; tool: string; status: 'OK' | 'FAILED'; error: string | null }[] = [];

    for (const action of undoActions) {
      if (!action.undo_tool) {
        undoSteps.push({
          index: action.index,
          tool: action.original_tool,
          status: 'FAILED',
          error: action.reason ?? 'no undo tool',
        });
        continue;
      }
      // Update steps carry their full restore payload; create steps build the
      // delete input from the resource id. Neither may claim success empty —
      // an un-undoable step surfaces as FAILED with its reason, not as a
      // silent no-op the user reads as done.
      const undoInput =
        action.undo_input ??
        (action.resource_id !== null ? buildUndoInput(action.undo_tool, action.resource_id) : null);
      if (!undoInput) {
        undoSteps.push({
          index: action.index,
          tool: action.original_tool,
          status: 'FAILED',
          error: action.reason ?? 'no undo input or resource id',
        });
        continue;
      }
      try {
        await this.router.invoke(
          action.undo_tool,
          undoInput,
          ctx,
          undefined,
          { proposal_id: `undo-${planId}` }, // synthetic authorization for undo
        );
        undoSteps.push({ index: action.index, tool: action.undo_tool, status: 'OK', error: null });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        this.logger.warn(`undo step ${action.index} failed: ${message}`);
        undoSteps.push({ index: action.index, tool: action.undo_tool, status: 'FAILED', error: message });
      }
    }

    await this.runs.finish(ctx.runId, undoSteps.some((s) => s.status === 'FAILED') ? 'FAILED' : 'COMPLETED');

    // --- 7. Settle the plan state honestly -----------------------------------
    // UNDONE only when every undo step succeeded. A partial or failed undo
    // restores the previous status and token so the user can retry instead of
    // reading "undone" over resources that still exist.
    const undoStatus = classifyUndo(undoSteps);
    const settledAt = new Date();
    if (undoStatus !== 'UNDONE') {
      await this.prisma.$executeRaw`
        UPDATE agent_plans
        SET status = ${plan.status}::agent_plan_status, undo_token = ${undoToken}::uuid, updated_at = ${settledAt}
        WHERE id = ${planId}::uuid AND user_id = ${userId}::uuid
      `;
    } else {
      await this.prisma.$executeRaw`
        UPDATE agent_plans
        SET completed_at = ${settledAt}, updated_at = ${settledAt}
        WHERE id = ${planId}::uuid AND user_id = ${userId}::uuid
      `;
    }

    return {
      plan_id: planId,
      status: undoStatus,
      undo_steps: undoSteps,
      answer: undoAnswer(
        undoSteps.map((s) => ({ status: s.status, original_tool: s.tool })),
        true,
      ),
    };
  }

  // --- Private helpers -------------------------------------------------------

  /** Load a plan by id, owner-scoped. Returns { body, status, expires_at } or null. */
  private async loadPlan(userId: string, planId: string): Promise<{ body: PlanBody; status: string; expires_at: string } | null> {
    const rows = await this.prisma.$queryRaw<{ body: string; status: string; expires_at: string }[]>`
      SELECT plan::text as body, status, expires_at::text as expires_at
      FROM agent_plans
      WHERE id = ${planId}::uuid AND user_id = ${userId}::uuid
      LIMIT 1
    `;
    if (rows.length === 0) return null;
    return {
      body: JSON.parse(rows[0].body),
      status: rows[0].status,
      expires_at: rows[0].expires_at,
    };
  }

  /** Load a plan with execution_result and undo_token (for undo). */
  private async loadPlanWithResult(userId: string, planId: string): Promise<{
    status: string;
    undo_token: string | null;
    executionResult: StepResult[];
  } | null> {
    const rows = await this.prisma.$queryRaw<{ status: string; undo_token: string | null; execution_result: string | null }[]>`
      SELECT status, undo_token::text as undo_token, execution_result::text as execution_result
      FROM agent_plans
      WHERE id = ${planId}::uuid AND user_id = ${userId}::uuid
      LIMIT 1
    `;
    if (rows.length === 0) return null;
    return {
      status: rows[0].status,
      undo_token: rows[0].undo_token,
      executionResult: rows[0].execution_result ? JSON.parse(rows[0].execution_result) : [],
    };
  }

  /**
   * Execute one step.
   *
   * AX-3: write steps now execute directly (create proposal → auto-approve),
   * instead of leaving them as PROPOSED.
   */
  private async executeStep(
    userId: string,
    action: { index: number; step: PlanBody['steps'][number]; action: 'invoke' | 'propose' },
    ctx: { runId: string; userId: string; scopes: string[]; correlationId: string },
  ): Promise<StepResult> {
    const { index, step } = action;

    try {
      if (action.action === 'invoke') {
        // --- Read step: invoke immediately with the values the plan carries ---
        const result = await this.router.invoke(step.tool, step.input ?? {}, ctx, undefined);
        return {
          index,
          tool: step.tool,
          kind: 'read',
          status: 'OK',
          result: result.data,
          error: null,
          proposal_id: null,
          tool_call_id: result.call_id,
        };
      } else {
        // --- Write step: batched (create proposal → auto-approve) ---
        // AX-3: the plan approval IS the authorization. We create a proposal
        // and immediately approve it, so the tool executes now.
        const proposal = await this.proposals.propose(userId, ALL_SCOPES, step.tool, step.input ?? {}, undefined);
        const approved = await this.proposals.approve(userId, proposal.id, ALL_SCOPES);

        return {
          index,
          tool: step.tool,
          kind: 'write',
          status: 'OK',
          result: approved.result,
          error: null,
          proposal_id: proposal.id,
          tool_call_id: null,
        };
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn(`step ${index} (${step.tool}) failed: ${message}`);
      return {
        index,
        tool: step.tool,
        kind: step.kind,
        status: 'FAILED',
        result: null,
        error: message,
        proposal_id: null,
        tool_call_id: null,
      };
    }
  }
}
