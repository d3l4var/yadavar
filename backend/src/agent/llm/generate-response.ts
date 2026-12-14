/**
 * KAP-4 — extends LlmClient with a `generateResponse()` mode.
 *
 * A3.5 shipped `chooseTool()`: a narrow call that turns a sentence into a
 * tool choice (JSON). KAP-4 adds the second mode: `generateResponse()` takes
 * an AugmentedPrompt (system + user, built by KAP-3's prompt-builder) and
 * returns natural-language text — a counsel answer, a planning explanation,
 * a task breakdown suggestion.
 *
 * The two modes share the same client, the same config, the same pinned model,
 * and the same timeout. What differs is:
 *
 *   chooseTool:  temperature 0,    max_tokens 200,  expects JSON,  reasoning off
 *   generateResponse: temperature 0.3,  max_tokens 300,  expects text,   reasoning off
 *
 * `generateResponse` never sends `response_format: json_object` — measured on
 * this provider it costs 20-30s per call, which cannot fit in the 10s request
 * cap. The prompt already asks for text and the validator (KAP-3) catches
 * anything unsafe, so the mode buys nothing and costs the user a timeout.
 *
 * The caller (KAP-5 AgentAskService) is responsible for:
 *   1. building the prompt (KAP-3 prompt-builder)
 *   2. calling generateResponse()
 *   3. validating the response (KAP-3 validator)
 *   4. falling back to the local template if validation fails or the provider
 *      is unavailable
 */

import type { AugmentedPrompt } from '../knowledge/prompt-builder';

/**
 * The response from `generateResponse()` — text plus usage metadata.
 *
 * `tokensUsed` is the total (prompt + completion) so the caller can log it
 * for cost tracking without a second API call.
 */
export interface LlmTextResponse {
  text: string;
  tokensUsed: number | null;
  /** The model that answered — for audit. */
  model: string;
}

/**
 * Extends the existing LlmClient with a text-generation mode.
 *
 * This is a mixin-style extension: the existing `chooseTool()` method is
 * unchanged, and `generateResponse()` is added alongside it. The class is
 * still constructed the same way, with the same config.
 *
 * In the codebase, LlmClient already exists in llm-client.ts. KAP-4 adds
 * this method to it. This file defines the interface and the implementation
 * logic as a pure function, so it can be tested without the full class.
 */

/**
 * Builds the request body for `generateResponse()`.
 *
 * Pure function — no I/O. Exported so the test can verify the body shape
 * without mocking fetch.
 */
export function buildGenerateBody(
  model: string,
  prompt: AugmentedPrompt,
  options: { maxTokens?: number; temperature?: number } = {},
) {
  return {
    model,
    // 0.3, not 0: a counsel response should vary slightly so the user does
    // not see the identical sentence twice. 0 would be deterministic but
    // robotic; 0.3 is the measured sweet spot for this provider.
    temperature: options.temperature ?? 0.3,
    // 150, not 300: measured on this provider, a 300-token budget took 7.5s for a
    // 107-character answer and a 150-token budget took 4.5-5.9s for a longer one —
    // the budget is a ceiling the model overshoots with reasoning tokens, and the
    // only thing it reliably buys is latency. A 2-3 sentence Persian answer fits.
    max_tokens: options.maxTokens ?? 150,
    // Reasoning off — same as chooseTool. A counsel response does not need
    // a chain of thought, and reasoning tokens cost latency.
    reasoning_effort: 'none' as const,
    // NO response_format — measured 20-30s overhead on this provider.
    messages: [
      { role: 'system' as const, content: prompt.system },
      { role: 'user' as const, content: prompt.user },
    ],
  };
}

/**
 * Parses the provider's response into an LlmTextResponse.
 *
 * Pure function — exported for testing. Returns null when the response is
 * empty or malformed, so the caller can fall back to the local template.
 */
export function parseTextResponse(
  body: { choices?: Array<{ message?: { content?: string } }>; usage?: { total_tokens?: number } } | null,
  model: string,
): LlmTextResponse | null {
  const content = body?.choices?.[0]?.message?.content;
  if (typeof content !== 'string' || content.trim().length === 0) return null;

  return {
    text: content.trim(),
    tokensUsed: body?.usage?.total_tokens ?? null,
    model,
  };
}
