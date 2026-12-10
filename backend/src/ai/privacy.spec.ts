import { canProcess, denyMessage } from './privacy';

/**
 * P2.6 — the gate is pure, so the whole policy is testable without a database.
 * Each case is a sentence the API will actually return.
 */

const note = (over: Partial<{ privacy_level: string; ai_analysis_enabled: boolean; archived_at: Date | null }> = {}) => ({
  privacy_level: 'PUBLIC',
  ai_analysis_enabled: true,
  archived_at: null,
  ...over,
});

describe('canProcess', () => {
  it('refuses without consent, whatever the note says', () => {
    expect(canProcess(note(), { enabled: false })).toEqual({ allowed: false, reason: 'NO_CONSENT' });
    expect(canProcess(note(), null)).toEqual({ allowed: false, reason: 'NO_CONSENT' });
    expect(canProcess(null, { enabled: false })).toEqual({ allowed: false, reason: 'NO_CONSENT' });
  });

  it('allows a public note with consent', () => {
    expect(canProcess(note(), { enabled: true })).toEqual({ allowed: true });
    expect(canProcess(note({ privacy_level: 'STANDARD' }), { enabled: true })).toEqual({ allowed: true });
  });

  it('never analyses a private note, even with consent', () => {
    expect(canProcess(note({ privacy_level: 'PRIVATE' }), { enabled: true })).toEqual({
      allowed: false,
      reason: 'NOTE_PRIVATE',
    });
  });

  it('reports PRIVATE before opt-out, because that is the fact the user can act on', () => {
    expect(canProcess(note({ privacy_level: 'PRIVATE', ai_analysis_enabled: false }), { enabled: true })).toEqual({
      allowed: false,
      reason: 'NOTE_PRIVATE',
    });
  });

  it('honours a per-note opt-out', () => {
    expect(canProcess(note({ ai_analysis_enabled: false }), { enabled: true })).toEqual({
      allowed: false,
      reason: 'NOTE_OPT_OUT',
    });
  });

  it('skips archived notes', () => {
    expect(canProcess(note({ archived_at: new Date('2026-01-01T00:00:00Z') }), { enabled: true })).toEqual({
      allowed: false,
      reason: 'NOTE_ARCHIVED',
    });
  });

  it('has a readable sentence for every reason', () => {
    for (const reason of ['NO_CONSENT', 'NOTE_PRIVATE', 'NOTE_OPT_OUT', 'NOTE_ARCHIVED'] as const) {
      expect(denyMessage(reason).length).toBeGreaterThan(10);
    }
  });
});
