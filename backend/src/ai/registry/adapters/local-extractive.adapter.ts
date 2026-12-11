/**
 * PS1 — the adapter for the only provider that exists today.
 *
 * It is a thin, honest wrapper around P2.6's `LocalExtractiveProvider`: the
 * extractive logic stays where it was (and keeps its tests), while this class
 * adds the contract the registry needs — async, capability-declaring, usage and
 * cost reporting, deadline and window checks.
 *
 * `makesNetworkCalls = false` is a promise the contract suite verifies by
 * poisoning `fetch`.
 */

import { LocalExtractiveProvider, type AnalysisType } from '../../provider';
import {
  ModelAdapterError,
  clampConfidence,
  estimateTokens,
  type ModelAdapter,
  type ModelInvocationInput,
  type ModelInvocationOptions,
  type ModelInvocationResult,
} from '../adapter';
import type { AiCapability } from '../resolver';

/** Registry capabilities that map onto P2.6's analysis types, 1:1 by name. */
const SUPPORTED: readonly AiCapability[] = ['SUMMARY', 'SUGGESTED_LABELS', 'SUGGESTED_ACTIONS'];

export class LocalExtractiveAdapter implements ModelAdapter {
  readonly provider_code = 'local-extractive';
  readonly model_code = 'local-extractive-v1';
  readonly capabilities = SUPPORTED;
  readonly makesNetworkCalls = false;
  readonly deterministic = true;
  readonly max_input_tokens = 8000;

  private readonly provider = new LocalExtractiveProvider();

  async invoke(input: ModelInvocationInput, options: ModelInvocationOptions): Promise<ModelInvocationResult> {
    const started = Date.now();

    if (!this.capabilities.includes(input.capability)) {
      throw new ModelAdapterError('CAPABILITY_UNSUPPORTED', `local-extractive cannot ${input.capability}`, {
        capability: input.capability,
        supported: [...this.capabilities],
      });
    }

    const tokensIn = estimateTokens(`${input.title ?? ''} ${input.text}`);
    if (tokensIn > this.max_input_tokens) {
      throw new ModelAdapterError('INPUT_TOO_LARGE', 'input exceeds the model window', {
        tokens_in: tokensIn,
        max_input_tokens: this.max_input_tokens,
      });
    }

    // The work is synchronous and bounded, so the deadline is a guard rather
    // than a race: refuse to start when there is no budget left, and refuse to
    // report a result that overran.
    if (options.deadline_ms <= 0) {
      throw new ModelAdapterError('TIMEOUT', 'no time budget left', { deadline_ms: options.deadline_ms });
    }

    const output = this.provider.analyze({
      text: input.text,
      title: input.title ?? null,
      type: input.capability as AnalysisType,
    });

    const elapsed = Date.now() - started;
    if (elapsed > options.deadline_ms) {
      throw new ModelAdapterError('TIMEOUT', 'adapter exceeded its deadline', {
        elapsed_ms: elapsed,
        deadline_ms: options.deadline_ms,
      });
    }

    return {
      output: output.result,
      confidence: clampConfidence(output.confidence),
      usage: {
        tokens_in: tokensIn,
        // The extractive answer is a slice of the input, never longer than it.
        tokens_out: Math.min(tokensIn, estimateTokens(JSON.stringify(output.result))),
        cost_usd: 0,
      },
      provider_request_id: null,
    };
  }
}
