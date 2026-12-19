/**
 * Deterministic task scoring (MVP has no external AI — ADR-005).
 * Pure functions so they can be unit-tested without a database.
 */
const PRIORITY_WEIGHT: Record<string, number> = { HIGH: 3, MEDIUM: 2, LOW: 1 };

export interface ScoringInput {
  user_priority?: string | null;
  due_date?: Date | string | null;
  estimated_duration_minutes?: number | null;
}

export function systemRanking(t: ScoringInput, now: Date = new Date()): number {
  let score = (PRIORITY_WEIGHT[t.user_priority ?? 'MEDIUM'] ?? 2) * 10;
  if (t.due_date) {
    const hours = (new Date(t.due_date).getTime() - now.getTime()) / 36e5;
    if (hours < 0) score += 40;
    else if (hours < 24) score += 25;
    else if (hours < 72) score += 10;
  }
  if (t.estimated_duration_minutes && t.estimated_duration_minutes <= 2) score += 5;
  return Math.round(score * 100) / 100;
}

export function executionReadiness(t: ScoringInput, now: Date = new Date()): number {
  let r = 0.5;
  if (t.user_priority === 'HIGH') r += 0.2;
  if (t.due_date && new Date(t.due_date).getTime() - now.getTime() < 48 * 36e5) r += 0.2;
  if (t.estimated_duration_minutes && t.estimated_duration_minutes <= 30) r += 0.1;
  return Math.min(1, Math.round(r * 100) / 100);
}

/**
 * Smart Breakdown proposal (F03, rule-based):
 * first step < 15 minutes, each step < 90 minutes; the function returns 4-7
 * steps (1 first step + 2-5 parts + 1 review) and the A3.3 plan contract
 * slices the list to 5.
 */
export function proposeSubtasks(title: string, totalMinutes: number): Array<{ title: string; estimated_duration_minutes: number }> {
  const first = Math.max(5, Math.min(14, Math.round(totalMinutes * 0.15)));
  const remaining = Math.max(totalMinutes - first, 10);
  const parts = Math.max(2, Math.min(5, Math.ceil(remaining / 30)));
  const per = Math.max(10, Math.min(90, Math.round(remaining / parts)));
  const proposals = [
    { title: `گام اول: شروع ${title} (فقط باز کردن و آماده‌سازی)`, estimated_duration_minutes: first },
    ...Array.from({ length: parts }, (_, i) => ({
      title: `بخش ${i + 1} از ${parts}: پیش‌بردن ${title}`,
      estimated_duration_minutes: per,
    })),
    { title: `مرور و بستن ${title}`, estimated_duration_minutes: Math.min(30, per) },
  ];
  return proposals.slice(0, 7);
}
