/**
 * PS1 — the adapter contract suite.
 *
 * Every adapter must pass this file before it may be registered. It exists
 * because "the provider returned something" is not evidence: the properties that
 * actually matter are that it declares its capabilities truthfully, that a local
 * adapter never opens a socket, that usage numbers are honest, and that failures
 * are typed.
 *
 * Run it against a new adapter by adding one line to ADAPTERS below.
 */

import { LocalExtractiveAdapter } from './adapters/local-extractive.adapter';
import {
  ModelAdapterError,
  estimateTokens,
  type ModelAdapter,
  type ModelInvocationInput,
} from './adapter';
import type { AiCapability } from './resolver';

const ADAPTERS: Array<() => ModelAdapter> = [() => new LocalExtractiveAdapter()];

const SAMPLE = 'جلسه تیم پروژه فردا ساعت ده صبح برگزار می‌شود و باید گزارش آماده شود.';
const OPTIONS = { deadline_ms: 5000, trace_id: 'contract-test' };

describe.each(ADAPTERS.map((factory) => [factory().provider_code, factory] as const))(
  'ModelAdapter contract — %s',
  (_name, factory) => {
    let adapter: ModelAdapter;

    beforeEach(() => {
      adapter = factory();
    });

    it('C1: declares its capabilities and refuses the rest with a typed error', async () => {
      expect(adapter.capabilities.length).toBeGreaterThan(0);
      for (const capability of adapter.capabilities) {
        const result = await adapter.invoke({ capability, text: SAMPLE }, OPTIONS);
        expect(result.output).toBeTruthy();
      }

      const unsupported = (['VISION', 'EMBEDDING', 'TOOL_CALLING', 'PLANNING'] as AiCapability[]).filter(
        (capability) => !adapter.capabilities.includes(capability),
      );
      for (const capability of unsupported) {
        await expect(adapter.invoke({ capability, text: SAMPLE }, OPTIONS)).rejects.toMatchObject({
          name: 'ModelAdapterError',
          code: 'CAPABILITY_UNSUPPORTED',
        });
      }
    });

    it('C2: makesNetworkCalls=false means no fetch is attempted', async () => {
      if (adapter.makesNetworkCalls) return; // an external adapter is allowed to call out
      const original = globalThis.fetch;
      const calls: string[] = [];
      // Poison fetch: any call is a contract violation, not a test failure to
      // be worked around.
      globalThis.fetch = ((input: unknown) => {
        calls.push(String(input));
        throw new Error('network access from a local adapter');
      }) as unknown as typeof fetch;
      try {
        await adapter.invoke({ capability: adapter.capabilities[0], text: SAMPLE }, OPTIONS);
        expect(calls).toEqual([]);
      } finally {
        globalThis.fetch = original;
      }
    });

    it('C3: is deterministic when it claims to be', async () => {
      if (!adapter.deterministic) return;
      const capability = adapter.capabilities[0];
      const first = await adapter.invoke({ capability, text: SAMPLE }, OPTIONS);
      const second = await adapter.invoke({ capability, text: SAMPLE }, OPTIONS);
      expect(second.output).toEqual(first.output);
      expect(second.confidence).toBe(first.confidence);
      expect(second.usage).toEqual(first.usage);
    });

    it('C4: reports honest usage', async () => {
      const result = await adapter.invoke({ capability: adapter.capabilities[0], text: SAMPLE }, OPTIONS);
      expect(Number.isInteger(result.usage.tokens_in)).toBe(true);
      expect(Number.isInteger(result.usage.tokens_out)).toBe(true);
      expect(result.usage.tokens_in).toBeGreaterThanOrEqual(0);
      expect(result.usage.tokens_out).toBeGreaterThanOrEqual(0);
      expect(result.usage.cost_usd).toBeGreaterThanOrEqual(0);
      if (!adapter.makesNetworkCalls) expect(result.usage.cost_usd).toBe(0);
    });

    it('C5: confidence is inside [0, 1]', async () => {
      for (const capability of adapter.capabilities) {
        const result = await adapter.invoke({ capability, text: SAMPLE }, OPTIONS);
        expect(result.confidence).toBeGreaterThanOrEqual(0);
        expect(result.confidence).toBeLessThanOrEqual(1);
      }
    });

    it('C6: refuses an input larger than its window before doing any work', async () => {
      const oversized = 'x'.repeat(adapter.max_input_tokens * 4 + 8);
      expect(estimateTokens(oversized)).toBeGreaterThan(adapter.max_input_tokens);
      await expect(adapter.invoke({ capability: adapter.capabilities[0], text: oversized }, OPTIONS)).rejects.toMatchObject({
        name: 'ModelAdapterError',
        code: 'INPUT_TOO_LARGE',
      });
    });

    it('C7: a spent deadline fails fast instead of hanging', async () => {
      await expect(
        adapter.invoke({ capability: adapter.capabilities[0], text: SAMPLE }, { deadline_ms: 0 }),
      ).rejects.toMatchObject({ name: 'ModelAdapterError', code: 'TIMEOUT' });
    });

    it('C8: every failure is a ModelAdapterError with a stable code', async () => {
      const failures = [
        adapter.invoke({ capability: 'VISION' as AiCapability, text: SAMPLE }, OPTIONS),
        adapter.invoke({ capability: adapter.capabilities[0], text: 'x'.repeat(adapter.max_input_tokens * 4 + 8) }, OPTIONS),
        adapter.invoke({ capability: adapter.capabilities[0], text: SAMPLE }, { deadline_ms: -1 }),
      ];
      for (const failure of failures) {
        await expect(failure).rejects.toBeInstanceOf(ModelAdapterError);
      }
    });

    it('C9: an empty input is answered, not crashed on', async () => {
      const input: ModelInvocationInput = { capability: adapter.capabilities[0], text: '' };
      const result = await adapter.invoke(input, OPTIONS);
      expect(result.usage.tokens_in).toBe(0);
      expect(result.confidence).toBeGreaterThanOrEqual(0);
    });
  },
);
