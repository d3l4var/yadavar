/**
 * PS1 — catalogue loading and candidate ordering, against a fake Prisma.
 *
 * The registry's job is ordering, not deciding: it must put the rule's preferred
 * model first, its fallback second, and still expose anything else capable as a
 * last resort. These tests pin that down without a database.
 */

import { ModelCapabilityRegistryService } from './registry.service';

interface FakeRows {
  models: unknown[];
  rules: unknown[];
}

function fakePrisma(rows: FakeRows) {
  const calls: string[] = [];
  return {
    calls,
    $queryRaw: jest.fn((strings: TemplateStringsArray) => {
      const sql = strings.join('?');
      calls.push(sql);
      if (sql.includes('FROM ai_routing_rules')) return Promise.resolve(rows.rules);
      return Promise.resolve(rows.models);
    }),
  };
}

const modelRow = (overrides: Record<string, unknown> = {}) => ({
  model_id: 'm1',
  model_code: 'local-extractive-v1',
  model_status: 'ACTIVE',
  model_enabled: true,
  context_window: 8000,
  max_input_tokens: 8000,
  cost_input_per_1k: '0',
  cost_output_per_1k: '0',
  provider_id: 'p1',
  provider_code: 'local-extractive',
  provider_kind: 'LOCAL',
  provider_enabled: true,
  capability: 'SUMMARY',
  support: 'NATIVE',
  quality_tier: 2,
  ...overrides,
});

describe('ModelCapabilityRegistryService', () => {
  it('loads the catalogue once and serves it from the snapshot', async () => {
    const prisma = fakePrisma({ models: [modelRow()], rules: [] });
    const registry = new ModelCapabilityRegistryService(prisma as never);

    await registry.get();
    await registry.get();
    // One query for models, one for rules — not four.
    expect(prisma.$queryRaw).toHaveBeenCalledTimes(2);
  });

  it('reloads after invalidate()', async () => {
    const prisma = fakePrisma({ models: [modelRow()], rules: [] });
    const registry = new ModelCapabilityRegistryService(prisma as never);

    await registry.get();
    registry.invalidate();
    await registry.get();
    expect(prisma.$queryRaw).toHaveBeenCalledTimes(4);
  });

  it('shares one in-flight load between concurrent callers', async () => {
    const prisma = fakePrisma({ models: [modelRow()], rules: [] });
    const registry = new ModelCapabilityRegistryService(prisma as never);

    await Promise.all([registry.get(), registry.get(), registry.get()]);
    expect(prisma.$queryRaw).toHaveBeenCalledTimes(2);
  });

  it('puts the rule preferred model first and its fallback second', async () => {
    const prisma = fakePrisma({
      models: [
        modelRow(),
        modelRow({ model_id: 'm2', model_code: 'other-model', provider_code: 'other', quality_tier: 5 }),
      ],
      rules: [
        {
          capability: 'SUMMARY',
          data_class: 'STANDARD',
          preferred_model_id: 'm1',
          fallback_model_id: 'm2',
          max_cost_per_call: null,
        },
      ],
    });
    const registry = new ModelCapabilityRegistryService(prisma as never);

    const candidates = await registry.candidatesFor('SUMMARY', 'STANDARD');
    expect(candidates.map((c) => `${c.role}:${c.model_code}`)).toEqual([
      'PREFERRED:local-extractive-v1',
      'FALLBACK:other-model',
    ]);
  });

  it('falls back to the whole catalogue when no rule is active', async () => {
    const prisma = fakePrisma({ models: [modelRow(), modelRow({ model_id: 'm2', model_code: 'second' })], rules: [] });
    const registry = new ModelCapabilityRegistryService(prisma as never);

    const candidates = await registry.candidatesFor('SUMMARY', 'PUBLIC');
    expect(candidates).toHaveLength(2);
    expect(candidates.every((c) => c.role === 'PREFERRED')).toBe(true);
  });

  it('only returns rows that declare the requested capability', async () => {
    const prisma = fakePrisma({
      models: [modelRow(), modelRow({ model_id: 'm2', model_code: 'vision-only', capability: 'VISION' })],
      rules: [],
    });
    const registry = new ModelCapabilityRegistryService(prisma as never);

    const candidates = await registry.candidatesFor('SUMMARY', 'PUBLIC');
    expect(candidates.map((c) => c.model_code)).toEqual(['local-extractive-v1']);
  });

  it('lists the capabilities the catalogue can actually serve', async () => {
    const prisma = fakePrisma({
      models: [
        modelRow(),
        modelRow({ capability: 'SUGGESTED_LABELS' }),
        modelRow({ model_id: 'm3', model_code: 'off', model_enabled: false, capability: 'VISION' }),
      ],
      rules: [],
    });
    const registry = new ModelCapabilityRegistryService(prisma as never);

    expect(await registry.capabilities()).toEqual(['SUGGESTED_LABELS', 'SUMMARY']);
  });

  it('converts numeric strings from PostgreSQL into numbers', async () => {
    const prisma = fakePrisma({
      models: [modelRow({ cost_input_per_1k: '3.500000', cost_output_per_1k: '15.000000' })],
      rules: [],
    });
    const registry = new ModelCapabilityRegistryService(prisma as never);

    const [candidate] = await registry.candidatesFor('SUMMARY', 'PUBLIC');
    expect(candidate.cost_input_per_1k).toBe(3.5);
    expect(candidate.cost_output_per_1k).toBe(15);
  });
});
