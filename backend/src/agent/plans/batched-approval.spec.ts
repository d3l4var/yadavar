/**
 * AX-3 — batched-approval tests
 *
 * Tests for the pure helpers: shouldGenerateUndoToken, classifyUndo.
 */
import { describe, it, expect } from '@jest/globals';
import {
  shouldGenerateUndoToken,
  generateUndoToken,
  classifyUndo,
} from './batched-approval';
import type { StepResult } from './plan-executor';

function makeStep(overrides: Partial<StepResult> = {}): StepResult {
  return {
    index: 0,
    tool: 'tasks.create',
    kind: 'write',
    status: 'OK',
    result: { id: 'uuid-1' },
    error: null,
    proposal_id: null,
    tool_call_id: null,
    ...overrides,
  };
}

describe('shouldGenerateUndoToken', () => {
  it('returns true when at least one write step is OK', () => {
    const steps = [makeStep({ kind: 'write', status: 'OK' })];
    expect(shouldGenerateUndoToken(steps)).toBe(true);
  });

  it('returns false when only read steps', () => {
    const steps = [makeStep({ kind: 'read', status: 'OK' })];
    expect(shouldGenerateUndoToken(steps)).toBe(false);
  });

  it('returns false when all write steps failed', () => {
    const steps = [makeStep({ kind: 'write', status: 'FAILED' })];
    expect(shouldGenerateUndoToken(steps)).toBe(false);
  });

  it('returns false for empty steps', () => {
    expect(shouldGenerateUndoToken([])).toBe(false);
  });

  it('returns true with mixed OK and failed write steps', () => {
    const steps = [
      makeStep({ kind: 'write', status: 'OK' }),
      makeStep({ kind: 'write', status: 'FAILED' }),
    ];
    expect(shouldGenerateUndoToken(steps)).toBe(true);
  });
});

describe('generateUndoToken', () => {
  it('returns a UUID string', () => {
    const token = generateUndoToken();
    expect(token).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
  });

  it('generates unique tokens', () => {
    const t1 = generateUndoToken();
    const t2 = generateUndoToken();
    expect(t1).not.toBe(t2);
  });
});

describe('classifyUndo', () => {
  it('returns UNDONE when all undo steps are OK', () => {
    expect(classifyUndo([{ status: 'OK' }, { status: 'OK' }])).toBe('UNDONE');
  });

  it('returns PARTIAL_UNDO when some OK some FAILED', () => {
    expect(classifyUndo([{ status: 'OK' }, { status: 'FAILED' }])).toBe('PARTIAL_UNDO');
  });

  it('returns FAILED when all undo steps FAILED', () => {
    expect(classifyUndo([{ status: 'FAILED' }, { status: 'FAILED' }])).toBe('FAILED');
  });

  it('returns NOT_UNDOABLE for empty undo steps', () => {
    expect(classifyUndo([])).toBe('NOT_UNDOABLE');
  });
});
