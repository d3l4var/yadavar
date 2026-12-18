/**
 * AX-2 — plan-executor tests
 *
 * Pure unit tests for the execution logic. No I/O, no mocks — each test
 * checks one function's behavior so a logic change is caught here.
 */
import { describe, it, expect } from '@jest/globals';
import {
  selectSteps,
  classifyExecution,
  executionAnswer,
  validateStepIndices,
  type StepResult,
} from './plan-executor';
import type { PlanBody } from './plan-contract';

const readStep = { tool: 'tasks.list', input_shape: {}, why: 'x', kind: 'read' as const, needs_data: true };
const writeStep = { tool: 'calendar.create', input_shape: {}, why: 'y', kind: 'write' as const, needs_data: true };

const mixedPlan: PlanBody = {
  steps: [readStep, writeStep, readStep],
};

describe('selectSteps', () => {
  it('returns all steps when no indices given', () => {
    const actions = selectSteps(mixedPlan);
    expect(actions).toHaveLength(3);
  });

  it('maps read steps to invoke', () => {
    const actions = selectSteps(mixedPlan);
    expect(actions[0].action).toBe('invoke');
  });

  it('maps write steps to propose', () => {
    const actions = selectSteps(mixedPlan);
    expect(actions[1].action).toBe('propose');
  });

  it('preserves plan order when all steps selected', () => {
    const actions = selectSteps(mixedPlan);
    expect(actions.map((a) => a.index)).toEqual([0, 1, 2]);
  });

  it('selects specific indices', () => {
    const actions = selectSteps(mixedPlan, [0, 2]);
    expect(actions).toHaveLength(2);
    expect(actions[0].index).toBe(0);
    expect(actions[1].index).toBe(2);
  });

  it('preserves plan order for subset selection', () => {
    const actions = selectSteps(mixedPlan, [2, 0]);
    // Should be sorted by plan order, not insertion order
    expect(actions[0].index).toBe(0);
    expect(actions[1].index).toBe(2);
  });

  it('drops out-of-range indices', () => {
    const actions = selectSteps(mixedPlan, [0, 99]);
    expect(actions).toHaveLength(1);
    expect(actions[0].index).toBe(0);
  });

  it('drops negative indices', () => {
    const actions = selectSteps(mixedPlan, [0, -1]);
    expect(actions).toHaveLength(1);
  });

  it('deduplicates indices', () => {
    const actions = selectSteps(mixedPlan, [0, 0, 1]);
    expect(actions).toHaveLength(2);
  });

  it('returns empty array for empty stepIndices', () => {
    const actions = selectSteps(mixedPlan, []);
    expect(actions).toHaveLength(0);
  });
});

describe('classifyExecution', () => {
  it('returns COMPLETED when all steps are OK', () => {
    const steps: StepResult[] = [
      { index: 0, tool: 'tasks.list', kind: 'read', status: 'OK', result: {}, error: null, proposal_id: null, tool_call_id: 'c1' },
    ];
    expect(classifyExecution(steps)).toBe('COMPLETED');
  });

  it('returns PARTIAL when some OK and some PROPOSED', () => {
    const steps: StepResult[] = [
      { index: 0, tool: 'tasks.list', kind: 'read', status: 'OK', result: {}, error: null, proposal_id: null, tool_call_id: 'c1' },
      { index: 1, tool: 'calendar.create', kind: 'write', status: 'PROPOSED', result: null, error: null, proposal_id: 'p1', tool_call_id: null },
    ];
    expect(classifyExecution(steps)).toBe('PARTIAL');
  });

  it('returns PARTIAL when some OK and some FAILED', () => {
    const steps: StepResult[] = [
      { index: 0, tool: 'tasks.list', kind: 'read', status: 'OK', result: {}, error: null, proposal_id: null, tool_call_id: 'c1' },
      { index: 1, tool: 'tasks.list', kind: 'read', status: 'FAILED', result: null, error: 'boom', proposal_id: null, tool_call_id: null },
    ];
    expect(classifyExecution(steps)).toBe('PARTIAL');
  });

  it('returns FAILED when all steps FAILED', () => {
    const steps: StepResult[] = [
      { index: 0, tool: 'tasks.list', kind: 'read', status: 'FAILED', result: null, error: 'boom', proposal_id: null, tool_call_id: null },
      { index: 1, tool: 'tasks.list', kind: 'read', status: 'FAILED', result: null, error: 'boom2', proposal_id: null, tool_call_id: null },
    ];
    expect(classifyExecution(steps)).toBe('FAILED');
  });

  it('returns FAILED for empty steps', () => {
    expect(classifyExecution([])).toBe('FAILED');
  });

  it('returns PARTIAL when only PROPOSED steps', () => {
    const steps: StepResult[] = [
      { index: 0, tool: 'calendar.create', kind: 'write', status: 'PROPOSED', result: null, error: null, proposal_id: 'p1', tool_call_id: null },
    ];
    expect(classifyExecution(steps)).toBe('PARTIAL');
  });

  it('returns FAILED when all SKIPPED', () => {
    const steps: StepResult[] = [
      { index: 0, tool: 'tasks.list', kind: 'read', status: 'SKIPPED', result: null, error: null, proposal_id: null, tool_call_id: null },
    ];
    expect(classifyExecution(steps)).toBe('FAILED');
  });
});

describe('executionAnswer', () => {
  it('reports OK steps in Persian', () => {
    const steps: StepResult[] = [
      { index: 0, tool: 'tasks.list', kind: 'read', status: 'OK', result: {}, error: null, proposal_id: null, tool_call_id: 'c1' },
    ];
    const answer = executionAnswer(steps, true);
    expect(answer).toContain('مرحله');
    expect(answer).toContain('انجام شد');
  });

  it('reports PROPOSED steps in Persian', () => {
    const steps: StepResult[] = [
      { index: 0, tool: 'calendar.create', kind: 'write', status: 'PROPOSED', result: null, error: null, proposal_id: 'p1', tool_call_id: null },
    ];
    const answer = executionAnswer(steps, true);
    expect(answer).toContain('تأیید');
  });

  it('reports FAILED steps with error in Persian', () => {
    const steps: StepResult[] = [
      { index: 0, tool: 'tasks.list', kind: 'read', status: 'FAILED', result: null, error: 'خطا', proposal_id: null, tool_call_id: null },
    ];
    const answer = executionAnswer(steps, true);
    expect(answer).toContain('ناموفق');
    expect(answer).toContain('خطا');
  });

  it('reports no steps executed in Persian', () => {
    const answer = executionAnswer([], true);
    expect(answer).toContain('هیچ');
  });

  it('reports OK steps in English', () => {
    const steps: StepResult[] = [
      { index: 0, tool: 'tasks.list', kind: 'read', status: 'OK', result: {}, error: null, proposal_id: null, tool_call_id: 'c1' },
    ];
    const answer = executionAnswer(steps, false);
    expect(answer).toContain('step');
    expect(answer).toContain('done');
  });

  it('uses singular for one step in English', () => {
    const steps: StepResult[] = [
      { index: 0, tool: 'tasks.list', kind: 'read', status: 'OK', result: {}, error: null, proposal_id: null, tool_call_id: 'c1' },
    ];
    expect(executionAnswer(steps, false)).toContain('1 step done');
  });

  it('uses plural for multiple steps in English', () => {
    const steps: StepResult[] = [
      { index: 0, tool: 'tasks.list', kind: 'read', status: 'OK', result: {}, error: null, proposal_id: null, tool_call_id: 'c1' },
      { index: 1, tool: 'tasks.list', kind: 'read', status: 'OK', result: {}, error: null, proposal_id: null, tool_call_id: 'c2' },
    ];
    expect(executionAnswer(steps, false)).toContain('2 steps done');
  });
});

describe('validateStepIndices', () => {
  it('returns null for undefined (all steps)', () => {
    expect(validateStepIndices(mixedPlan, undefined)).toBeNull();
  });

  it('returns null for valid indices', () => {
    expect(validateStepIndices(mixedPlan, [0, 1])).toBeNull();
  });

  it('returns error for empty array', () => {
    const error = validateStepIndices(mixedPlan, []);
    expect(error).toContain('empty');
  });

  it('returns error for out-of-range index', () => {
    const error = validateStepIndices(mixedPlan, [99]);
    expect(error).toContain('out of range');
  });

  it('returns error for negative index', () => {
    const error = validateStepIndices(mixedPlan, [-1]);
    expect(error).toContain('out of range');
  });

  it('returns error for non-integer', () => {
    const error = validateStepIndices(mixedPlan, [0.5] as number[]);
    expect(error).toContain('non-integer');
  });
});
