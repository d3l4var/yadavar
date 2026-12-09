import { executionReadiness, proposeSubtasks, systemRanking } from './task-scoring';

const NOW = new Date('2026-12-09T10:00:00Z');

describe('task scoring', () => {
  it('ranks HIGH priority above LOW priority', () => {
    expect(systemRanking({ user_priority: 'HIGH' }, NOW)).toBeGreaterThan(systemRanking({ user_priority: 'LOW' }, NOW));
  });

  it('boosts overdue tasks', () => {
    const overdue = systemRanking({ user_priority: 'MEDIUM', due_date: new Date('2026-12-08T10:00:00Z') }, NOW);
    const future = systemRanking({ user_priority: 'MEDIUM', due_date: new Date('2026-12-20T10:00:00Z') }, NOW);
    expect(overdue).toBeGreaterThan(future);
  });

  it('boosts quick wins (<= 2 minutes)', () => {
    const quick = systemRanking({ user_priority: 'MEDIUM', estimated_duration_minutes: 2 }, NOW);
    const long = systemRanking({ user_priority: 'MEDIUM', estimated_duration_minutes: 60 }, NOW);
    expect(quick).toBe(long + 5);
  });

  it('keeps readiness inside [0, 1]', () => {
    const r = executionReadiness({ user_priority: 'HIGH', due_date: new Date('2026-12-09T12:00:00Z'), estimated_duration_minutes: 10 }, NOW);
    expect(r).toBeLessThanOrEqual(1);
    expect(r).toBeGreaterThanOrEqual(0);
  });

  it('proposes 3-7 subtasks with a small first step', () => {
    const proposed = proposeSubtasks('نوشتن گزارش', 120);
    expect(proposed.length).toBeGreaterThanOrEqual(3);
    expect(proposed.length).toBeLessThanOrEqual(7);
    expect(proposed[0].estimated_duration_minutes).toBeLessThanOrEqual(14);
    expect(proposed.every((s) => s.estimated_duration_minutes <= 90)).toBe(true);
  });

  it('scales the first step for tiny tasks without going below 5 minutes', () => {
    const proposed = proposeSubtasks('کار کوچک', 10);
    expect(proposed[0].estimated_duration_minutes).toBeGreaterThanOrEqual(5);
  });
});
