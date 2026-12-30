/**
 * v0.38 (B) — weekly summary narrative.
 *
 * Pure, rule-based and non-punitive (same stance as F10 daily review): the
 * summary reports facts and never scolds. Each line is a message_key + params so
 * the API stays language-neutral and the frontend renders it with t(); the keys
 * are checked by scripts/check-i18n-keys.mjs.
 */

export type EnergyLevel = 'LOW' | 'MEDIUM' | 'HIGH';

export interface WeeklyStats {
  completed: number;
  created: number;
  overdue_open: number;
  checkins: number;
  avg_energy: EnergyLevel | null;
  calendar_entries: number;
  best_day: { date: string; completed: number } | null;
}

export interface WeeklyNarrativeLine {
  message_key: string;
  params: Record<string, string | number>;
}

export function buildWeeklyNarrative(stats: WeeklyStats): WeeklyNarrativeLine[] {
  const lines: WeeklyNarrativeLine[] = [];

  if (stats.completed === 0 && stats.checkins === 0) {
    lines.push({ message_key: 'weekly.narrative.quiet', params: {} });
    return lines;
  }

  if (stats.completed > 0) {
    lines.push({ message_key: 'weekly.narrative.completed', params: { count: stats.completed } });
  }
  if (stats.best_day && stats.best_day.completed >= 2) {
    lines.push({
      message_key: 'weekly.narrative.bestDay',
      params: { count: stats.best_day.completed, date: stats.best_day.date },
    });
  }
  if (stats.checkins > 0) {
    lines.push({ message_key: 'weekly.narrative.checkins', params: { count: stats.checkins } });
  }
  if (stats.overdue_open > 0) {
    lines.push({ message_key: 'weekly.narrative.overdue', params: { count: stats.overdue_open } });
  }
  return lines;
}

/** LOW=1, MEDIUM=2, HIGH=3 → nearest level of the mean; null when there are no check-ins. */
export function averageEnergy(levels: Array<EnergyLevel | null | undefined>): EnergyLevel | null {
  const values = levels
    .filter((level): level is EnergyLevel => level === 'LOW' || level === 'MEDIUM' || level === 'HIGH')
    .map((level) => (level === 'LOW' ? 1 : level === 'MEDIUM' ? 2 : 3));
  if (values.length === 0) return null;
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
  const rounded = Math.round(mean);
  return rounded <= 1 ? 'LOW' : rounded === 2 ? 'MEDIUM' : 'HIGH';
}
