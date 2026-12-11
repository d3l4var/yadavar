/**
 * PS1.5 — the revision selector, tested without a database.
 *
 * The properties that matter are the ones that keep a stale or unverified claim
 * from serving traffic: support and verification are separate axes, an unknown
 * value never passes, and a private request never reaches an external provider.
 */

import {
  PROFILE_FOR_CAPABILITY,
  assertionIsUsable,
  compareRevisions,
  dataPolicyFailure,
  requirementFailure,
  revisionFailure,
  scoreRevision,
  selectRevision,
  type Assertion,
  type RevisionCandidate,
  type SelectionConstraints,
} from './resolver.v2';

const NOW = new Date('2026-12-10T12:00:00Z');

const assertion = (overrides: Partial<Assertion> = {}): Assertion => ({
  capability_key: 'SUMMARIZATION',
  support_level: 'SUPPORTED',
  verification_status: 'VERIFIED',
  quality_score: 0.8,
  quality_threshold: null,
  verified_at: new Date('2026-12-01T00:00:00Z'),
  expires_at: null,
  ...overrides,
});

const revision = (overrides: Partial<RevisionCandidate> = {}): RevisionCandidate => ({
  revision_id: 'rev-local',
  model_id: 'model-local',
  model_code: 'local-extractive-v1',
  provider_id: 'prov-local',
  provider_code: 'local-extractive',
  provider_kind: 'LOCAL',
  provider_active: true,
  model_enabled: true,
  revision_status: 'VERIFIED',
  adapter_id: 'local-extractive',
  adapter_contract_version: 'v1',
  context_window: 8000,
  max_output_tokens: 2000,
  cost_input_per_1k: 0,
  cost_output_per_1k: 0,
  health: 'UNKNOWN',
  data_policy: { retention: 'NONE', training_use: false },
  assertions: [assertion()],
  ...overrides,
});

const external = (overrides: Partial<RevisionCandidate> = {}): RevisionCandidate =>
  revision({
    revision_id: 'rev-ext',
    model_id: 'model-ext',
    model_code: 'vendor-large',
    provider_id: 'prov-ext',
    provider_code: 'vendor',
    provider_kind: 'EXTERNAL',
    context_window: 200000,
    cost_input_per_1k: 3,
    cost_output_per_1k: 15,
    data_policy: { retention: 'NONE', training_use: false },
    assertions: [assertion({ quality_score: 0.95 })],
    ...overrides,
  });

const constraints = (overrides: Partial<SelectionConstraints> = {}): SelectionConstraints => ({
  data_class: 'STANDARD',
  allows_external: false,
  required_data_properties: [],
  now: NOW,
  ...overrides,
});

const requirement = { capability_key: 'SUMMARIZATION', minimum_support: 'SUPPORTED' as const, minimum_score: null };

describe('assertion usability', () => {
  it('accepts a verified, unexpired assertion', () => {
    expect(assertionIsUsable(assertion(), NOW)).toBe(true);
  });

  it('rejects anything that is not VERIFIED', () => {
    for (const status of ['UNVERIFIED', 'TESTING', 'STALE', 'REVOKED'] as const) {
      expect(assertionIsUsable(assertion({ verification_status: status }), NOW)).toBe(false);
    }
  });

  it('rejects an expired assertion even when it is VERIFIED', () => {
    expect(assertionIsUsable(assertion({ expires_at: new Date('2026-12-09T00:00:00Z') }), NOW)).toBe(false);
  });

  it('rejects a VERIFIED assertion with no verification timestamp', () => {
    expect(assertionIsUsable(assertion({ verified_at: null }), NOW)).toBe(false);
  });
});

describe('requirementFailure', () => {
  it('passes when the requirement holds', () => {
    expect(requirementFailure(revision(), requirement, NOW)).toBeNull();
  });

  it('treats a missing assertion as unverified, not unsupported', () => {
    expect(requirementFailure(revision({ assertions: [] }), requirement, NOW)).toBe('CAPABILITY_UNVERIFIED');
  });

  it('treats an unknown support level as unsupported', () => {
    const candidate = revision({ assertions: [assertion({ support_level: 'UNKNOWN' })] });
    expect(requirementFailure(candidate, requirement, NOW)).toBe('CAPABILITY_UNVERIFIED');
  });

  it('accepts PARTIAL only when the profile asks for PARTIAL', () => {
    const candidate = revision({ assertions: [assertion({ support_level: 'PARTIAL' })] });
    expect(requirementFailure(candidate, requirement, NOW)).toBe('CAPABILITY_UNVERIFIED');
    expect(requirementFailure(candidate, { ...requirement, minimum_support: 'PARTIAL' }, NOW)).toBeNull();
  });

  it('enforces a minimum score', () => {
    const candidate = revision({ assertions: [assertion({ quality_score: 0.5 })] });
    expect(requirementFailure(candidate, { ...requirement, minimum_score: 0.85 }, NOW)).toBe('CAPABILITY_UNVERIFIED');
    expect(requirementFailure(candidate, { ...requirement, minimum_score: 0.4 }, NOW)).toBeNull();
  });

  it('reports stale evidence separately from missing evidence', () => {
    const candidate = revision({ assertions: [assertion({ verification_status: 'STALE' })] });
    expect(requirementFailure(candidate, requirement, NOW)).toBe('REGISTRY_STALE');
  });

  it('fails a declared threshold that the score does not clear', () => {
    const candidate = revision({ assertions: [assertion({ quality_score: 0.6, quality_threshold: 0.7 })] });
    expect(requirementFailure(candidate, requirement, NOW)).toBe('CAPABILITY_UNVERIFIED');
  });
});

describe('dataPolicyFailure', () => {
  it('never sends a private request to an external provider', () => {
    expect(dataPolicyFailure(external(), constraints({ data_class: 'PRIVATE_LOCAL_ONLY', allows_external: true }))).toBe(
      'DATA_POLICY_MISMATCH',
    );
  });

  it('refuses an external provider the account is not entitled to', () => {
    expect(dataPolicyFailure(external(), constraints({ allows_external: false }))).toBe('DATA_POLICY_MISMATCH');
  });

  it('refuses an external provider with no data policy on record', () => {
    expect(dataPolicyFailure(external({ data_policy: null }), constraints({ allows_external: true }))).toBe(
      'DATA_POLICY_MISMATCH',
    );
  });

  it('treats an unknown required property as a mismatch', () => {
    expect(dataPolicyFailure(revision(), constraints({ required_data_properties: ['deletion_supported'] }))).toBe(
      'DATA_POLICY_MISMATCH',
    );
  });

  it('honours the profile data-class restriction', () => {
    const local = revision();
    expect(dataPolicyFailure(local, constraints({ allowed_data_classes: ['PUBLIC'] }))).toBe('DATA_POLICY_MISMATCH');
    expect(dataPolicyFailure(local, constraints({ allowed_data_classes: ['PUBLIC', 'STANDARD'] }))).toBeNull();
  });

  it('accepts a required property that is explicitly true', () => {
    expect(
      dataPolicyFailure(revision({ data_policy: { deletion_supported: true } }), constraints({ required_data_properties: ['deletion_supported'] })),
    ).toBeNull();
  });
});

describe('revisionFailure', () => {
  it('refuses a revision that is not VERIFIED', () => {
    for (const status of ['DRAFT', 'TESTING', 'SUSPENDED', 'DEPRECATED', 'RETIRED'] as const) {
      expect(revisionFailure(revision({ revision_status: status }), [requirement], constraints())).toBe('CAPABILITY_UNVERIFIED');
    }
  });

  it('refuses a suspended provider or a disabled model', () => {
    expect(revisionFailure(revision({ provider_active: false }), [requirement], constraints())).toBe('PROVIDER_SUSPENDED');
    expect(revisionFailure(revision({ model_enabled: false }), [requirement], constraints())).toBe('PROVIDER_SUSPENDED');
  });

  it('refuses a revision whose health is UNAVAILABLE', () => {
    expect(revisionFailure(revision({ health: 'UNAVAILABLE' }), [requirement], constraints())).toBe('PROVIDER_SUSPENDED');
  });

  it('allows DEGRADED health', () => {
    expect(revisionFailure(revision({ health: 'DEGRADED' }), [requirement], constraints())).toBeNull();
  });

  it('refuses content larger than the window', () => {
    expect(revisionFailure(revision(), [requirement], constraints({ estimated_input_tokens: 9000 }))).toBe('CONTEXT_TOO_SMALL');
  });
});

describe('scoreRevision', () => {
  it('prefers quality over cost', () => {
    const cheap = revision({ cost_input_per_1k: 0, assertions: [assertion({ quality_score: 0.6 })] });
    const good = revision({ cost_input_per_1k: 1, assertions: [assertion({ quality_score: 0.9 })] });
    expect(scoreRevision(good, [requirement])).toBeGreaterThan(scoreRevision(cheap, [requirement]));
  });

  it('prefers local over external at equal quality and cost', () => {
    const local = revision({ assertions: [assertion({ quality_score: 0.8 })] });
    const remote = external({ cost_input_per_1k: 0, cost_output_per_1k: 0, assertions: [assertion({ quality_score: 0.8 })] });
    expect(compareRevisions(local, remote, [requirement])).toBeLessThan(0);
  });

  it('sorts an unknown cost last instead of treating it as free', () => {
    const unknown = revision({ revision_id: 'rev-unknown', cost_input_per_1k: null, cost_output_per_1k: null });
    const free = revision({ revision_id: 'rev-free', cost_input_per_1k: 0, cost_output_per_1k: 0 });
    expect(compareRevisions(free, unknown, [requirement])).toBeLessThan(0);
  });
});

describe('selectRevision', () => {
  it('chooses the only eligible revision', () => {
    const outcome = selectRevision([revision()], [requirement], constraints());
    expect(outcome.ok).toBe(true);
    if (outcome.ok) expect(outcome.chosen.revision_id).toBe('rev-local');
  });

  it('never routes a private request to an external revision, even as a fallback', () => {
    const outcome = selectRevision(
      [external(), revision({ revision_id: 'rev-local-2' })],
      [requirement],
      constraints({ data_class: 'PRIVATE_LOCAL_ONLY', allows_external: true }),
    );
    expect(outcome.ok).toBe(true);
    if (outcome.ok) expect(outcome.chosen.provider_kind).toBe('LOCAL');
    expect(outcome.rejected).toEqual([{ revision_id: 'rev-ext', reason: 'DATA_POLICY_MISMATCH' }]);
  });

  it('picks the higher-quality revision when the account is entitled', () => {
    const outcome = selectRevision([revision(), external()], [requirement], constraints({ allows_external: true }));
    expect(outcome.ok).toBe(true);
    if (outcome.ok) expect(outcome.chosen.revision_id).toBe('rev-ext');
  });

  it('reports the most informative failure', () => {
    const outcome = selectRevision([external()], [requirement], constraints({ allows_external: false }));
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) expect(outcome.reason).toBe('DATA_POLICY_MISMATCH');
  });

  it('says NO_ELIGIBLE_MODEL for an empty catalogue', () => {
    const outcome = selectRevision([], [requirement], constraints());
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) expect(outcome.reason).toBe('NO_ELIGIBLE_MODEL');
  });

  it('is deterministic for the same snapshot', () => {
    const a = revision({ revision_id: 'rev-a', assertions: [assertion({ quality_score: 0.7 })] });
    const b = revision({ revision_id: 'rev-b', assertions: [assertion({ quality_score: 0.7 })] });
    const forward = selectRevision([a, b], [requirement], constraints());
    const backward = selectRevision([b, a], [requirement], constraints());
    expect(forward.ok && backward.ok && forward.chosen.revision_id).toBe(
      backward.ok && forward.ok ? backward.chosen.revision_id : null,
    );
  });
});

describe('profile mapping', () => {
  it('maps every PS1 capability onto a profile', () => {
    expect(PROFILE_FOR_CAPABILITY.SUMMARY).toBe('note_summarization');
    expect(PROFILE_FOR_CAPABILITY.SUGGESTED_LABELS).toBe('quick_capture_parse');
    expect(PROFILE_FOR_CAPABILITY.SUGGESTED_ACTIONS).toBe('quick_capture_parse');
    expect(PROFILE_FOR_CAPABILITY.SEMANTIC_INDEX).toBe('semantic_indexing');
  });
});
