/**
 * A3.1 — proactive rule tests (pure).
 */
import { describe, it, expect } from '@jest/globals';
import {
  buildProactiveNotification,
  canEmit,
  isOverdue,
  isQuietHour,
  isStalled,
  localHour,
  pickCandidate,
  PROACTIVE_DAILY_CAP,
  STALLED_AFTER_MINUTES,
  type ProactiveTask,
} from './proactive-rules';

const now = new Date('2026-12-19T08:30:00Z'); // 12:00 in Asia/Tehran

function task(overrides: Partial<ProactiveTask> = {}): ProactiveTask {
  return {
    id: 'task-1',
    title: 'خرید نان',
    status: 'READY',
    due_date: null,
    updated_at: now,
    ...overrides,
  };
}

describe('isQuietHour', () => {
  it('is quiet from 22:00 to 07:59', () => {
    expect(isQuietHour(22)).toBe(true);
    expect(isQuietHour(23)).toBe(true);
    expect(isQuietHour(0)).toBe(true);
    expect(isQuietHour(7)).toBe(true);
  });

  it('is not quiet from 08:00 to 21:59', () => {
    expect(isQuietHour(8)).toBe(false);
    expect(isQuietHour(12)).toBe(false);
    expect(isQuietHour(21)).toBe(false);
  });
});

describe('localHour', () => {
  it('uses the user timezone, not UTC', () => {
    expect(localHour('Asia/Tehran', now)).toBe(12);
    expect(localHour('UTC', now)).toBe(8);
  });

  it('falls back to UTC for an unusable timezone', () => {
    expect(localHour('Mars/Olympus', now)).toBe(8);
    expect(localHour(null, now)).toBe(8);
  });
});

describe('isOverdue / isStalled', () => {
  it('an open task past its due date is overdue', () => {
    expect(isOverdue(task({ due_date: new Date(now.getTime() - 3600_000) }), now)).toBe(true);
  });

  it('a completed or canceled task is never overdue', () => {
    const past = new Date(now.getTime() - 3600_000);
    expect(isOverdue(task({ due_date: past, status: 'COMPLETED' }), now)).toBe(false);
    expect(isOverdue(task({ due_date: past, status: 'CANCELED' }), now)).toBe(false);
  });

  it('a task without a due date is not overdue', () => {
    expect(isOverdue(task(), now)).toBe(false);
  });

  it('only IN_PROGRESS tasks can stall, after the threshold', () => {
    const old = new Date(now.getTime() - (STALLED_AFTER_MINUTES + 1) * 60_000);
    expect(isStalled(task({ status: 'IN_PROGRESS', updated_at: old }), now)).toBe(true);
    expect(isStalled(task({ status: 'READY', updated_at: old }), now)).toBe(false);
    expect(isStalled(task({ status: 'IN_PROGRESS', updated_at: now }), now)).toBe(false);
  });
});

describe('pickCandidate', () => {
  it('prefers the oldest overdue task over a stalled one', () => {
    const older = task({ id: 'older', due_date: new Date(now.getTime() - 7200_000) });
    const newer = task({ id: 'newer', due_date: new Date(now.getTime() - 3600_000) });
    const stalled = task({ id: 'stalled', status: 'IN_PROGRESS', updated_at: new Date(now.getTime() - 100 * 60_000) });
    const picked = pickCandidate([newer, stalled, older], now);
    expect(picked?.rule).toBe('OVERDUE_TASK');
    expect(picked?.task.id).toBe('older');
  });

  it('falls back to the longest-stalled task', () => {
    const stalled = task({ id: 'stalled', status: 'IN_PROGRESS', updated_at: new Date(now.getTime() - 100 * 60_000) });
    const picked = pickCandidate([task({ id: 'ready' }), stalled], now);
    expect(picked?.rule).toBe('STALLED_TASK');
    expect(picked?.task.id).toBe('stalled');
  });

  it('returns null when nothing qualifies', () => {
    expect(pickCandidate([task()], now)).toBeNull();
  });
});

describe('canEmit', () => {
  const base = { now, timezone: 'Asia/Tehran', emittedLast24h: 0, alreadyNotifiedForEntity: false };

  it('allows a suggestion during the day under the cap', () => {
    expect(canEmit(base)).toEqual({ allowed: true });
  });

  it('refuses during quiet hours in the user timezone', () => {
    const night = new Date('2026-12-19T20:00:00Z'); // 23:30 Tehran
    expect(canEmit({ ...base, now: night })).toEqual({ allowed: false, reason: 'QUIET_HOURS' });
  });

  it('refuses once the daily cap is reached', () => {
    expect(canEmit({ ...base, emittedLast24h: PROACTIVE_DAILY_CAP })).toEqual({ allowed: false, reason: 'DAILY_CAP' });
  });

  it('refuses a duplicate for the same entity', () => {
    expect(canEmit({ ...base, alreadyNotifiedForEntity: true })).toEqual({ allowed: false, reason: 'DUPLICATE' });
  });
});

describe('buildProactiveNotification', () => {
  it('names the task and asks rather than commands', () => {
    const overdue = buildProactiveNotification('OVERDUE_TASK', task());
    expect(overdue.title).toContain('خرید نان');
    expect(overdue.body).toContain('؟');

    const stalled = buildProactiveNotification('STALLED_TASK', task());
    expect(stalled.title).toContain('خرید نان');
    expect(stalled.body).toContain('۹۰');
  });

  it('has an English variant', () => {
    expect(buildProactiveNotification('OVERDUE_TASK', task(), false).title).toContain('خرید نان');
  });
});
