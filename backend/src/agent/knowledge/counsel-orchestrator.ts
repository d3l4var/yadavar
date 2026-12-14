/**
 * KAP-5 — KB-augmented counsel orchestrator.
 *
 * This module replaces the template-based counsel() in AgentAskService with
 * a knowledge-augmented LLM response, while keeping the template as a
 * fallback for when the provider is unavailable, not consented, or returns
 * an invalid response.
 *
 * The flow:
 *
 *   1. Retrieve KB entries for the emotion (KAP-1 retriever)
 *   2. Build an augmented prompt (KAP-3 prompt-builder)
 *   3. Validate the input (KAP-3 validator)
 *   4. If provider is configured and consented, call generateResponse (KAP-4)
 *   5. Validate the response (KAP-3 validator)
 *   6. If valid: return the LLM text + sources + crisis referral if flagged
 *   7. If invalid or unavailable: fall back to the local template
 *
 * The local template is the existing counsel() method — it is honest, it is
 * fast, and it never breaks. The LLM response is *better* when it works
 * (more varied, evidence-informed), but the template is *always there*.
 */

import { Logger } from '@nestjs/common';
import { KnowledgeRetriever } from '../knowledge/retriever.service';
import { buildPrompt, promptDigest, type AugmentedPrompt, type UserStateSummary } from '../knowledge/prompt-builder';
import { validateInput, validateResponse, crisisReferral, type ValidationResult } from '../knowledge/validator';
import { buildGenerateBody, parseTextResponse, type LlmTextResponse } from '../llm/generate-response';
import { LlmGateService } from '../llm/llm-gate.service';
import type { RetrievedEntry } from '../knowledge/retriever-logic';

/**
 * The result of a counsel turn — whether it came from the LLM or the template.
 */
export interface CounselResult {
  answer: string;
  citations: Array<{ type: 'task' | 'event'; id: string; title: string }>;
  /** KB entries used — empty when the template was used. */
  sources: Array<{ id: string; title: string; source_ref: string | null }>;
  /** Which engine produced the answer. */
  engine: 'llm' | 'template';
  /** The model name, if the LLM was used. */
  model: string | null;
  /** Whether the crisis referral was appended. */
  crisis: boolean;
  /** Why the template was used instead of the LLM, if applicable. */
  fallback_reason?: string;
  /** Token usage, if the LLM was used. */
  tokens_used: number | null;
}

/**
 * The local template — the existing counsel() logic, extracted as a pure function.
 *
 * This is the fallback that always works. It is honest, fast, and never
 * breaks. The LLM response is *better* when it works, but this is *always
 * there*.
 */
export function localCounsel(
  tasks: Array<{ id: string; title: string; status: string }>,
  entries: Array<{ id: string; title: string; start_at: string }>,
  persian: boolean,
): { answer: string; citations: Array<{ type: 'task' | 'event'; id: string; title: string }> } {
  const done = tasks.filter((task) => task.status === 'COMPLETED');
  const open = tasks.filter((task) => task.status !== 'COMPLETED' && task.status !== 'CANCELLED');
  const citations: Array<{ type: 'task' | 'event'; id: string; title: string }> = [];

  const parts: string[] = [];
  if (done.length) {
    const named = done.slice(0, 3);
    parts.push(
      persian
        ? `این‌ها را تمام کرده‌ای: ${named.map((task) => `«${task.title}»`).join('، ')}.`
        : `You finished these: ${named.map((task) => `"${task.title}"`).join(', ')}.`,
    );
    named.forEach((task) => citations.push({ type: 'task', id: task.id, title: task.title }));
  }
  if (entries.length) {
    parts.push(persian ? `امروز ${entries.length} بلوک داشتی.` : `You had ${entries.length} block(s) today.`);
  }
  if (open.length) {
    const first = open[0];
    parts.push(
      persian
        ? `اگر انرژی هست، فقط اولی را بردار: «${first.title}». اگر نیست، اشکالی ندارد — فردا هم هست.`
        : `If there is energy, take only the first: "${first.title}". If not, that is fine — tomorrow exists.`,
    );
    citations.push({ type: 'task', id: first.id, title: first.title });
  } else {
    parts.push(persian ? 'کار بازی نداری.' : 'Nothing open.');
  }

  parts.push(
    persian
      ? 'من برنامه‌ریزم، نه درمانگر؛ اگر حال سختی داری، صحبت با یک مشاور واقعی کمک بیشتری می‌کند.'
      : 'I am a planner, not a therapist; if this feels heavy, talking to a real counsellor helps more.',
  );

  return { answer: parts.join(' '), citations };
}

/**
 * The orchestrator. Injectable, but the logic is in the pure functions above
 * and in the KAP-1/3/4 modules. This class wires them together.
 */
export class CounselOrchestrator {
  private readonly logger = new Logger(CounselOrchestrator.name);

  constructor(
    private readonly retriever: KnowledgeRetriever,
    private readonly llmGate: LlmGateService,
  ) {}

  /**
   * Run a counsel turn with KB augmentation.
   *
   * The caller passes the emotion (from the intent classifier), the user's
   * task/entry data (for the local fallback and for the state summary), and
   * the user ID (for consent check and audit).
   */
  async counsel(params: {
    userId: string;
    emotion: string;
    question: string;
    tasks: Array<{ id: string; title: string; status: string }>;
    entries: Array<{ id: string; title: string; start_at: string }>;
    persian: boolean;
  }): Promise<CounselResult> {
    const { userId, emotion, question, tasks, entries, persian } = params;

    // 1. Always compute the local template first — it is the fallback that
    //    never fails, and we need its citations even when the LLM succeeds.
    const template = localCounsel(tasks, entries, persian);

    // 2. Check if the provider is available and consented.
    if (!this.llmGate.configured) {
      return this.templateResult(template, 'PROVIDER_NOT_CONFIGURED');
    }
    if (!(await this.llmGate.allowed(userId))) {
      return this.templateResult(template, 'NO_CONSENT');
    }

    // 3. Validate the input — if it contains injection, fall back.
    const inputCheck = validateInput(question);
    if (!inputCheck.valid) {
      this.logger.warn(`counsel input rejected: ${inputCheck.reason}`);
      return this.templateResult(template, inputCheck.reason);
    }

    // 4. Retrieve KB entries for the emotion.
    let kbEntries: RetrievedEntry[] = [];
    try {
      kbEntries = await this.retriever.retrieve({
        intent: 'COUNSEL',
        emotion,
        language: persian ? 'fa' : 'en',
        limit: 3,
      });
    } catch (error) {
      // A retriever failure is not fatal — the LLM can answer without KB.
      this.logger.debug(`KB retrieval failed: ${(error as Error).message}`);
    }

    // 5. Build the augmented prompt.
    const userState: UserStateSummary = {
      tasks_done: tasks.filter((t) => t.status === 'COMPLETED').length,
      tasks_open: tasks.filter((t) => t.status !== 'COMPLETED' && t.status !== 'CANCELLED').length,
      blocks_today: entries.length,
    };

    const prompt = buildPrompt({
      intent: 'COUNSEL',
      emotion,
      question,
      knowledge: kbEntries,
      userState,
    });

    // 6. Call the provider.
    let llmResponse: LlmTextResponse | null = null;
    try {
      const config = this.llmGate.getSnapshot();
      if (!config) {
        return this.templateResult(template, 'CONFIG_UNAVAILABLE');
      }

      const body = buildGenerateBody(config.model, prompt);
      const raw = await this.callProvider(config.baseUrl, config.apiKey, body, config.timeoutMs);
      llmResponse = parseTextResponse(raw, config.model);
    } catch (error) {
      this.logger.warn(`counsel LLM call failed: ${(error as Error).message}`);
      return this.templateResult(template, 'LLM_CALL_FAILED');
    }

    if (!llmResponse) {
      return this.templateResult(template, 'LLM_EMPTY_RESPONSE');
    }

    // 7. Validate the response.
    const responseCheck = validateResponse(llmResponse.text);
    if (!responseCheck.valid) {
      this.logger.warn(`counsel LLM response rejected: ${responseCheck.reason}`);
      return this.templateResult(template, responseCheck.reason);
    }

    // 8. Append crisis referral if flagged.
    const answer = responseCheck.crisis
      ? `${llmResponse.text}\n\n${crisisReferral(persian)}`
      : llmResponse.text;

    // 9. Log the digest for audit (no question text, no response text).
    const digest = promptDigest(prompt);
    this.logger.log(
      `counsel LLM: intent=${digest.intent}, kb=${digest.kb_entry_count}, tokens=${llmResponse.tokensUsed}`,
    );

    return {
      answer,
      citations: template.citations, // keep the local citations for links
      sources: prompt.sources,
      engine: 'llm',
      model: llmResponse.model,
      crisis: responseCheck.crisis ?? false,
      tokens_used: llmResponse.tokensUsed,
    };
  }

  /**
   * The actual HTTP call to the provider. Extracted so it can be mocked in tests.
   */
  private async callProvider(
    baseUrl: string,
    apiKey: string,
    body: Record<string, unknown>,
    timeoutMs: number,
  ): Promise<{ choices?: Array<{ message?: { content?: string } }>; usage?: { total_tokens?: number } } | null> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const response = await fetch(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      });

      if (!response.ok) {
        throw new Error(`Provider answered ${response.status}`);
      }

      return await response.json().catch(() => null);
    } catch (error) {
      if ((error as Error).name === 'AbortError') {
        throw new Error(`Provider timed out after ${timeoutMs}ms`);
      }
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }

  /** Shorthand for a template-only result. */
  private templateResult(
    template: { answer: string; citations: Array<{ type: 'task' | 'event'; id: string; title: string }> },
    reason: string,
  ): CounselResult {
    return {
      answer: template.answer,
      citations: template.citations,
      sources: [],
      engine: 'template',
      model: null,
      crisis: false,
      fallback_reason: reason,
      tokens_used: null,
    };
  }
}
