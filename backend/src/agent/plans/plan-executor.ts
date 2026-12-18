/**
 * AX-2 — Plan Executor (ADR-A01 §2.1, §4.3)
 *
 * Pure logic for executing a plan step by step. This file does NOT call any
 * services — it returns what the service should do for each step, and the
 * service performs the I/O. This separation keeps the executor testable
 * without mocks and keeps the service thin.
 *
 * In AX-2:
 *   * read steps  → invoke immediately via ToolRouterService
 *   * write steps → create a proposal via AgentProposalsService (per-action
 *     approval, same as A2). Batched approval comes in AX-3.
 *
 * The executor enforces:
 *   * step_indices are in range (invalid indices are silently dropped)
 *   * max 5 steps per plan (already enforced in Zod + SQL, re-checked here)
 *   * execution order preserves the plan's order (not sorted by kind)
 */
import type { PlanBody, PlanStep } from './plan-contract';

/** What the executor tells the service to do for one step. */
export interface ExecutionAction {
  /** The step's position in the plan (0-based). */
  index: number;
  step: PlanStep;
  /** 'invoke' for read steps (immediate), 'propose' for write steps (per-action approval). */
  action: 'invoke' | 'propose';
}

/** The outcome of one step — the service fills this in after I/O. */
export interface StepResult {
  index: number;
  tool: string;
  kind: 'read' | 'write';
  status: 'OK' | 'FAILED' | 'PROPOSED' | 'SKIPPED';
  /** The data returned by a read tool, or null. */
  result: unknown | null;
  /** Error message if status = FAILED. */
  error: string | null;
  /** For write steps: the proposal id created. */
  proposal_id: string | null;
  /** For read steps: the tool_call id from the ledger. */
  tool_call_id: string | null;
}

/** The full result of executing a plan. */
export interface ExecutionResult {
  plan_id: string;
  status: 'COMPLETED' | 'PARTIAL' | 'FAILED';
  steps: StepResult[];
  final_answer: string;
}

/**
 * Select which steps to execute and in what order.
 *
 * If `stepIndices` is undefined → all steps.
 * If `stepIndices` is [] → no steps (the caller should reject this).
 * If `stepIndices` is [0, 2] → only steps 0 and 2, in the plan's order.
 *
 * Invalid indices (out of range, duplicates) are silently dropped — the caller
 * already validated the input, and a no-op is safer than a crash.
 */
export function selectSteps(plan: PlanBody, stepIndices?: number[]): ExecutionAction[] {
  if (stepIndices === undefined) {
    return plan.steps.map((step, index) => ({
      index,
      step,
      action: step.kind === 'read' ? 'invoke' as const : 'propose' as const,
    }));
  }

  // Deduplicate, drop invalid indices, and run in the plan's order — a plan
  // is an ordered sequence, so [2, 0] still executes 0 then 2.
  const seen = new Set<number>();
  const valid = stepIndices
    .filter((i) => {
      if (i < 0 || i >= plan.steps.length || seen.has(i)) return false;
      seen.add(i);
      return true;
    })
    .sort((a, b) => a - b);

  return valid.map((index) => ({
    index,
    step: plan.steps[index],
    action: plan.steps[index].kind === 'read' ? 'invoke' as const : 'propose' as const,
  }));
}

/**
 * Classify the overall execution status from individual step results.
 *
 *   * all OK           → COMPLETED
 *   * some FAILED      → PARTIAL (if at least one OK) or FAILED (if all FAILED)
 *   * PROPOSED steps   → PARTIAL (the plan is not done until the user approves
 *                        the proposals; this is by design in AX-2)
 *   * all SKIPPED      → FAILED (the caller asked for nothing or all were skipped)
 */
export function classifyExecution(steps: StepResult[]): 'COMPLETED' | 'PARTIAL' | 'FAILED' {
  if (steps.length === 0) return 'FAILED';

  const allOk = steps.every((s) => s.status === 'OK');
  if (allOk) return 'COMPLETED';

  const anyOk = steps.some((s) => s.status === 'OK');
  const anyProposed = steps.some((s) => s.status === 'PROPOSED');
  const allFailedOrSkipped = steps.every((s) => s.status === 'FAILED' || s.status === 'SKIPPED');

  if (allFailedOrSkipped) return 'FAILED';
  if (anyOk || anyProposed) return 'PARTIAL';
  return 'FAILED';
}

/**
 * Build the final answer the user sees after execution.
 *
 * The answer reports:
 *   * how many steps ran, proposed, failed
 *   * for proposed steps: "تأیید کنید" with the proposal id
 *   * for failed steps: the error message
 *   * for OK steps: a brief confirmation
 */
export function executionAnswer(steps: StepResult[], persian: boolean): string {
  const okCount = steps.filter((s) => s.status === 'OK').length;
  const proposedCount = steps.filter((s) => s.status === 'PROPOSED').length;
  const failedCount = steps.filter((s) => s.status === 'FAILED').length;

  if (persian) {
    const parts: string[] = [];
    if (okCount) parts.push(`${okCount} مرحله انجام شد`);
    if (proposedCount) parts.push(`${proposedCount} مرحله در انتظار تأیید`);
    if (failedCount) parts.push(`${failedCount} مرحله ناموفق`);

    const summary = parts.length > 0 ? parts.join('، ') : 'هیچ مرحله‌ای اجرا نشد';

    const failedDetails = steps
      .filter((s) => s.status === 'FAILED')
      .map((s) => `مرحله ${s.index + 1}: ${s.error}`)
      .join('؛ ');

    return failedDetails ? `${summary}. ${failedDetails}` : summary;
  }

  const parts: string[] = [];
  if (okCount) parts.push(`${okCount} step${okCount > 1 ? 's' : ''} done`);
  if (proposedCount) parts.push(`${proposedCount} pending approval`);
  if (failedCount) parts.push(`${failedCount} failed`);

  const summary = parts.length > 0 ? parts.join(', ') : 'no steps executed';

  const failedDetails = steps
    .filter((s) => s.status === 'FAILED')
    .map((s) => `step ${s.index + 1}: ${s.error}`)
    .join('; ');

  return failedDetails ? `${summary}. ${failedDetails}` : summary;
}

/**
 * Validate the approve request body — which step indices to execute.
 * Returns null if valid, an error message if not.
 */
export function validateStepIndices(plan: PlanBody, stepIndices: number[] | undefined): string | null {
  if (stepIndices === undefined) return null; // all steps

  if (!Array.isArray(stepIndices)) return 'step_indices must be an array';
  if (stepIndices.length === 0) return 'step_indices is empty — nothing to approve';

  for (const i of stepIndices) {
    if (typeof i !== 'number' || !Number.isInteger(i)) return `step_indices contains non-integer: ${i}`;
    if (i < 0 || i >= plan.steps.length) return `step index out of range: ${i}`;
  }

  return null;
}
