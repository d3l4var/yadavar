/**
 * AX-3 — Batched Approval Patch (ADR-A01 §4.3)
 *
 * This file is a patch that extends plan-execution.service.ts with:
 *   1. Batched approval — write steps execute directly (create proposal →
 *      auto-approve) instead of leaving them as PROPOSED for the user to
 *      approve individually.
 *   2. undo_token generation after execution.
 *   3. undo() method — reverses write steps using plan-undo logic.
 *
 * The execution_result is stored in agent_plans so undo knows what ran.
 *
 * This is kept as a separate file so the diff against AX-2 is clear. The
 * service in plan-execution.service.ts is updated to call these helpers.
 */
import { randomUUID } from 'node:crypto';
import type { StepResult } from './plan-executor';
import { computeUndoActions, undoAnswer, type UndoAction } from './plan-undo';

/** Extended execution result with undo_token. */
export interface BatchedExecutionResult {
  plan_id: string;
  status: 'COMPLETED' | 'PARTIAL' | 'FAILED';
  steps: StepResult[];
  final_answer: string;
  /** Generated after execution so the user can undo. Null if nothing to undo. */
  undo_token: string | null;
}

/**
 * After execution, decide whether to generate an undo_token.
 *
 * An undo_token is generated only if at least one write step succeeded
 * (created something that can be reversed). If all steps were reads or
 * all writes failed, there is nothing to undo.
 */
export function shouldGenerateUndoToken(results: StepResult[]): boolean {
  return results.some((s) => s.status === 'OK' && s.kind === 'write');
}

/**
 * Generate the undo_token UUID.
 */
export function generateUndoToken(): string {
  return randomUUID();
}

/**
 * Undo result — what the user sees after undo.
 */
export interface UndoResult {
  plan_id: string;
  status: 'UNDONE' | 'PARTIAL_UNDO' | 'NOT_UNDOABLE' | 'FAILED';
  undo_steps: { index: number; tool: string; status: 'OK' | 'FAILED'; error: string | null }[];
  answer: string;
}

/**
 * Classify the undo result from individual step outcomes.
 */
export function classifyUndo(undoSteps: { status: 'OK' | 'FAILED' }[]): UndoResult['status'] {
  if (undoSteps.length === 0) return 'NOT_UNDOABLE';
  const allOk = undoSteps.every((s) => s.status === 'OK');
  if (allOk) return 'UNDONE';
  const anyOk = undoSteps.some((s) => s.status === 'OK');
  if (anyOk) return 'PARTIAL_UNDO';
  return 'FAILED';
}
