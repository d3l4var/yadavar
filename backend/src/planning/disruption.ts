/**
 * P2.3 — disruption detection and recovery planning. Pure functions: the
 * service gathers the data, these decide what went wrong and what to do about
 * it. No database, no ambient clock.
 *
 * The product rule that shapes all of this: a disruption is information, not a
 * verdict. Nothing here counts failures or blames the user.
 */

export type DisruptionKind = 'OVERDUE_TASKS' | 'MISSED_BLOCK' | 'CAPACITY_DROP' | 'UNPLANNED_TIME' | 'OVERLOAD';
export type Severity = 'low' | 'medium' | 'high';

export interface Disruption {
  kind: DisruptionKind;
  severity: Severity;
  /** i18n key — the UI never renders the raw kind. */
  message_key: string;
  detail: Record<string, unknown>;
}

export interface DisruptionTask {
  id: string;
  title: string;
  status: string;
  due_date: Date | string | null;
  estimated_duration_minutes?: number | null;
  scheduled_slot_id?: string | null;
}

export interface DisruptionBlock {
  id: string;
  title: string;
  start_at: Date | string;
  end_at: Date | string;
  entry_type: string;
  attached_task_ids: string[];
}

export interface DisruptionInput {
  now: Date;
  tasks: DisruptionTask[];
  blocks: DisruptionBlock[];
  /** Tasks that recorded a STARTED event today. */
  started_task_ids: string[];
  capacity: { time_minutes: number; source: string };
  checkin: { minutes_available: number | null; energy: string | null } | null;
  /** Free windows left today, already clipped to working hours. */
  free_windows: Array<{ start: Date | string; end: Date | string }>;
}

const TERMINAL = new Set(['COMPLETED', 'CANCELED', 'ARCHIVED']);
const toDate = (value: Date | string) => (value instanceof Date ? value : new Date(value));
const minutes = (from: number, to: number) => Math.max(0, Math.round((to - from) / 60_000));

/** Disruptions worth telling the user about, most severe first. */
export function detectDisruptions(input: DisruptionInput): Disruption[] {
  const now = input.now.getTime();
  const found: Disruption[] = [];

  // 1. Overdue work. Overdue is pressure, not failure — it is reported once,
  //    as a count, never as a list of things the user did wrong.
  const overdue = input.tasks.filter(
    (task) => !TERMINAL.has(task.status) && task.due_date && toDate(task.due_date).getTime() < now,
  );
  if (overdue.length) {
    const oldest = Math.min(...overdue.map((task) => toDate(task.due_date!).getTime()));
    const hoursLate = Math.floor((now - oldest) / 3_600_000);
    found.push({
      kind: 'OVERDUE_TASKS',
      severity: hoursLate >= 24 ? 'high' : 'medium',
      message_key: 'disruption.overdue',
      detail: { count: overdue.length, hours_late: hoursLate, task_ids: overdue.slice(0, 5).map((task) => task.id) },
    });
  }

  // 2. A block that ended without anything starting. Only counted when the
  //    block actually had tasks attached — an empty block is not a miss.
  const missed = input.blocks.filter((block) => {
    if (toDate(block.end_at).getTime() >= now) return false;
    if (!block.attached_task_ids.length) return false;
    return !block.attached_task_ids.some((id) => input.started_task_ids.includes(id));
  });
  if (missed.length) {
    found.push({
      kind: 'MISSED_BLOCK',
      severity: missed.length >= 2 ? 'medium' : 'low',
      message_key: 'disruption.missedBlock',
      detail: { count: missed.length, block_ids: missed.slice(0, 5).map((block) => block.id) },
    });
  }

  // 3. Less time or energy than the plan assumed.
  const declared = input.checkin?.minutes_available ?? null;
  if (declared != null && declared < input.capacity.time_minutes) {
    found.push({
      kind: 'CAPACITY_DROP',
      severity: declared <= 30 ? 'high' : 'medium',
      message_key: 'disruption.capacityDrop',
      detail: { available_minutes: declared, planned_minutes: input.capacity.time_minutes },
    });
  } else if (input.checkin?.energy === 'LOW') {
    found.push({
      kind: 'CAPACITY_DROP',
      severity: 'low',
      message_key: 'disruption.lowEnergy',
      detail: { energy: 'LOW' },
    });
  }

  // 4. Free time nobody planned into.
  const free = input.free_windows
    .map((window) => minutes(toDate(window.start).getTime(), toDate(window.end).getTime()))
    .reduce((total, value) => total + value, 0);
  if (free >= 30) {
    found.push({
      kind: 'UNPLANNED_TIME',
      severity: free >= 120 ? 'medium' : 'low',
      message_key: 'disruption.unplannedTime',
      detail: { free_minutes: free },
    });
  }

  // 5. A-011 — the plan itself asks for more than the day has. The system
  //    built this load, so it is the system that says so first: the minutes
  //    of the tasks scheduled into today's blocks against the time the user
  //    actually declared (or the adaptive capacity when there is no check-in).
  const todayBlocks = new Set(input.blocks.map((block) => block.id));
  const plannedTasks = input.tasks.filter(
    (task) => !TERMINAL.has(task.status) && !!task.scheduled_slot_id && todayBlocks.has(task.scheduled_slot_id),
  );
  const plannedMinutes = plannedTasks.reduce(
    (total, task) => total + Math.max(5, task.estimated_duration_minutes ?? 30),
    0,
  );
  const availableMinutes = input.checkin?.minutes_available ?? input.capacity.time_minutes;
  if (availableMinutes > 0 && plannedMinutes > availableMinutes) {
    found.push({
      kind: 'OVERLOAD',
      severity: plannedMinutes >= availableMinutes * 1.5 ? 'high' : 'medium',
      message_key: 'disruption.overload',
      detail: {
        planned_minutes: plannedMinutes,
        available_minutes: availableMinutes,
        over_by_minutes: plannedMinutes - availableMinutes,
        task_ids: [...plannedTasks]
          .sort((a, b) => (b.estimated_duration_minutes ?? 30) - (a.estimated_duration_minutes ?? 30))
          .slice(0, 5)
          .map((task) => task.id),
      },
    });
  }

  const rank: Record<Severity, number> = { high: 0, medium: 1, low: 2 };
  return found.sort((a, b) => rank[a.severity] - rank[b.severity]);
}

export interface RecoveryCandidate {
  id: string;
  title: string;
  estimated_duration_minutes: number | null;
  score: number;
}

export interface RecoveryWindow {
  start: Date | string;
  end: Date | string;
}

export interface RecoveryItem {
  task_id: string;
  start_at: string;
  end_at: string;
  reason: string;
  confidence: number;
}

/**
 * Greedy fit of the best-ranked tasks into the time that is actually left.
 *
 * Greedy is deliberate: it is explainable ("this fits here because it is the
 * next free window"), deterministic, and cheap. A task that does not fit is
 * simply not proposed — never squeezed into a slot that cannot hold it.
 */
export function planRecovery(input: {
  candidates: RecoveryCandidate[];
  windows: RecoveryWindow[];
  max_items?: number;
  default_minutes?: number;
  /** Keep the caller's window order instead of sorting by start (energy-based). */
  ordered?: boolean;
}): RecoveryItem[] {
  const maxItems = input.max_items ?? 5;
  const defaultMinutes = input.default_minutes ?? 30;
  const sorted = input.windows
    .map((window) => ({ start: toDate(window.start).getTime(), end: toDate(window.end).getTime() }))
    .filter((window) => window.end > window.start);
  const windows = input.ordered ? sorted : sorted.sort((a, b) => a.start - b.start);

  const items: RecoveryItem[] = [];
  for (const candidate of input.candidates) {
    if (items.length >= maxItems) break;
    const duration = Math.max(5, candidate.estimated_duration_minutes ?? defaultMinutes);
    const durationMs = duration * 60_000;

    for (const window of windows) {
      const room = window.end - window.start;
      if (room < durationMs) continue;
      items.push({
        task_id: candidate.id,
        start_at: new Date(window.start).toISOString(),
        end_at: new Date(window.start + durationMs).toISOString(),
        reason: 'recovery_fit',
        confidence: 0.6,
      });
      // consume the slot so the next task starts after this one
      window.start += durationMs;
      break;
    }
  }
  return items;
}

/**
 * The time actually left today: working windows clipped to `now`, minus the
 * fixed commitments that sit inside them.
 */
export function freeWindows(input: {
  windows: Array<{ start: Date | string; end: Date | string }>;
  busy: Array<{ start: Date | string; end: Date | string }>;
  now: Date;
  minimum_minutes?: number;
  /** REST_INCLUDED — minutes of rest that must follow a long block. */
  rest_minutes?: number;
  /** A block at least this long earns a rest (default 90). */
  rest_after_minutes?: number;
  /** FREE_TIME_PROTECTED — time that must stay free of planned work. */
  protected_windows?: Array<{ start: Date | string; end: Date | string }>;
}): Array<{ start: Date; end: Date }> {
  const minimum = (input.minimum_minutes ?? 10) * 60_000;
  const now = input.now.getTime();

  // A rest is not a suggestion: the time after a long block is not offered for
  // planning at all. Modelling it as a longer block keeps one sweep honest.
  const rest = Math.max(0, input.rest_minutes ?? 0) * 60_000;
  const restAfter = Math.max(0, input.rest_after_minutes ?? 90) * 60_000;

  const busy = [
    ...input.busy.map((block) => {
      const start = toDate(block.start).getTime();
      const end = toDate(block.end).getTime();
      const earned = rest > 0 && end - start >= restAfter ? rest : 0;
      return { start, end: end + earned };
    }),
    // Protected time is busy time as far as the planner is concerned.
    ...(input.protected_windows ?? []).map((block) => ({
      start: toDate(block.start).getTime(),
      end: toDate(block.end).getTime(),
    })),
  ]
    .filter((block) => block.end > block.start && !Number.isNaN(block.start) && !Number.isNaN(block.end))
    .sort((a, b) => a.start - b.start);

  const out: Array<{ start: Date; end: Date }> = [];
  for (const window of input.windows) {
    const windowStart = toDate(window.start).getTime();
    const windowEnd = toDate(window.end).getTime();
    if (Number.isNaN(windowStart) || Number.isNaN(windowEnd)) continue;

    let cursor = Math.max(windowStart, now);
    if (cursor >= windowEnd) continue;

    for (const block of busy) {
      if (block.end <= cursor) continue;
      if (block.start >= windowEnd) break;
      if (block.start > cursor) {
        const gapEnd = Math.min(block.start, windowEnd);
        if (gapEnd - cursor >= minimum) out.push({ start: new Date(cursor), end: new Date(gapEnd) });
      }
      cursor = Math.max(cursor, block.end);
      if (cursor >= windowEnd) break;
    }
    if (windowEnd - cursor >= minimum) out.push({ start: new Date(cursor), end: new Date(windowEnd) });
  }
  return out;
}
