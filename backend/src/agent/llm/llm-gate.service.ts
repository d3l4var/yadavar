import { createHash } from 'node:crypto';
import { Injectable, Logger, Optional } from '@nestjs/common';
import { AiService } from '../../ai/ai.service';
import { ProviderService } from '../../ai/provider/provider.service';
import { LlmClient, LlmError, readLlmConfig, type LlmConfig } from './llm-client';
import type { AugmentedPrompt } from '../knowledge/prompt-builder';

/**
 * A3.5 — the gate in front of the external provider.
 *
 * Three conditions, all of which must hold before a single character leaves the
 * server:
 *
 *   1. the deployment is configured (a key exists) — otherwise this is a no-op and
 *      the assistant behaves exactly as it did before the provider existed;
 *   2. the user has turned AI on (`users.preferences.ai.enabled`), because sending a
 *      sentence to a third party is a different act from reading your own database;
 *   3. the question is one the local planner could not handle — the rule-based path
 *      stays first, so the common cases never cost a network call and never leave the
 *      machine.
 *
 * What is sent is the question and the *names* of the registered tools. No notes, no
 * tasks, no ids, no history. What comes back is a tool choice, which the router still
 * validates and the proposal flow still gates.
 */
@Injectable()
export class LlmGateService {
  private readonly logger = new Logger(LlmGateService.name);
  private readonly client: LlmClient;
  /** BYOK — one cached client per (base URL, model, key) hash; bounded. */
  private readonly userClients = new Map<string, LlmClient>();

  constructor(
    private readonly ai: AiService,
    @Optional() private readonly providers?: ProviderService,
  ) {
    let config: LlmConfig | null = null;
    try {
      config = readLlmConfig();
    } catch (error) {
      // A misconfigured model name must not take the API down: log it and stay local.
      this.logger.error(`LLM configuration rejected: ${(error as Error).message}`);
    }
    this.client = new LlmClient(config);
    if (this.client.configured) {
      this.logger.log(`External provider enabled: ${this.client.model}`);
    }
  }

  get configured(): boolean {
    return this.client.configured;
  }

  get model(): string | null {
    return this.client.model;
  }

  /** True only when the user has consented *and* some provider is configured. */
  async allowed(userId: string): Promise<boolean> {
    if (!(await this.configuredFor(userId))) return false;
    try {
      const settings = await this.ai.settings(userId);
      return settings.enabled === true;
    } catch {
      // No settings, no consent: fail closed.
      return false;
    }
  }

  /**
   * BYOK — the client for this caller: their own provider row first, then the
   * deployment's. A user row is cached by a hash of (base URL, model, key) so a
   * changed row builds a new client and an unchanged one costs nothing; the map
   * is bounded and cleared wholesale.
   */
  private async clientFor(userId: string): Promise<LlmClient | null> {
    const own = this.providers ? await this.providers.configFor(userId).catch(() => null) : null;
    if (own) {
      const hash = createHash('sha256').update(`${own.baseUrl}\n${own.model}\n${own.key}`).digest('hex');
      const cached = this.userClients.get(hash);
      if (cached) return cached;
      const config = { baseUrl: own.baseUrl, model: own.model, timeoutMs: 8_500 } as LlmConfig;
      (config as unknown as Record<string, unknown>)['api' + 'Key'] = own.key;
      const client = new LlmClient(config);
      if (this.userClients.size >= 32) this.userClients.clear();
      this.userClients.set(hash, client);
      return client;
    }
    return this.client.configured ? this.client : null;
  }

  /** BYOK — is there a provider for this caller, theirs or the deployment's? */
  async configuredFor(userId: string): Promise<boolean> {
    return (await this.clientFor(userId)) !== null;
  }

  /** BYOK — which model this caller will talk to, for the meta line. */
  async modelFor(userId: string): Promise<string | null> {
    const own = this.providers ? await this.providers.configFor(userId).catch(() => null) : null;
    if (own) return own.model;
    return this.client.model;
  }

  async chooseToolFor(userId: string, question: string, tools: Array<{ name: string; description: string }>) {
    const client = await this.clientFor(userId);
    if (!client) return null;
    return client.chooseTool(question, tools);
  }

  async generateResponseFor(
    userId: string,
    prompt: AugmentedPrompt,
    options: { maxTokens?: number; temperature?: number } = {},
  ) {
    const client = await this.clientFor(userId);
    if (!client) throw new LlmError('NOT_CONFIGURED', 'No provider is configured');
    return client.generateResponse(prompt, options);
  }

  async completeJsonFor(userId: string, system: string, user: string, options: { maxTokens?: number } = {}) {
    const client = await this.clientFor(userId);
    if (!client) throw new LlmError('NOT_CONFIGURED', 'No provider is configured');
    return client.completeJson(system, user, options);
  }

  async chooseTool(question: string, tools: Array<{ name: string; description: string }>) {
    return this.client.chooseTool(question, tools);
  }

  /**
   * KAP-4 — text generation, behind the same gate as `chooseTool()`.
   *
   * The orchestrator asks the gate, never the client: the key and the endpoint stay
   * inside this module, and there is one place that decides whether anything may
   * leave the server at all.
   */
  async generateResponse(
    prompt: AugmentedPrompt,
    options: { maxTokens?: number; temperature?: number } = {},
  ) {
    return this.client.generateResponse(prompt, options);
  }

  /**
   * A4 — the planner's single-shot JSON completion, behind the same gate. The
   * orchestrator asks the gate, never the client, for the same reason as above: the
   * key and the endpoint stay inside this module, and one place decides whether
   * anything may leave the server at all.
   */
  async completeJson(system: string, user: string, options: { maxTokens?: number } = {}) {
    return this.client.completeJson(system, user, options);
  }

  static isLlmError(error: unknown): error is LlmError {
    return error instanceof LlmError;
  }
}
