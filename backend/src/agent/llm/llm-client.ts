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
  const timeoutMs = Number(env.LLM_TIMEOUT_MS ?? 20_000);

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
    timeoutMs: Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : 20_000,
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

const SYSTEM_PROMPT = `You convert one Persian or English sentence into a single tool call.
Rules:
- Choose exactly one tool from the list. Never invent a tool name.
- If no tool fits, answer with {"tool": null, "reason": "<short reason>"}.
- Never add fields the tool's schema does not declare.
- Answer with JSON only: {"tool": "<name>", "input": { ... }}.
- You do not have access to the user's data. Do not pretend to.`;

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
          max_tokens: 300,
          response_format: { type: 'json_object' },
          messages: [
            { role: 'system', content: SYSTEM_PROMPT },
            {
              role: 'user',
              content: JSON.stringify({
                question,
                tools: tools.map((tool) => ({ name: tool.name, description: tool.description })),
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

    let parsed: { tool?: unknown; input?: unknown; reason?: unknown };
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

    const input = parsed.input && typeof parsed.input === 'object' ? (parsed.input as Record<string, unknown>) : {};
    return { tool: parsed.tool, input };
  }
}
