/**
 * A3.5 — the external provider, behind the same gate as everything else.
 *
 * The product's promise so far has been "no text leaves the server". That promise is
 * only worth something if adding a provider does not quietly break it, so this client
 * is built to make the opposite true: it is **off unless configured**, it **refuses any
 * model but the pinned one**, and it never receives anything except the user's
 * question and the names of the tools — no notes, no tasks, no ids.
 *
 * What it is allowed to do is narrow on purpose: turn a sentence the local planner did
 * not understand into a *choice among registered tools*. It cannot invent a tool, and
 * the router still validates the input and enforces the proposal flow, so a model that
 * hallucinates a call gets a refusal rather than an effect.
 *
 * OpenAI-compatible on purpose: the endpoint is `{base}/chat/completions`, which is
 * what every provider in this space speaks, so swapping vendors is configuration.
 */

import { buildGenerateBody, parseTextResponse, type LlmTextResponse } from './generate-response';
import type { AugmentedPrompt } from '../knowledge/prompt-builder';

export interface LlmConfig {
  baseUrl: string;
  model: string;
  apiKey: string;
  timeoutMs: number;
}

/** The model this deployment is pinned to. Not a default — a constraint. */
export const PINNED_MODEL = 'deepseek-v4-flash';

export const readLlmConfig = (env: NodeJS.ProcessEnv = process.env): LlmConfig | null => {
  const baseUrl = (env.LLM_BASE_URL ?? '').trim().replace(/\/+$/, '');
  const apiKey = (env.LLM_API_KEY ?? '').trim();
  const model = (env.LLM_MODEL ?? PINNED_MODEL).trim();
  // Under the API's 10s request cap (main.ts, API4): a provider that has not answered
  // by now must lose to the local refusal, not turn the whole request into a 503.
  // The API caps every request at 10s (main.ts, API4). Measured latency on this
  // provider is 4.8-9.4s for a 20-tool prompt, so the budget leaves room for the
  // rest of the request instead of racing the socket timeout.
  const timeoutMs = Number(env.LLM_TIMEOUT_MS ?? 8_500);

  // No key, no provider. There is no "try it anyway" path: an unconfigured deployment
  // must behave exactly as it did before this file existed.
  if (!baseUrl || !apiKey) return null;

  if (model !== PINNED_MODEL) {
    throw new Error(
      `LLM_MODEL is "${model}" but this build is pinned to "${PINNED_MODEL}". ` +
        'Change PINNED_MODEL in the code (with a test) rather than the environment.',
    );
  }

  return {
    baseUrl,
    model,
    apiKey,
    timeoutMs: Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : 8_500,
  };
};

export interface LlmMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface LlmToolChoice {
  /** The tool the model wants to call, and the input it suggests. */
  tool: string;
  input: Record<string, unknown>;
}

export class LlmError extends Error {
  constructor(
    readonly code: 'NOT_CONFIGURED' | 'TIMEOUT' | 'HTTP' | 'MALFORMED' | 'REFUSED',
    message: string,
  ) {
    super(message);
  }
}

/**
 * Short on purpose. This provider's latency is dominated by output length: a 300-token
 * budget took 11-38s, which cannot fit inside the API's 10s request cap, while a
 * 60-token budget with this prompt takes 3-5.5s. A prompt that costs the user a
 * timeout is not a better prompt.
 */
const SYSTEM_PROMPT = `Convert the sentence into one tool call. JSON only.
Choose one tool from the list; never invent a name. If none fits: {"tool":null}.
You cannot see the user's data.`;

export class LlmClient {
  constructor(private readonly config: LlmConfig | null) {}

  get configured(): boolean {
    return this.config !== null;
  }

  get model(): string | null {
    return this.config?.model ?? null;
  }

  /**
   * One completion, parsed into a tool choice.
   *
   * `tools` is the *names and descriptions* of registered tools — never their data.
   * The caller passes nothing else, which is what keeps this function from becoming a
   * place where user content leaks.
   */
  async chooseTool(question: string, tools: Array<{ name: string; description: string }>): Promise<LlmToolChoice | null> {
    if (!this.config) throw new LlmError('NOT_CONFIGURED', 'No LLM provider is configured');

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.config.timeoutMs);

    let response: Response;
    try {
      response = await fetch(`${this.config.baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.config.apiKey}`,
        },
        body: JSON.stringify({
          // The model comes from the pinned config, never from the request: a caller
          // cannot ask this deployment to use something else.
          model: this.config.model,
          temperature: 0,
          // 200, not 60: this model emits reasoning tokens that count against the
          // budget, and a 60-token cap produced empty content (the reasoning consumed
          // all of it). Latency here is driven by `response_format`, not by this.
          max_tokens: 200,
          // Reasoning off. This model otherwise spends 160-400 reasoning tokens before
          // writing one JSON line, which measured 4.8-9.4s per call -- right on the
          // edge of the API's 10s cap. With `reasoning_effort: none` the same answer
          // arrives in 2.6-3.2s with zero reasoning tokens. Choosing one tool from a
          // list does not need a chain of thought.
          reasoning_effort: 'none',
          // `response_format: json_object` is deliberately NOT sent. Measured on this
          // provider it costs 20-30s per call (23-35s against 3-5.5s without it), which
          // cannot fit in the API's 10s request cap. The prompt already asks for JSON
          // and the parser treats anything else as a refusal, so the mode buys nothing
          // and costs the user a timeout.
          messages: [
            { role: 'system', content: SYSTEM_PROMPT },
            {
              role: 'user',
              content: JSON.stringify({
                question,
                // Truncated: descriptions help the model choose, but every extra
                // token is latency the user pays for.
                tools: tools.map((tool) => ({
                  name: tool.name,
                  description: tool.description.slice(0, 60),
                })),
              }),
            } satisfies LlmMessage,
          ],
        }),
        signal: controller.signal,
      });
    } catch (error) {
      if ((error as Error).name === 'AbortError') {
        throw new LlmError('TIMEOUT', `Provider did not answer within ${this.config.timeoutMs}ms`);
      }
      throw new LlmError('HTTP', `Provider request failed: ${(error as Error).message}`);
    } finally {
      clearTimeout(timer);
    }

    if (!response.ok) {
      // The body may contain the provider's error text; it is not echoed to the user,
      // only the status, so a misconfigured key cannot leak into a response.
      throw new LlmError('HTTP', `Provider answered ${response.status}`);
    }

    const body = (await response.json().catch(() => null)) as
      | { choices?: Array<{ message?: { content?: string } }> }
      | null;
    const content = body?.choices?.[0]?.message?.content;
    if (typeof content !== 'string') throw new LlmError('MALFORMED', 'Provider returned no content');

    let parsed: { tool?: unknown; input?: unknown; arguments?: unknown; reason?: unknown };
    try {
      parsed = JSON.parse(content);
    } catch {
      throw new LlmError('MALFORMED', 'Provider did not return JSON');
    }

    if (parsed.tool === null || parsed.tool === undefined) {
      throw new LlmError('REFUSED', typeof parsed.reason === 'string' ? parsed.reason : 'No tool fits');
    }
    if (typeof parsed.tool !== 'string') throw new LlmError('MALFORMED', 'tool must be a string');
    if (!tools.some((tool) => tool.name === parsed.tool)) {
      // A hallucinated name is a refusal, not a call: the registry would reject it
      // anyway, and saying so here keeps the failure local and explainable.
      throw new LlmError('REFUSED', `Unknown tool: ${String(parsed.tool)}`);
    }

    // This model sometimes answers with `arguments` instead of `input` (the OpenAI
    // function-calling spelling). Accepting both costs nothing; refusing it would turn
    // a correct choice into a refusal over a key name.
    const raw = parsed.input ?? (parsed as { arguments?: unknown }).arguments;
    const input = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
    return { tool: parsed.tool, input };
  }

  /**
   * KAP-4 — the second mode: an augmented prompt in, natural-language text out.
   *
   * Same client, same pinned model, same timeout as `chooseTool()`; what differs is
   * the request body (temperature 0.3, 300 tokens, no JSON mode) and the fact that
   * the answer is prose the caller must validate before showing it to anyone.
   */
  async generateResponse(
    prompt: AugmentedPrompt,
    options: { maxTokens?: number; temperature?: number } = {},
  ): Promise<LlmTextResponse> {
    if (!this.config) throw new LlmError('NOT_CONFIGURED', 'No LLM provider is configured');

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.config.timeoutMs);

    let response: Response;
    try {
      response = await fetch(`${this.config.baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.config.apiKey}`,
        },
        body: JSON.stringify(buildGenerateBody(this.config.model, prompt, options)),
        signal: controller.signal,
      });
    } catch (error) {
      if ((error as Error).name === 'AbortError') {
        throw new LlmError('TIMEOUT', `Provider did not answer within ${this.config.timeoutMs}ms`);
      }
      throw new LlmError('HTTP', `Provider request failed: ${(error as Error).message}`);
    } finally {
      clearTimeout(timer);
    }

    if (!response.ok) {
      // Status only: an error body may echo the key.
      throw new LlmError('HTTP', `Provider answered ${response.status}`);
    }

    const body = (await response.json().catch(() => null)) as
      | { choices?: Array<{ message?: { content?: string } }>; usage?: { total_tokens?: number } }
      | null;
    const parsed = parseTextResponse(body, this.config.model);
    if (!parsed) throw new LlmError('MALFORMED', 'Provider returned no text');
    return parsed;
  }

  /**
   * A4 — the planner's completion: a system contract and a JSON payload in, one
   * JSON object out. Same pinned model, same timeout, `reasoning_effort: none` and
   * temperature 0 as `chooseTool()` — planning is extraction, not creativity, and
   * the budget is what keeps a planner timeout from turning the whole turn into a
   * 503 against the API's 10s cap.
   *
   * The parser tolerates a fenced block (`\u0060\u0060\u0060json … \u0060\u0060\u0060`) because this model
   * occasionally wraps JSON in one; anything else non-JSON is MALFORMED, which the
   * planner treats as a provider failure and falls back to the rules.
   */
  async completeJson(system: string, user: string, options: { maxTokens?: number } = {}): Promise<unknown> {
    if (!this.config) throw new LlmError('NOT_CONFIGURED', 'No LLM provider is configured');
    const maxTokens = options.maxTokens ?? 500;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.config.timeoutMs);

    let response: Response;
    try {
      response = await fetch(`${this.config.baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.config.apiKey}`,
        },
        body: JSON.stringify({
          model: this.config.model,
          temperature: 0,
          // snake_case: the OpenAI-compatible contract, like chooseTool() below.
          max_tokens: maxTokens,
          reasoning_effort: 'none',
          messages: [
            { role: 'system', content: system },
            { role: 'user', content: user },
          ] satisfies LlmMessage[],
        }),
        signal: controller.signal,
      });
    } catch (error) {
      if ((error as Error).name === 'AbortError') {
        throw new LlmError('TIMEOUT', `Provider did not answer within ${this.config.timeoutMs}ms`);
      }
      throw new LlmError('HTTP', `Provider request failed: ${(error as Error).message}`);
    } finally {
      clearTimeout(timer);
    }

    if (!response.ok) {
      // Status only: an error body may echo the key.
      throw new LlmError('HTTP', `Provider answered ${response.status}`);
    }

    const body = (await response.json().catch(() => null)) as
      | { choices?: Array<{ message?: { content?: string } }> }
      | null;
    const content = body?.choices?.[0]?.message?.content;
    if (typeof content !== 'string') throw new LlmError('MALFORMED', 'Provider returned no content');

    const text = content.trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '');
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new LlmError('MALFORMED', 'Provider did not return JSON');
    }
    return parsed;
  }
}
