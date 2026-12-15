/**
 * AX-2 — Plan Execution Service (ADR-A01 §4.3)
 *
 * Handles approve, reject, and execute — the state transitions that turn a
 * PENDING plan into action. Kept separate from agent-plans.service.ts (CRUD)
 * so each service stays small and testable.
 *
 * Flow (ADR-A01 §2.1):
 *
 *   approve:
 *     1. atomic claim PENDING → APPROVED (UPDATE...WHERE status='PENDING' AND expires_at > now)
 *     2. select steps to execute (plan-executor.selectSteps)
 *     3. for each step:
 *        - read  → invoke via ToolRouterService (immediate)
 *        - write → create proposal via AgentProposalsService (per-action approval)
 *     4. classify overall status (plan-executor.classifyExecution)
 *     5. update plan status to COMPLETED / PARTIAL / FAILED
 *
 *   reject:
 *     1. atomic claim PENDING → REJECTED
 *
 * Invariants:
 *   * Owner scoping — every UPDATE and SELECT carries user_id
 *   * Atomic claim — exactly one approve/reject wins (same pattern as proposals)
 *   * Expiry — a plan past its 30-min TTL cannot be approved (auto-expired)
 *   * Max 5 steps — enforced in SQL, Zod, and plan-executor
 *   * Timeout per step — the global 10s cap (main.ts) applies
 */
import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../common/prisma/prisma.service';
import { ToolRouterService } from '../tool-router.service';
import { AgentRunService } from '../agent-run.service';
import { AgentProposalsService } from '../agent-proposals.service';
import { AppError } from '../../common/http/app-error';
import {
  type PlanBody,
  type PlanRow,
} from './plan-contract';
import {
  selectSteps,
  classifyExecution,
  executionAnswer,
  validateStepIndices,
  type StepResult,
  type ExecutionResult,
} from './plan-executor';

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
  ) {}

  /**
   * Approve a plan and execute its steps.
   *
   * If stepIndices is undefined → all steps.
   * If stepIndices is [0, 2] → only steps 0 and 2.
   * If stepIndices is [] → rejected (nothing to approve).
   */
  async approve(
    userId: string,
    planId: string,
    stepIndices?: number[],
  ): Promise<ExecutionResult> {
    // --- 1. Load the plan (owner-scoped) -------------------------------------
    const plan = await this.loadPlan(userId, planId);
    if (!plan) throw AppError.notFound('Plan not found');

    // --- 2. Validate step_indices -------------------------------------------
    if (stepIndices !== undefined) {
      const error = validateStepIndices(plan.body, stepIndices);
      if (error) throw AppError.validation(error);
    }

    // --- 3. Atomic claim PENDING → APPROVED -----------------------------------
    const now = new Date();
    const claimed = await this.prisma.$executeRaw`
      UPDATE agent_plans
      SET status = 'EXECUTING', approved_at = ${now}, updated_at = ${now},
          approved_steps = ${stepIndices ?? Array.from({ length: plan.body.steps.length }, (_, i) => i)}::int[]
      WHERE id = ${planId}::uuid
        AND user_id = ${userId}::uuid
        AND status = 'PENDING'
        AND expires_at > ${now}
    `;

    if (claimed === 0) {
      // The plan was already decided, expired, or belongs to another user.
      const current = await this.loadPlan(userId, planId);
      if (!current) throw AppError.notFound('Plan not found');
      if (current.status === 'EXPIRED' || (current.status === 'PENDING' && new Date(current.expires_at) <= now)) {
        throw AppError.conflictTime('Plan expired', { status: 'EXPIRED' });
      }
      throw AppError.conflictTime(`Plan is ${current.status.toLowerCase()}`, { status: current.status });
    }

    // --- 4. Select and execute steps ----------------------------------------
    const actions = selectSteps(plan.body, stepIndices);
    const ctx = await this.runs.begin(userId, ALL_SCOPES, undefined, `execute plan ${planId}`);

    const results: StepResult[] = [];
    for (const action of actions) {
      const stepResult = await this.executeStep(userId, action, ctx, planId);
      results.push(stepResult);
    }

    await this.runs.finish(ctx.runId, results.some((r) => r.status === 'FAILED') ? 'FAILED' : 'COMPLETED');

    // --- 5. Classify and update plan status ----------------------------------
    const status = classifyExecution(results);
    const completedAt = new Date();
    await this.prisma.$executeRaw`
      UPDATE agent_plans
      SET status = ${status}, completed_at = ${completedAt}, updated_at = ${completedAt}
      WHERE id = ${planId}::uuid AND user_id = ${userId}::uuid
    `;

    return {
      plan_id: planId,
      status,
      steps: results,
      final_answer: executionAnswer(results, true),
    };
  }

  /**
   * Reject a plan. Atomic claim PENDING → REJECTED.
   * No steps execute — the plan is dead.
   */
  async reject(userId: string, planId: string): Promise<{ id: string; status: string }> {
    const now = new Date();
    const claimed = await this.prisma.$executeRaw`
      UPDATE agent_plans
      SET status = 'REJECTED', approved_at = ${now}, updated_at = ${now}
      WHERE id = ${planId}::uuid
        AND user_id = ${userId}::uuid
        AND status = 'PENDING'
        AND expires_at > ${now}
    `;

    if (claimed === 0) {
      const current = await this.loadPlan(userId, planId);
      if (!current) throw AppError.notFound('Plan not found');
      throw AppError.conflictTime(`Plan is ${current.status.toLowerCase()}`, { status: current.status });
    }

    return { id: planId, status: 'REJECTED' };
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

  /** Execute one step — invoke (read) or propose (write). */
  private async executeStep(
    userId: string,
    action: { index: number; step: PlanBody['steps'][number]; action: 'invoke' | 'propose' },
    ctx: { runId: string; userId: string; scopes: string[]; correlationId: string },
    planId: string,
  ): Promise<StepResult> {
    const { index, step } = action;

    try {
      if (action.action === 'invoke') {
        // --- Read step: invoke immediately via ToolRouterService ---
        const result = await this.router.invoke(step.tool, {}, ctx, undefined);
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
        // --- Write step: create a proposal (per-action approval in AX-2) ---
        const proposal = await this.proposals.propose(userId, ALL_SCOPES, step.tool, {}, undefined);
        return {
          index,
          tool: step.tool,
          kind: 'write',
          status: 'PROPOSED',
          result: null,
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
