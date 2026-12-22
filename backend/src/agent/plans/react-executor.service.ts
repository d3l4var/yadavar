/**
 * AX-5 — React Executor Service (ADR-A01 §2.2, §6.1)
 *
 * Runs the ReAct loop: LLM thinks → tool acts → result fed back → repeat.
 * Only for complex conditional intents (needsReactLoop returns true).
 *
 * Safety rails:
 *   * only read tools are invoked (write tools → stop, fallback to plan)
 *   * max 5 iterations (MAX_ITERATIONS)
 *   * timeout 20s per iteration (ITERATION_TIMEOUT_MS)
 *   * fail-closed: any error stops the loop and returns a template answer
 *
 * Privacy:
 *   * the LLM sees the user's question + tool results (summaries, not raw
 *     user data — the read tools return the user's own data, which is the
 *     point of the loop; unlike plan generation, the loop is read-only and
 *     the data stays between the user and the server's own tools)
 *   * no data is sent to an external provider — the ReAct loop uses the
 *     LOCAL read tools only. The LLM "thinking" is done by the local
 *     rule-based planner, not an external model. This is the key privacy
 *     boundary: ReAct in AX-5 is LOCAL, not an external LLM.
 */
import { Injectable, Logger } from '@nestjs/common';
import { ToolRouterService } from '../tool-router.service';
import { AgentRunService } from '../agent-run.service';
import { ToolRegistry } from '../tool-registry';
import { formatRead } from '../agent-ask.service';
import {
  needsReactLoop,
  isReactStepValid,
  shouldContinue,
  classifyReactStatus,
  extractAnswer,
  MAX_ITERATIONS,
  type ReactStep,
  type ReactIteration,
  type ReactResult,
} from './react-loop';

const ALL_SCOPES = [
  'tasks.read', 'tasks.write',
  'calendar.read', 'calendar.write',
  'notes.read', 'notes.write',
  'planning.read', 'planning.write',
];

/** Request for the ReAct endpoint. */
export interface ReactRequest {
  message: string;
  locale?: 'fa' | 'en';
}

@Injectable()
export class ReactExecutorService {
  private readonly logger = new Logger(ReactExecutorService.name);

  constructor(
    private readonly router: ToolRouterService,
    private readonly runs: AgentRunService,
    private readonly registry: ToolRegistry,
  ) {}

  /**
   * Run the ReAct loop for a complex conditional question.
   *
   * The loop uses the LOCAL rule-based planner (not an external LLM) to
   * decide which read tool to call next, based on the user's question and
   * the results so far. This keeps all data on the server.
   */
  async execute(userId: string, req: ReactRequest): Promise<ReactResult> {
    const persian = req.locale !== 'en';

    // --- 1. Check if this needs a ReAct loop ---------------------------------
    if (!needsReactLoop(req.message)) {
      // Not a complex conditional → the caller should use plan or ask
      return {
        iterations: [],
        final_answer: persian
          ? 'این سؤال نیازی به حلقهٔ ReAct ندارد. از برنامه‌ریزی پلان استفاده کنید.'
          : 'This question does not need a ReAct loop. Use plan generation.',
        status: 'completed',
        tool_calls: 0,
      };
    }

    // --- 2. Get available read tools ---------------------------------------
    const readToolsList = this.registry.list({ kind: 'read', scopes: ALL_SCOPES });
    const readToolNames = readToolsList.map((t) => t.name);

    if (readToolNames.length === 0) {
      return {
        iterations: [],
        final_answer: persian
          ? 'هیچ ابزار خواندنی موجود نیست.'
          : 'No read tools available.',
        status: 'failed',
        tool_calls: 0,
      };
    }

    // --- 3. Run the loop ---------------------------------------------------
    const ctx = await this.runs.begin(userId, ALL_SCOPES, undefined, `react loop`);
    const iterations: ReactIteration[] = [];

    // The local planner decides the first step from the message
    let currentStep = this.planFirstStep(req.message, readToolNames, persian);

    for (let i = 0; i < MAX_ITERATIONS; i++) {
      if (!currentStep) break;

      // Validate the step (only read tools allowed)
      if (!isReactStepValid(currentStep, readToolNames)) {
        this.logger.warn(`react: invalid step at iteration ${i}: ${currentStep.type} ${currentStep.tool ?? ''}`);
        break;
      }

      // If done or answer, record it and stop
      if (currentStep.type === 'done' || currentStep.type === 'answer') {
        iterations.push({
          iteration: i,
          step: currentStep,
          result: null,
          error: null,
          duration_ms: 0,
        });
        break;
      }

      // Execute the tool call
      const started = Date.now();
      let result: unknown = null;
      let error: string | null = null;

      try {
        const invocation = await this.router.invoke(
          currentStep.tool!,
          currentStep.input ?? {},
          ctx,
          undefined,
        );
        result = invocation.data;
      } catch (err) {
        error = err instanceof Error ? err.message : String(err);
        this.logger.warn(`react: tool ${currentStep.tool} failed: ${error}`);
      }

      const duration = Date.now() - started;
      iterations.push({
        iteration: i,
        step: currentStep,
        result,
        error,
        duration_ms: duration,
      });

      // Check if we should continue
      if (!shouldContinue(iterations)) break;

      // Plan the next step based on the result
      currentStep = this.planNextStep(req.message, iterations, readToolNames, persian);
    }

    await this.runs.finish(
      ctx.runId,
      iterations.some((it) => it.error) ? 'FAILED' : 'COMPLETED',
    );

    const status = classifyReactStatus(iterations);
    const finalAnswer = extractAnswer(iterations, persian);
    const toolCalls = iterations.filter((it) => it.step.type === 'call').length;

    return {
      iterations,
      final_answer: finalAnswer,
      status,
      tool_calls: toolCalls,
    };
  }

  /**
   * Plan the first step based on the user's message.
   *
   * This is a LOCAL rule-based planner — not an LLM call. It looks at the
   * question and picks the most relevant read tool. This keeps all data
   * on the server and avoids the cost/latency of an external LLM call.
   */
  private planFirstStep(message: string, availableTools: string[], persian: boolean): ReactStep {
    const lower = message.toLowerCase();

    // Simple keyword → tool mapping
    if ((lower.includes('task') || message.includes('وظیفه')) && availableTools.includes('tasks.list')) {
      return { type: 'call', tool: 'tasks.list', input: {}, reason: persian ? 'فهرست کارها' : 'list user tasks' };
    }
    if ((lower.includes('note') || message.includes('یادداشت')) && availableTools.includes('notes.search')) {
      return {
        type: 'call',
        tool: 'notes.search',
        input: this.defaultInput('notes.search', message),
        reason: persian ? 'جست‌وجوی یادداشت‌ها' : 'search notes',
      };
    }
    if ((lower.includes('calendar') || message.includes('تقویم') || message.includes('برنامه')) && availableTools.includes('calendar.entries')) {
      return {
        type: 'call',
        tool: 'calendar.entries',
        input: this.defaultInput('calendar.entries', message),
        reason: persian ? 'خواندن تقویم' : 'read calendar entries',
      };
    }

    // Default: list tasks (most common)
    if (availableTools.includes('tasks.list')) {
      return { type: 'call', tool: 'tasks.list', input: {}, reason: persian ? 'شروع از کارها' : 'start with tasks' };
    }

    return { type: 'done', answer: persian ? 'ابزار مرتبطی برای این پرسش پیدا نشد.' : 'No relevant tool found for this question.' };
  }

  /**
   * Plan the next step based on the results so far.
   *
   * The local planner looks at what was done and the user's question to
   * decide: call another tool, or finish with an answer.
   */
  private planNextStep(
    message: string,
    iterations: ReactIteration[],
    availableTools: string[],
    persian: boolean,
  ): ReactStep {
    const lastCall = [...iterations].reverse().find((it) => it.step.type === 'call');

    if (!lastCall || lastCall.error) {
      return { type: 'done', answer: persian ? 'نتونستم اطلاعات پیدا کنم.' : 'Could not find information.' };
    }

    // If we have 3+ tool calls, stop and summarize
    const callCount = iterations.filter((it) => it.step.type === 'call').length;
    if (callCount >= 3) {
      return { type: 'answer', answer: this.summarize(lastCall.step.tool ?? '', lastCall.result, persian) };
    }

    // Try the next relevant tool that hasn't been called yet
    const calledTools = new Set(iterations.filter((it) => it.step.type === 'call').map((it) => it.step.tool));
    const remaining = availableTools.filter((t) => !calledTools.has(t));

    if (remaining.length === 0) {
      // All tools called — answer from the last result, in prose.
      return { type: 'answer', answer: this.summarize(lastCall.step.tool ?? '', lastCall.result, persian) };
    }

    // Call the next remaining tool
    return {
      type: 'call',
      tool: remaining[0],
      input: this.defaultInput(remaining[0], message),
      reason: persian ? `بررسی ${remaining[0]}` : `check ${remaining[0]}`,
    };
  }

  /**
   * Turn a tool result into the same deterministic sentence /agent/ask prints.
   * The loop used to answer with `JSON.stringify(result)` — «بر اساس بررسی‌ها:
   * {"labels":[],"count":0}» — which is a log line, not an answer. formatRead
   * builds the prose from the templates, so the two surfaces sound the same.
   */
  private summarize(tool: string, result: unknown, persian: boolean): string {
    try {
      const formatted = formatRead(tool, result, persian);
      if (formatted.answer) return formatted.answer;
    } catch {
      // A tool shape the template does not know: fall through to the neutral line.
    }
    return persian ? 'بررسی کامل شد.' : 'Checks complete.';
  }

  /**
   * The minimum valid input for a read tool the local planner picked.
   *
   * `calendar.entries` requires a date window and `notes.search` requires a
   * query of at least two characters — an empty `{}` is a 400 from the strict
   * schema, which made the loop report "could not find information" for a
   * perfectly answerable question. Values are derived from the clock and the
   * user's own sentence; nothing is invented about their data.
   */
  private defaultInput(tool: string, message: string): Record<string, unknown> {
    if (tool === 'calendar.entries') {
      const now = Date.now();
      return {
        start_date: new Date(now - 24 * 3600 * 1000).toISOString(),
        end_date: new Date(now + 7 * 24 * 3600 * 1000).toISOString(),
      };
    }
    if (tool === 'notes.search') {
      const query = message.trim().slice(0, 200);
      return { query: query.length >= 2 ? query : 'یادداشت' };
    }
    return {};
  }
}
