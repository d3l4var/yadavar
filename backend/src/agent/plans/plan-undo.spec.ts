/**
 * AX-3 — plan-undo tests
 *
 * Pure unit tests for the undo logic. Verifies:
 *   * undo is in reverse order (last write first)
 *   * read steps are not undoable
 *   * failed/skipped steps are not undoable
 *   * resource id extraction from various result shapes
 *   * undo answer in Persian and English
 */
import { describe, it, expect } from '@jest/globals';
import {
  computeUndoActions,
  extractResourceId,
  isUndoable,
  undoAnswer,
  buildUndoInput,
} from './plan-undo';
import type { StepResult } from './plan-executor';

function makeStep(overrides: Partial<StepResult> = {}): StepResult {
  return {
    index: 0,
    tool: 'tasks.create',
    kind: 'write',
    status: 'OK',
    result: { id: 'task-uuid-1' },
    error: null,
    proposal_id: null,
    tool_call_id: null,
    ...overrides,
  };
}

describe('computeUndoActions', () => {
  it('returns write steps in reverse order', () => {
    const steps: StepResult[] = [
      makeStep({ index: 0, tool: 'tasks.create', result: { id: 't1' } }),
      makeStep({ index: 1, tool: 'tasks.list', kind: 'read', result: {} }),
      makeStep({ index: 2, tool: 'events.create', result: { id: 'c1' } }),
    ];

    const undo = computeUndoActions(steps);
    expect(undo).toHaveLength(2);
    expect(undo[0].index).toBe(2); // reverse order
    expect(undo[1].index).toBe(0);
  });

  it('excludes read steps', () => {
    const steps: StepResult[] = [
      makeStep({ index: 0, tool: 'tasks.list', kind: 'read', result: {} }),
      makeStep({ index: 1, tool: 'tasks.create', result: { id: 't1' } }),
    ];

    const undo = computeUndoActions(steps);
    expect(undo).toHaveLength(1);
    expect(undo[0].index).toBe(1);
  });

  it('excludes failed steps', () => {
    const steps: StepResult[] = [
      makeStep({ index: 0, tool: 'tasks.create', status: 'FAILED', result: null }),
      makeStep({ index: 1, tool: 'events.create', result: { id: 'c1' } }),
    ];

    const undo = computeUndoActions(steps);
    expect(undo).toHaveLength(1);
    expect(undo[0].index).toBe(1);
  });

  it('excludes skipped steps', () => {
    const steps: StepResult[] = [
      makeStep({ index: 0, tool: 'tasks.create', status: 'SKIPPED', result: null }),
    ];

    const undo = computeUndoActions(steps);
    expect(undo).toHaveLength(0);
  });

  it('excludes steps with unknown tools (not in undo map)', () => {
    const steps: StepResult[] = [
      makeStep({ index: 0, tool: 'unknown.create', result: { id: 'x1' } }),
    ];

    const undo = computeUndoActions(steps);
    expect(undo).toHaveLength(0);
  });

  it('returns null undo_tool for unknown tools', () => {
    // This step's tool IS unknown but we already filtered it above.
    // Test that a known tool gets the right undo_tool.
    const steps: StepResult[] = [
      makeStep({ index: 0, tool: 'tasks.create', result: { id: 't1' } }),
    ];

    const undo = computeUndoActions(steps);
    expect(undo[0].undo_tool).toBe('tasks.delete');
  });

  it('maps calendar.create to calendar.delete', () => {
    const steps: StepResult[] = [
      makeStep({ index: 0, tool: 'events.create', result: { id: 'c1' } }),
    ];

    const undo = computeUndoActions(steps);
    expect(undo[0].undo_tool).toBe('events.delete');
  });

  it('maps notes.create to notes.delete', () => {
    const steps: StepResult[] = [
      makeStep({ index: 0, tool: 'notes.create', result: { id: 'n1' } }),
    ];

    const undo = computeUndoActions(steps);
    expect(undo[0].undo_tool).toBe('notes.delete');
  });

  it('includes the resource id in the action', () => {
    const steps: StepResult[] = [
      makeStep({ index: 0, tool: 'tasks.create', result: { id: 'task-123' } }),
    ];

    const undo = computeUndoActions(steps);
    expect(undo[0].resource_id).toBe('task-123');
  });

  it('returns null resource_id when result has no id', () => {
    const steps: StepResult[] = [
      makeStep({ index: 0, tool: 'tasks.create', result: { foo: 'bar' } }),
    ];

    const undo = computeUndoActions(steps);
    expect(undo[0].resource_id).toBeNull();
  });

  it('returns empty array for no write steps', () => {
    const steps: StepResult[] = [
      makeStep({ index: 0, tool: 'tasks.list', kind: 'read', result: {} }),
    ];

    expect(computeUndoActions(steps)).toHaveLength(0);
  });
});

describe('extractResourceId', () => {
  it('extracts id from { id: string }', () => {
    expect(extractResourceId({ id: 'abc' })).toBe('abc');
  });

  it('extracts id from { data: { id: string } }', () => {
    expect(extractResourceId({ data: { id: 'def' } })).toBe('def');
  });

  it('extracts task_id from { task_id: string }', () => {
    expect(extractResourceId({ task_id: 'ghi' })).toBe('ghi');
  });

  it('extracts entry_id from { entry_id: string }', () => {
    expect(extractResourceId({ entry_id: 'jkl' })).toBe('jkl');
  });

  it('extracts note_id from { note_id: string }', () => {
    expect(extractResourceId({ note_id: 'mno' })).toBe('mno');
  });

  it('returns null for null', () => {
    expect(extractResourceId(null)).toBeNull();
  });

  it('returns null for non-object', () => {
    expect(extractResourceId('string')).toBeNull();
    expect(extractResourceId(42)).toBeNull();
  });

  it('returns null for object without id fields', () => {
    expect(extractResourceId({ foo: 'bar' })).toBeNull();
  });
});

describe('buildUndoInput', () => {
  it('names the id parameter the delete tool expects', () => {
    expect(buildUndoInput('tasks.delete', 't1')).toEqual({ task_id: 't1' });
    expect(buildUndoInput('notes.delete', 'n1')).toEqual({ note_id: 'n1' });
    expect(buildUndoInput('events.delete', 'e1')).toEqual({ entry_id: 'e1' });
  });

  it('returns an empty object for an unknown delete tool', () => {
    expect(buildUndoInput('labels.delete', 'l1')).toEqual({});
  });
});

describe('isUndoable', () => {
  it('returns true when there are undoable write steps', () => {
    const steps: StepResult[] = [
      makeStep({ index: 0, tool: 'tasks.create', result: { id: 't1' } }),
    ];
    expect(isUndoable(steps)).toBe(true);
  });

  it('returns false when only read steps', () => {
    const steps: StepResult[] = [
      makeStep({ index: 0, tool: 'tasks.list', kind: 'read', result: {} }),
    ];
    expect(isUndoable(steps)).toBe(false);
  });

  it('returns false for empty steps', () => {
    expect(isUndoable([])).toBe(false);
  });
});

describe('undoAnswer', () => {
  it('reports OK undos in Persian', () => {
    const undoSteps = [{ status: 'OK', original_tool: 'tasks.create' }];
    const answer = undoAnswer(undoSteps, true);
    expect(answer).toContain('برگردانده شد');
  });

  it('reports failed undos in Persian', () => {
    const undoSteps = [{ status: 'FAILED', original_tool: 'tasks.create' }];
    const answer = undoAnswer(undoSteps, true);
    expect(answer).toContain('قابل برگشت نبود');
  });

  it('reports nothing to undo in Persian', () => {
    const answer = undoAnswer([], true);
    expect(answer).toContain('هیچ');
  });

  it('reports OK undos in English', () => {
    const undoSteps = [{ status: 'OK', original_tool: 'tasks.create' }];
    const answer = undoAnswer(undoSteps, false);
    expect(answer).toContain('undone');
  });

  it('uses singular for one step in English', () => {
    const undoSteps = [{ status: 'OK', original_tool: 'tasks.create' }];
    expect(undoAnswer(undoSteps, false)).toContain('1 step undone');
  });

  it('uses plural for multiple steps in English', () => {
    const undoSteps = [
      { status: 'OK', original_tool: 'tasks.create' },
      { status: 'OK', original_tool: 'events.create' },
    ];
    expect(undoAnswer(undoSteps, false)).toContain('2 steps undone');
  });
});
