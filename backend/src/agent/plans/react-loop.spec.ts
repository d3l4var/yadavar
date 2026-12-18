/**
 * AX-5 — react-loop tests
 *
 * Pure unit tests for the ReAct loop logic. No I/O, no mocks.
 */
import { describe, it, expect } from '@jest/globals';
import {
  needsReactLoop,
  isReactStepValid,
  shouldContinue,
  classifyReactStatus,
  extractAnswer,
  MAX_ITERATIONS,
  ITERATION_TIMEOUT_MS,
  type ReactStep,
  type ReactIteration,
} from './react-loop';

describe('needsReactLoop', () => {
  it('returns true for conditional Persian', () => {
    expect(needsReactLoop('اگر فردا هوا خوبه بگو')).toBe(true);
  });

  it('returns true for conditional English', () => {
    expect(needsReactLoop('if there are tasks, tell me')).toBe(true);
  });

  it('returns true for "depends on"', () => {
    expect(needsReactLoop('it depends on my energy level')).toBe(true);
  });

  it('returns true for "check and depending"', () => {
    expect(needsReactLoop('check the calendar and depending on availability tell me')).toBe(true);
  });

  it('returns false for simple multi-step (no conditional)', () => {
    expect(needsReactLoop('list tasks and then create a block')).toBe(false);
  });

  it('returns false for multi-step Persian (بعدش)', () => {
    expect(needsReactLoop('وظیفه‌ها رو ببین و بعدش بلاک بساز')).toBe(false);
  });

  it('returns false for simple single action', () => {
    expect(needsReactLoop('show me today tasks')).toBe(false);
  });

  it('returns true when both conditional and multi-step', () => {
    // If there's a conditional, ReAct takes priority
    expect(needsReactLoop('if there are tasks, for each create a block')).toBe(true);
  });
});

describe('isReactStepValid', () => {
  const readTools = ['tasks.list', 'notes.search', 'calendar.entries'];

  it('accepts a call step with a read tool', () => {
    const step: ReactStep = { type: 'call', tool: 'tasks.list', input: {}, reason: 'list tasks' };
    expect(isReactStepValid(step, readTools)).toBe(true);
  });

  it('accepts a done step', () => {
    const step: ReactStep = { type: 'done', answer: 'finished' };
    expect(isReactStepValid(step, readTools)).toBe(true);
  });

  it('accepts an answer step', () => {
    const step: ReactStep = { type: 'answer', answer: 'here is the answer' };
    expect(isReactStepValid(step, readTools)).toBe(true);
  });

  it('rejects a call step with a write tool', () => {
    const step: ReactStep = { type: 'call', tool: 'tasks.create', input: {}, reason: 'create' };
    expect(isReactStepValid(step, readTools)).toBe(false);
  });

  it('rejects a call step with an unknown tool', () => {
    const step: ReactStep = { type: 'call', tool: 'unknown.tool', input: {}, reason: 'x' };
    expect(isReactStepValid(step, readTools)).toBe(false);
  });

  it('rejects a call step without a tool name', () => {
    const step: ReactStep = { type: 'call', input: {}, reason: 'x' };
    expect(isReactStepValid(step, readTools)).toBe(false);
  });

  it('rejects an unknown step type', () => {
    const step: ReactStep = { type: 'unknown' as never };
    expect(isReactStepValid(step, readTools)).toBe(false);
  });
});

describe('shouldContinue', () => {
  function makeIteration(stepType: ReactStep['type'], error: string | null = null): ReactIteration {
    return {
      iteration: 0,
      step: { type: stepType, answer: stepType === 'answer' ? 'text' : undefined },
      result: null,
      error,
      duration_ms: 10,
    };
  }

  it('returns true for no iterations', () => {
    expect(shouldContinue([])).toBe(true);
  });

  it('returns true after a call step with no error', () => {
    const iterations = [makeIteration('call')];
    expect(shouldContinue(iterations)).toBe(true);
  });

  it('returns false after a done step', () => {
    const iterations = [makeIteration('done')];
    expect(shouldContinue(iterations)).toBe(false);
  });

  it('returns false after an answer step', () => {
    const iterations = [makeIteration('answer')];
    expect(shouldContinue(iterations)).toBe(false);
  });

  it('returns false after a failed tool call', () => {
    const iterations = [makeIteration('call', 'tool broken')];
    expect(shouldContinue(iterations)).toBe(false);
  });

  it('returns false at max iterations', () => {
    const iterations = Array(5).fill(null).map((_, i) => ({
      iteration: i,
      step: { type: 'call' as const, tool: 'tasks.list', input: {}, reason: 'x' },
      result: {},
      error: null,
      duration_ms: 10,
    }));
    expect(shouldContinue(iterations)).toBe(false);
  });

  it('returns true at max-1 iterations', () => {
    const iterations = Array(4).fill(null).map((_, i) => ({
      iteration: i,
      step: { type: 'call' as const, tool: 'tasks.list', input: {}, reason: 'x' },
      result: {},
      error: null,
      duration_ms: 10,
    }));
    expect(shouldContinue(iterations)).toBe(true);
  });
});

describe('classifyReactStatus', () => {
  it('returns completed for a done step', () => {
    const iterations: ReactIteration[] = [{
      iteration: 1,
      step: { type: 'done', answer: 'finished' },
      result: null,
      error: null,
      duration_ms: 10,
    }];
    expect(classifyReactStatus(iterations)).toBe('completed');
  });

  it('returns completed for an answer step', () => {
    const iterations: ReactIteration[] = [{
      iteration: 1,
      step: { type: 'answer', answer: 'here' },
      result: null,
      error: null,
      duration_ms: 10,
    }];
    expect(classifyReactStatus(iterations)).toBe('completed');
  });

  it('returns max_iterations when limit hit', () => {
    const iterations = Array(5).fill(null).map((_, i) => ({
      iteration: i,
      step: { type: 'call' as const, tool: 'tasks.list', input: {}, reason: 'x' },
      result: {},
      error: null,
      duration_ms: 10,
    }));
    expect(classifyReactStatus(iterations)).toBe('max_iterations');
  });

  it('returns failed for an empty array', () => {
    expect(classifyReactStatus([])).toBe('failed');
  });

  it('returns failed when last step was a call with error', () => {
    const iterations: ReactIteration[] = [{
      iteration: 1,
      step: { type: 'call', tool: 'tasks.list', input: {}, reason: 'x' },
      result: null,
      error: 'broken',
      duration_ms: 10,
    }];
    expect(classifyReactStatus(iterations)).toBe('failed');
  });
});

describe('extractAnswer', () => {
  it('returns the answer from an answer step', () => {
    const iterations: ReactIteration[] = [{
      iteration: 1,
      step: { type: 'answer', answer: 'You have 3 tasks.' },
      result: null,
      error: null,
      duration_ms: 10,
    }];
    expect(extractAnswer(iterations, false)).toBe('You have 3 tasks.');
  });

  it('returns the answer from a done step', () => {
    const iterations: ReactIteration[] = [{
      iteration: 1,
      step: { type: 'done', answer: 'Done.' },
      result: null,
      error: null,
      duration_ms: 10,
    }];
    expect(extractAnswer(iterations, false)).toBe('Done.');
  });

  it('returns a fallback summary in Persian when no answer', () => {
    const iterations: ReactIteration[] = [{
      iteration: 1,
      step: { type: 'call', tool: 'tasks.list', input: {}, reason: 'x' },
      result: {},
      error: null,
      duration_ms: 10,
    }];
    const answer = extractAnswer(iterations, true);
    expect(answer).toContain('بررسی');
  });

  it('returns a fallback summary in English when no answer', () => {
    const iterations: ReactIteration[] = [{
      iteration: 1,
      step: { type: 'call', tool: 'tasks.list', input: {}, reason: 'x' },
      result: {},
      error: null,
      duration_ms: 10,
    }];
    const answer = extractAnswer(iterations, false);
    expect(answer).toContain('checks');
  });

  it('returns a no-answer message when no tool calls were made', () => {
    const iterations: ReactIteration[] = [];
    expect(extractAnswer(iterations, false)).toContain('could not');
  });

  it('returns a no-answer message in Persian', () => {
    const iterations: ReactIteration[] = [];
    const answer = extractAnswer(iterations, true);
    expect(answer).toContain('نتونستم');
  });
});

describe('constants', () => {
  it('MAX_ITERATIONS is 5', () => {
    expect(MAX_ITERATIONS).toBe(5);
  });

  it('ITERATION_TIMEOUT_MS is 20000', () => {
    expect(ITERATION_TIMEOUT_MS).toBe(20_000);
  });
});
