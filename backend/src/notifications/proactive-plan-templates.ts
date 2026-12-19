/**
 * A3.2 — Proactive plan templates (pure).
 *
 * A3.1 decided a suggestion is "a sentence, not an action". A3.2 keeps that
 * boundary and adds exactly one thing: the sentence can now carry a one-step
 * `tasks.update` plan the user approves with a single click from the bell.
 *
 * This file is the whole intelligence of that step, and it is deliberately
 * dumb: two rules, two deterministic templates, no LLM anywhere. A template
 * that needed a model to fill in `input` would break the privacy boundary the
 * plan contract guards (ADR-A01 §5.2) — the values here come from the user's
 * own task row and the clock, nothing else.
 *
 *   * OVERDUE_TASK → tasks.update { task_id, due_date: end of the user's
 *     local today } — the task shows up in today's plan without inventing a
 *     schedule the user never agreed to.
 *   * STALLED_TASK → tasks.update { task_id, status: 'READY' } — a stuck
 *     "in progress" goes back to the ranking pool instead of haunting the
 *     user with guilt.
 *
 * No `task_title` in the input: the id is what changes, and the plan body is
 * the user's own row — but the plan must stay free of copies of user text
 * (spec A3.2, D2/D3), and the notification — which already carries the
 * title — stays the place the user reads the task's name.
 */
import { PlanBodySchema, MAX_STEPS_PER_PLAN, type PlanBody } from '../agent/plans/plan-contract';
import { safeTimezone } from '../ranking/capacity';
import { proposeSubtasks } from '../tasks/task-scoring';
import { isSplittable, type ProactiveCandidate, type ProactiveTask } from './proactive-rules';

/** The intent recorded on agent_plans rows the sweep builds. */
export const PROACTIVE_INTENT = 'PROACTIVE_SUGGEST';

/** The seed the plan's message_digest is taken over — dedup, not reconstruction. */
export function proactivePlanDigest(rule: string, taskId: string): string {
  return `proactive:${rule}:${taskId}`;
}

/**
 * The last millisecond of the user's local day, as an ISO string.
 *
 * `Intl` gives the local Y-M-D and the zone's offset at `now`; the end of the
 * day is that local midnight minus one millisecond, expressed back in UTC. A
 * timezone that cannot be resolved degrades to the UTC day — a broken zone
 * must produce a working suggestion, not a broken sweep.
 */
export function endOfLocalDay(now: Date, timezone: string | null | undefined): string {
  try {
    const tz = safeTimezone(timezone);
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(now); // en-CA formats as YYYY-MM-DD
    const [year, month, day] = parts.split('-').map(Number);

    const offsetMinutes = localOffsetMinutes(now, tz);
    const localEndOfDay = Date.UTC(year, month - 1, day, 23, 59, 59, 999);
    return new Date(localEndOfDay - offsetMinutes * 60_000).toISOString();
  } catch {
    return new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 23, 59, 59, 999),
    ).toISOString();
  }
}

/** The zone's offset at `now`, in minutes east of UTC (e.g. Tehran → 210). */
function localOffsetMinutes(now: Date, tz: string): number {
  const formatted = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    timeZoneName: 'longOffset',
  }).format(now); // "12/19/2026, GMT+03:30"
  const match = formatted.match(/GMT([+-])(\d{2}):(\d{2})/);
  if (!match) return 0;
  const sign = match[1] === '-' ? -1 : 1;
  return sign * (Number(match[2]) * 60 + Number(match[3]));
}

/**
 * A3.3 — the steps a SPLIT plan would create, or null when the task is not
 * eligible (spec D2). `proposeSubtasks` is the deterministic breakdown the
 * manual breakdown button already uses: first step under 15 minutes, every
 * step under 90, 3–7 steps — capped here at the plan contract's 5 steps
 * (spec D3), keeping the first physical step in place.
 *
 * No LLM anywhere: the titles come from the user's own task title and a fixed
 * template, so nothing leaves the server (ADR-A01 §5.2, D1).
 */
export function splitSteps(
  task: ProactiveTask,
  now: Date,
): Array<{ title: string; estimated_duration_minutes: number }> | null {
  if (!isSplittable(task, now)) return null;
  return proposeSubtasks(task.title, task.estimated_duration_minutes as number)
    .slice(0, MAX_STEPS_PER_PLAN)
    // `tasks.create` accepts titles up to 200 characters; a long parent title
    // plus the template prefix would otherwise fail input validation at
    // execution time and turn a step into a FAILED row.
    .map((step) => ({ ...step, title: step.title.slice(0, 200) }));
}

/**
 * Build the plan body for a candidate. The body is validated against
 * the plan contract here, at construction time — a template that could emit a
 * row the executor would refuse is a bug this file refuses to ship.
 *
 * A3.3 adds the second STALLED template: a stalled task with no sub-tasks and
 * an estimate of at least 30 minutes is split into up to five `tasks.create`
 * steps under the parent, instead of being pushed back to READY unsplit. Every
 * step carries its real input (spec D4); the parent is never written to, so the
 * steps are independent and a partial failure is safe.
 */
export function buildProactivePlanBody(
  candidate: ProactiveCandidate,
  now: Date,
  timezone: string | null | undefined,
  persian = true,
): PlanBody {
  if (candidate.rule === 'STALLED_TASK') {
    const steps = splitSteps(candidate.task, now);
    if (steps && steps.length > 0) {
      const parent = candidate.task;
      const splitStepsBody = steps.map((step) => ({
        tool: 'tasks.create',
        input_shape: { title: 'string', parent_task_id: 'string', estimated_duration_minutes: 'number' },
        input: {
          title: step.title,
          parent_task_id: parent.id,
          estimated_duration_minutes: step.estimated_duration_minutes,
          parent_task_title: parent.title,
        },
        why: persian
          ? `ساخت گام «${step.title}» (${step.estimated_duration_minutes} دقیقه)`
          : `Creates the step "${step.title}" (${step.estimated_duration_minutes} min)`,
        kind: 'write' as const,
        needs_data: true,
      }));
      return PlanBodySchema.parse({ steps: splitStepsBody });
    }
  }

  const step =
    candidate.rule === 'OVERDUE_TASK'
      ? {
          tool: 'tasks.update',
          input_shape: { task_id: 'string', due_date: 'string' },
          input: { task_id: candidate.task.id, due_date: endOfLocalDay(now, timezone) },
          why: persian
            ? 'موعد این کار را به پایان امروز می‌برم تا در برنامهٔ امروز دیده شود.'
            : "Moves the due date to the end of today so the task shows up in today's plan.",
          kind: 'write' as const,
          needs_data: true,
        }
      : {
          tool: 'tasks.update',
          input_shape: { task_id: 'string', status: 'string' },
          input: { task_id: candidate.task.id, status: 'READY' },
          why: persian
            ? 'این کار را به حالت آماده برمی‌گردانم تا دوباره وارد رتبه‌بندی شود.'
            : 'Puts the stuck task back into READY so it re-enters the ranking.',
          kind: 'write' as const,
          needs_data: true,
        };

  return PlanBodySchema.parse({ steps: [step] });
}
