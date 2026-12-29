import { averageEnergy, buildWeeklyNarrative, type WeeklyStats } from './weekly-summary';

const base: WeeklyStats = {
  completed: 0,
  created: 0,
  overdue_open: 0,
  checkins: 0,
  avg_energy: null,
  calendar_entries: 0,
  best_day: null,
};

describe('buildWeeklyNarrative', () => {
  it('says only the quiet line when nothing was recorded', () => {
    expect(buildWeeklyNarrative(base)).toEqual([{ message_key: 'weekly.narrative.quiet', params: {} }]);
  });

  it('reports completed tasks and a best day only when at least two were done that day', () => {
    const one = buildWeeklyNarrative({ ...base, completed: 1, best_day: { date: '2026-12-28', completed: 1 } });
    expect(one.map((line) => line.message_key)).toEqual(['weekly.narrative.completed']);
    expect(one[0].params).toEqual({ count: 1 });

    const three = buildWeeklyNarrative({ ...base, completed: 3, best_day: { date: '2026-12-28', completed: 2 } });
    expect(three.map((line) => line.message_key)).toEqual(['weekly.narrative.completed', 'weekly.narrative.bestDay']);
    expect(three[1].params).toEqual({ count: 2, date: '2026-12-28' });
  });

  it('orders checkins before overdue and keeps overdue non-punitive', () => {
    const lines = buildWeeklyNarrative({ ...base, completed: 2, checkins: 3, overdue_open: 4 });
    expect(lines.map((line) => line.message_key)).toEqual([
      'weekly.narrative.completed',
      'weekly.narrative.checkins',
      'weekly.narrative.overdue',
    ]);
    expect(lines[2].params).toEqual({ count: 4 });
  });

  it('does not go quiet when only check-ins exist', () => {
    const lines = buildWeeklyNarrative({ ...base, checkins: 1 });
    expect(lines.map((line) => line.message_key)).toEqual(['weekly.narrative.checkins']);
  });
});

describe('averageEnergy', () => {
  it('returns null without check-ins', () => {
    expect(averageEnergy([])).toBeNull();
    expect(averageEnergy([null, undefined])).toBeNull();
  });

  it('rounds the mean to the nearest level (ties round up)', () => {
    expect(averageEnergy(['LOW', 'LOW', 'MEDIUM'])).toBe('LOW');
    expect(averageEnergy(['MEDIUM', 'MEDIUM', 'HIGH'])).toBe('MEDIUM');
    expect(averageEnergy(['MEDIUM', 'HIGH'])).toBe('HIGH');
    expect(averageEnergy(['HIGH', 'HIGH', 'MEDIUM'])).toBe('HIGH');
  });
});
