/**
 * PS1 — resolution is pure, so it is tested without a database, a provider or a
 * network. Every case here is a decision the product promises:
 * privacy beats entitlement, the rule's chain beats the catalogue, and the order
 * is stable enough to assert.
 */

import {
  compareCandidates,
  dataClassForNote,
  estimateCost,
  externalAllowedFor,
  rejectReason,
  resolveModel,
  type ModelCandidate,
  type ResolveRequest,
} from './resolver';

const base = (overrides: Partial<ModelCandidate> = {}): ModelCandidate => ({
  model_id: 'm-local',
  model_code: 'local-extractive-v1',
  provider_id: 'p-local',
  provider_code: 'local-extractive',
  provider_kind: 'LOCAL',
  provider_enabled: true,
  model_enabled: true,
  model_status: 'ACTIVE',
  capability: 'SUMMARY',
  support: 'NATIVE',
  quality_tier: 2,
  max_input_tokens: 8000,
  context_window: 8000,
  cost_input_per_1k: 0,
  cost_output_per_1k: 0,
  role: 'PREFERRED',
  max_cost_per_call: null,
  ...overrides,
});

const external = (overrides: Partial<ModelCandidate> = {}): ModelCandidate =>
  base({
    model_id: 'm-ext',
    model_code: 'vendor-large',
    provider_id: 'p-ext',
    provider_code: 'vendor',
    provider_kind: 'EXTERNAL',
    quality_tier: 5,
    max_input_tokens: 200_000,
    context_window: 200_000,
    cost_input_per_1k: 3,
    cost_output_per_1k: 15,
    ...overrides,
  });

const request = (overrides: Partial<ResolveRequest> = {}): ResolveRequest => ({
  capability: 'SUMMARY',
  data_class: 'STANDARD',
  allows_external: false,
  allowed_capabilities: ['SUMMARY', 'SUGGESTED_LABELS', 'SUGGESTED_ACTIONS'],
  ...overrides,
});

describe('data class mapping', () => {
  it('maps a note privacy level onto the registry vocabulary', () => {
    expect(dataClassForNote('PRIVATE')).toBe('PRIVATE_LOCAL_ONLY');
    expect(dataClassForNote('PUBLIC')).toBe('PUBLIC');
    expect(dataClassForNote('STANDARD')).toBe('STANDARD');
  });

  it('treats an unknown level as the conservative one', () => {
    expect(dataClassForNote('WHATEVER')).toBe('STANDARD');
  });

  it('never allows an external provider for PRIVATE_LOCAL_ONLY', () => {
    expect(externalAllowedFor('PRIVATE_LOCAL_ONLY')).toBe(false);
    expect(externalAllowedFor('STANDARD')).toBe(true);
    expect(externalAllowedFor('PUBLIC')).toBe(true);
  });
});

describe('rejectReason', () => {
  it('accepts a healthy local candidate', () => {
    expect(rejectReason(base(), request())).toBeNull();
  });

  it('refuses a capability the plan does not include', () => {
    expect(rejectReason(base(), request({ capability: 'PLANNING', allowed_capabilities: ['SUMMARY'] }))).toBe(
      'CAPABILITY_NOT_IN_PLAN',
    );
  });

  it('refuses a disabled provider and a disabled model separately', () => {
    expect(rejectReason(base({ provider_enabled: false }), request())).toBe('PROVIDER_DISABLED');
    expect(rejectReason(base({ model_enabled: false }), request())).toBe('MODEL_DISABLED');
  });

  it('refuses a retired model', () => {
    expect(rejectReason(base({ model_status: 'RETIRED' }), request())).toBe('MODEL_RETIRED');
  });

  it('refuses an UNSUPPORTED capability row', () => {
    expect(rejectReason(base({ support: 'UNSUPPORTED' }), request())).toBe('CAPABILITY_UNSUPPORTED');
  });

  it('refuses an external provider for private content even when entitled', () => {
    expect(
      rejectReason(external(), request({ data_class: 'PRIVATE_LOCAL_ONLY', allows_external: true })),
    ).toBe('EXTERNAL_FORBIDDEN_FOR_DATA_CLASS');
  });

  it('refuses an external provider when the plan does not allow it', () => {
    expect(rejectReason(external(), request({ allows_external: false }))).toBe('EXTERNAL_NOT_ENTITLED');
  });

  it('refuses a model whose window is smaller than the payload', () => {
    expect(rejectReason(base({ max_input_tokens: 100 }), request({ estimated_input_tokens: 500 }))).toBe(
      'CONTEXT_TOO_SMALL',
    );
  });

  it('falls back to the context window when max_input_tokens is unknown', () => {
    expect(
      rejectReason(base({ max_input_tokens: null, context_window: 100 }), request({ estimated_input_tokens: 500 })),
    ).toBe('CONTEXT_TOO_SMALL');
  });

  it('refuses a model that would exceed the rule cost ceiling', () => {
    const priced = external({ max_cost_per_call: 0.0001, role: 'PREFERRED' });
    expect(rejectReason(priced, request({ allows_external: true, estimated_input_tokens: 10_000 }))).toBe(
      'COST_ABOVE_RULE_LIMIT',
    );
  });
});

describe('cost estimate', () => {
  it('is zero for a free model', () => {
    expect(estimateCost(base(), 100_000, 10_000)).toBe(0);
  });

  it('prices input and output separately', () => {
    // 10k in @3/1k = 30, 2k out @15/1k = 30
    expect(estimateCost(external(), 10_000, 2_000)).toBe(60);
  });
});

describe('ordering', () => {
  it('puts the preferred role first, then local, then quality', () => {
    const candidates = [
      external({ role: 'FALLBACK' }),
      base({ role: 'FALLBACK', quality_tier: 4 }),
      base({ role: 'PREFERRED' }),
      external({ role: 'PREFERRED', model_code: 'vendor-small', quality_tier: 3 }),
    ];
    const sorted = [...candidates].sort(compareCandidates).map((c) => `${c.role}:${c.provider_kind}:${c.model_code}`);
    expect(sorted[0]).toBe('PREFERRED:LOCAL:local-extractive-v1');
    expect(sorted[1]).toBe('PREFERRED:EXTERNAL:vendor-small');
    expect(sorted[2]).toBe('FALLBACK:LOCAL:local-extractive-v1');
  });

  it('prefers NATIVE over PROMPTED at the same tier', () => {
    const native = base({ model_code: 'b-native', support: 'NATIVE' });
    const prompted = base({ model_code: 'a-prompted', support: 'PROMPTED' });
    expect([prompted, native].sort(compareCandidates)[0].model_code).toBe('b-native');
  });

  it('breaks a full tie by model_code so the result is reproducible', () => {
    const a = base({ model_code: 'aaa' });
    const b = base({ model_code: 'bbb' });
    expect([b, a].sort(compareCandidates)[0].model_code).toBe('aaa');
  });
});

describe('resolveModel', () => {
  it('chooses the only capable model', () => {
    const outcome = resolveModel([base()], request());
    expect(outcome.ok).toBe(true);
    if (outcome.ok) expect(outcome.chosen.model_code).toBe('local-extractive-v1');
  });

  it('never routes private content to an external model, even as a fallback', () => {
    const outcome = resolveModel([external(), base({ role: 'FALLBACK' })], request({ data_class: 'PRIVATE_LOCAL_ONLY', allows_external: true }));
    expect(outcome.ok).toBe(true);
    if (outcome.ok) expect(outcome.chosen.provider_kind).toBe('LOCAL');
    expect(outcome.rejected).toEqual([{ model_code: 'vendor-large', reason: 'EXTERNAL_FORBIDDEN_FOR_DATA_CLASS' }]);
  });

  it('reports the most informative reason when nothing is usable', () => {
    const outcome = resolveModel([external()], request({ allows_external: false }));
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) expect(outcome.reason).toBe('EXTERNAL_NOT_ENTITLED');
  });

  it('prefers the entitlement explanation over the model one', () => {
    const outcome = resolveModel(
      [external(), base({ model_enabled: false })],
      request({ allows_external: false }),
    );
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) expect(outcome.reason).toBe('EXTERNAL_NOT_ENTITLED');
  });

  it('says NO_CAPABLE_MODEL when the catalogue is empty', () => {
    const outcome = resolveModel([], request());
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) expect(outcome.reason).toBe('NO_CAPABLE_MODEL');
  });

  it('records why each candidate was rejected', () => {
    const outcome = resolveModel(
      [base(), base({ model_code: 'retired-one', model_status: 'RETIRED' }), external()],
      request(),
    );
    expect(outcome.rejected).toEqual(
      expect.arrayContaining([
        { model_code: 'retired-one', reason: 'MODEL_RETIRED' },
        { model_code: 'vendor-large', reason: 'EXTERNAL_NOT_ENTITLED' },
      ]),
    );
  });

  it('is order-independent for the same candidate set', () => {
    const candidates = [base(), external(), base({ model_code: 'zzz', quality_tier: 5 })];
    const forward = resolveModel(candidates, request({ allows_external: true }));
    const backward = resolveModel([...candidates].reverse(), request({ allows_external: true }));
    expect(forward.ok && backward.ok && forward.chosen.model_code).toBe(
      backward.ok && forward.ok ? backward.chosen.model_code : null,
    );
  });
});
