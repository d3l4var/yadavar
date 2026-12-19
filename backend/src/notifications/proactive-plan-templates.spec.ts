import {
  buildProactivePlanBody,
  endOfLocalDay,
  proactivePlanDigest,
  PROACTIVE_INTENT,
} from './proactive-plan-templates';
import type { ProactiveCandidate } from './proactive-rules';

const NOON = new Date('2026-12-19T08:30:00Z'); // 12:00 in Asia/Tehran

const overdue: ProactiveCandidate = {
  rule: 'OVERDUE_TASK',
  task: {
    id: '3f2a1b9c-1111-4111-8111-111111111111',
    title: 'گزارش',
    status: 'READY',
    due_date: new Date(NOON.getTime() - 3600_000),
    updated_at: NOON,
  },
};

const stalled: ProactiveCandidate = {
  rule: 'STALLED_TASK',
  task: {
    id: '3f2a1b9c-2222-4222-8222-222222222222',
    title: 'تمرین',
    status: 'IN_PROGRESS',
    due_date: null,
    updated_at: new Date(NOON.getTime() - 3 * 3600_000),
  },
};

describe('A3.2 — proactive plan templates', () => {
  describe('endOfLocalDay', () => {
    it("ends the user's local day, not the UTC day", () => {
      // Tehran is UTC+03:30: local 23:59:59.999 is 20:29:59.999Z.
      expect(endOfLocalDay(NOON, 'Asia/Tehran')).toBe('2026-12-19T20:29:59.999Z');
    });

    it('uses the UTC day when the zone is UTC', () => {
      expect(endOfLocalDay(new Date('2026-12-19T10:00:00Z'), 'UTC')).toBe('2026-12-19T23:59:59.999Z');
    });

    it('keeps the local date when the zone is far ahead of UTC', () => {
      // Auckland in December is UTC+13: local Dec 19 23:00 at 10:00Z.
      expect(endOfLocalDay(new Date('2026-12-19T10:00:00Z'), 'Pacific/Auckland')).toBe(
        '2026-12-19T10:59:59.999Z',
      );
    });

    it('falls back to the UTC day for a zone it cannot resolve', () => {
      expect(endOfLocalDay(new Date('2026-12-19T10:00:00Z'), 'Not/AZone')).toBe('2026-12-19T23:59:59.999Z');
    });
  });

  describe('buildProactivePlanBody', () => {
    it('the overdue template moves the due date to the end of today, and nothing else', () => {
      const body = buildProactivePlanBody(overdue, NOON, 'Asia/Tehran');
      expect(body.steps).toHaveLength(1);
      expect(body.steps[0].tool).toBe('tasks.update');
      expect(body.steps[0].kind).toBe('write');
      expect(body.steps[0].input).toEqual({
        task_id: overdue.task.id,
        due_date: '2026-12-19T20:29:59.999Z',
      });
      // The plan body stays free of copies of the task's text — the
      // notification is the place the user reads the name.
      expect(body.steps[0].input).not.toHaveProperty('task_title');
      expect(body.steps[0].input).not.toHaveProperty('title');
      expect(body.steps[0].why.length).toBeGreaterThan(2);
      expect(body.steps[0].needs_data).toBe(true);
    });

    it('the stalled template proposes READY with the real task id', () => {
      const body = buildProactivePlanBody(stalled, NOON, 'Asia/Tehran');
      expect(body.steps).toHaveLength(1);
      expect(body.steps[0].tool).toBe('tasks.update');
      expect(body.steps[0].input).toEqual({ task_id: stalled.task.id, status: 'READY' });
    });

    it('the template is validated against the plan contract at construction time', () => {
      // A template that could emit a row the executor refuses must fail here,
      // in the pure layer, not at insert time.
      expect(() => buildProactivePlanBody(overdue, NOON, 'Asia/Tehran')).not.toThrow();
      expect(() => buildProactivePlanBody(stalled, NOON, 'Asia/Tehran')).not.toThrow();
    });

    it('the digest seed separates rule and task, and the intent is named', () => {
      expect(proactivePlanDigest('OVERDUE_TASK', 't1')).not.toBe(proactivePlanDigest('STALLED_TASK', 't1'));
      expect(proactivePlanDigest('OVERDUE_TASK', 't1')).not.toBe(proactivePlanDigest('OVERDUE_TASK', 't2'));
      expect(PROACTIVE_INTENT).toBe('PROACTIVE_SUGGEST');
    });
  });
});
