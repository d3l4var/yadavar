/**
 * C-008 — compare plans.
 *
 * Planning used to be a black box: the user picked a method and got a day, with
 * no way to see what another method would have done with the same tasks and the
 * same free time. This runs the same shaping for each requested method over one
 * snapshot of the day and returns the summaries side by side. Pure — the service
 * gathers the snapshot, this decides what each method makes of it.
 */

import { shapePlan, type MethodChoice, type MethodType, type ShapeCandidate, type ShapeInput } from './methods';

export interface PlanComparisonItem {
  task_id: string;
  start_at: string;
  end_at: string;
  minutes: number;
}

export interface PlanComparison {
  method: { type: MethodType; configuration: Record<string, unknown> } | null;
  scheduled_count: number;
  scheduled_minutes: number;
  skipped_count: number;
  items: PlanComparisonItem[];
  skipped: Array<{ task_id: string; reason: string }>;
}

const minutesBetween = (start: string, end: string): number =>
  Math.max(0, Math.round((new Date(end).getTime() - new Date(start).getTime()) / 60_000));

export function comparePlans(input: {
  candidates: ShapeCandidate[];
  windows: ShapeInput['windows'];
  methods: Array<MethodChoice | null>;
  now: Date;
  peak_hours?: { from: number; to: number } | null;
  timezone_offset_ms?: number;
}): PlanComparison[] {
  return input.methods.map((method) => {
    const shaped = shapePlan({
      candidates: input.candidates,
      windows: input.windows,
      method,
      now: input.now,
      ...(input.peak_hours ? { peak_hours: input.peak_hours } : {}),
      ...(input.timezone_offset_ms !== undefined ? { timezone_offset_ms: input.timezone_offset_ms } : {}),
    });
    const items: PlanComparisonItem[] = shaped.items.map((item) => ({
      task_id: item.task_id,
      start_at: item.start_at,
      end_at: item.end_at,
      minutes: minutesBetween(item.start_at, item.end_at),
    }));
    return {
      method: shaped.method ? { type: shaped.method.type, configuration: shaped.method.configuration } : null,
      scheduled_count: items.length,
      scheduled_minutes: items.reduce((total, item) => total + item.minutes, 0),
      skipped_count: shaped.skipped.length,
      items,
      skipped: shaped.skipped,
    };
  });
}
