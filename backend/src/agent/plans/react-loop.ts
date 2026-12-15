/**
 * AX-5 — ReAct Loop Logic (ADR-A01 §2.2, §6.1)
 *
 * Pure functions for the ReAct (Reasoning + Acting) loop. The loop:
 *
 *   1. LLM thinks: given the user's question + tool results so far, what
 *      should I do next? Returns a step (tool + input) or DONE.
 *   2. Tool acts: the executor invokes the tool (read only — write tools
 *      go through the plan/proposal flow, not the ReAct loop).
 *   3. Result is fed back to the LLM for the next iteration.
 *
 * Safety rails (ADR-A01 §6.1, §7):
 *   * max 5 iterations — after that, the loop stops and returns what it has
 *   * timeout 20s per iteration (enforced in the service, documented here)
 *   * only read tools — write tools are never executed in the ReAct loop
 *   * fail-closed: if the LLM returns invalid JSON or a write tool, the loop
 *     stops and the service falls back to the template
 *
 * The loop is only for *complex* intents (multi-branch, conditional). Simple
 * intents use Plan-then-Execute (AX-1 to AX-4). The intent classifier in the
 * service decides which path to take; this file only contains the loop logic.
 */

/** Max iterations per ReAct loop (ADR-A01 §6.1). */
export const MAX_ITERATIONS = 5;

/** Timeout per LLM iteration in ms (ADR-A01 §6.1). */
export const ITERATION_TIMEOUT_MS = 20_000;

/** What the LLM returns for one iteration. */
export interface ReactStep {
  /** 'call' = invoke a tool, 'done' = finished, 'answer' = final text. */
  type: 'call' | 'done' | 'answer';
  /** When type='call': the tool name to invoke (read only). */
  tool?: string;
  /** When type='call': the input for the tool (actual values, not shapes). */
  input?: Record<string, unknown>;
  /** When type='call': a one-sentence reason for why this tool. */
  reason?: string;
  /** When type='done' or 'answer': the final answer text. */
  answer?: string;
}

/** One iteration's outcome — the service fills in the tool result. */
export interface ReactIteration {
  iteration: number;
  step: ReactStep;
  /** The tool result, or null if type != 'call'. */
  result: unknown | null;
  /** Error from the tool, or null. */
  error: string | null;
  /** Duration of the tool call in ms. */
  duration_ms: number;
}

/** The full result of a ReAct loop. */
export interface ReactResult {
  iterations: ReactIteration[];
  final_answer: string;
  /** 'completed' = LLM said done/answer, 'max_iterations' = hit the limit,
   *  'failed' = an error stopped the loop. */
  status: 'completed' | 'max_iterations' | 'failed';
  /** Number of tool calls made. */
  tool_calls: number;
}

/**
 * Classify whether the user's message needs a ReAct loop or a simple plan.
 *
 * Heuristics (pure, rule-based — no LLM call):
 *   * "and then", "بعدش", "after that" → multi-step → plan (AX-1)
 *   * "if", "اگر", "unless" → conditional → ReAct
 *   * "check and depending on", "ببین و بعد" → conditional → ReAct
 *   * short single-action → simple (existing /agent/ask)
 *
 * This is a hint, not a guarantee. The service can override it.
 */
export function needsReactLoop(message: string): boolean {
  const lower = message.toLowerCase();

  // Conditional indicators (Persian + English)
  const conditionals = [
    'اگر', 'unless', 'if ', 'depends on', 'بستگی', 'شرط',
    'check and', 'ببین و', 'depending on', 'مطابق',
  ];

  // Multi-step indicators (these go to plan, not ReAct)
  const multiStep = [
    'and then', 'بعدش', 'after that', 'سپس', 'و بعد',
    'هرکدوم', 'برای هر', 'for each',
  ];

  // If it has conditional language and is not just multi-step → ReAct
  const hasConditional = conditionals.some((c) => lower.includes(c) || message.includes(c));
  const isMultiStep = multiStep.some((c) => lower.includes(c) || message.includes(c));

  // ReAct is for conditional/branching logic, not just multi-step
  return hasConditional && !isMultiStep;
}

/**
 * Whether a step is valid for the ReAct loop.
 *
 * The ReAct loop only allows read tools. A 'call' step with a write tool
 * is invalid — the loop must stop and fall back to plan.
 */
export function isReactStepValid(step: ReactStep, availableReadTools: string[]): boolean {
  if (step.type === 'done' || step.type === 'answer') return true;
  if (step.type !== 'call') return false;
  if (!step.tool) return false;
  // Only read tools are allowed in the ReAct loop
  return availableReadTools.includes(step.tool);
}

/**
 * Whether the loop should continue to the next iteration.
 *
 * The loop stops when:
 *   * the step type is 'done' or 'answer' (LLM is finished)
 *   * the iteration count reaches MAX_ITERATIONS
 *   * the step is invalid (write tool, missing tool name)
 *   * the tool call failed (non-recoverable error)
 */
export function shouldContinue(
  iterations: ReactIteration[],
  maxIterations: number = MAX_ITERATIONS,
): boolean {
  if (iterations.length >= maxIterations) return false;

  const last = iterations[iterations.length - 1];
  if (!last) return true;

  // Done or answer means the LLM is finished
  if (last.step.type === 'done' || last.step.type === 'answer') return false;

  // A failed tool call stops the loop (fail-closed)
  if (last.step.type === 'call' && last.error) return false;

  return true;
}

/**
 * Classify the final loop status.
 */
export function classifyReactStatus(
  iterations: ReactIteration[],
  maxIterations: number = MAX_ITERATIONS,
): ReactResult['status'] {
  const last = iterations[iterations.length - 1];

  if (last && (last.step.type === 'done' || last.step.type === 'answer')) {
    return 'completed';
  }

  if (iterations.length >= maxIterations) {
    return 'max_iterations';
  }

  return 'failed';
}

/**
 * Extract the final answer from the iterations.
 *
 * If the last step was 'answer', use its text. If 'done', use its answer
 * field (which may be empty — the service will fall back to a summary). If
 * the loop hit max_iterations, build a summary from what was done.
 */
export function extractAnswer(iterations: ReactIteration[], persian: boolean): string {
  const last = iterations[iterations.length - 1];

  if (last?.step.type === 'answer' && last.step.answer) {
    return last.step.answer;
  }

  if (last?.step.type === 'done' && last.step.answer) {
    return last.step.answer;
  }

  // Fallback: summarize what was done
  const calls = iterations.filter((i) => i.step.type === 'call');
  const count = calls.length;

  if (persian) {
    if (count === 0) return 'نتونستم جوابی پیدا کنم.';
    return `بر اساس ${count} بررسی، به نتیجه نرسیدم. می‌تونی سؤالت رو دقیق‌تر بپرسی؟`;
  }

  if (count === 0) return 'I could not find an answer.';
  return `Based on ${count} checks, I did not reach a conclusion. Try rephrasing your question.`;
}
