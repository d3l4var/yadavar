import clsx from 'clsx';
import { useTranslation } from 'react-i18next';
import { Target } from 'lucide-react';
import { fmtDate } from '../../lib/format';
import { labelColor } from '../../lib/color';
/**
 * One goal record, as the goals endpoint returns it: an all-day entry — the
 * commitments the user lays across whole days — with the progress of the tasks
 * scheduled into its block. `tasks` is `null` when nothing is attached, which
 * renders as an honest "no attached tasks" instead of a fake 0%.
 */
export interface CalendarGoal {
  id: string;
  title: string;
  description: string | null;
  entry_type: string;
  start_at: string;
  end_at: string;
  labels?: Array<{ id: string; name: string; color?: string | null }>;
  tasks: { total: number; completed: number } | null;
}

/**
 * The goal's own colour: the label colour the user chose, like the week view's
 * all-day ring. Without a label the ring stays neutral, because colour means
 * "a label chose this" — an unlabelled goal must look uncoloured.
 */
export const goalColor = (goal: CalendarGoal): string | null =>
  goal.labels && goal.labels.length ? labelColor(goal.labels) : null;

/**
 * Which day each goal covers, keyed by the summary's own UTC day key so the
 * rings in the month grid land on the same cells the busy tint uses. A goal
 * that ends at midnight counts its last day too (`end - 1ms`, as everywhere
 * else in this calendar).
 */
export const goalDayColors = (goals: CalendarGoal[]): Map<string, string> => {
  const DAY = 86_400_000;
  const utcDayStart = (ms: number) => {
    const d = new Date(ms);
    return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
  };
  const map = new Map<string, string>();
  for (const goal of goals) {
    const color = goalColor(goal);
    if (!color) continue;
    const startMs = new Date(goal.start_at).getTime();
    const endMs = new Date(goal.end_at).getTime();
    const to = endMs > startMs ? endMs - 1 : endMs;
    for (let cursor = utcDayStart(startMs); cursor <= to; cursor += DAY) {
      const key = new Date(cursor).toISOString().slice(0, 10);
      if (!map.has(key)) map.set(key, color);
    }
  }
  return map;
};

/** One goal card: what it is, when it runs, how its tasks are going. */
export function GoalCard({ goal }: { goal: CalendarGoal }) {
  const { t } = useTranslation();
  const color = goalColor(goal);
  const percent =
    goal.tasks && goal.tasks.total > 0 ? Math.round((goal.tasks.completed / goal.tasks.total) * 100) : null;
  return (
    <article
      className="rounded-xl border border-ink-200 p-3 transition hover:border-primary-300"
      style={color ? { boxShadow: `inset 3px 0 0 ${color}` } : undefined}
      data-testid="goal-card"
      data-goal-color={color ?? undefined}
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="text-sm font-semibold text-ink-800">{goal.title}</p>
        <p className="text-[10px] text-ink-400" dir="ltr">
          {fmtDate(goal.start_at)} → {fmtDate(goal.end_at)}
        </p>
      </div>
      {goal.description && <p className="mt-1 line-clamp-2 text-[11px] leading-5 text-ink-500">{goal.description}</p>}
      <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
        {(goal.labels ?? []).slice(0, 3).map((label) => (
          <span
            key={label.id}
            className="inline-flex items-center gap-1 rounded-full border border-ink-200 px-1.5 text-[10px] text-ink-600 dark:border-white/20 dark:text-ink-600"
          >
            {label.color && <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: label.color }} aria-hidden />}
            {label.name}
          </span>
        ))}
        {goal.tasks === null && <span className="text-[10px] text-ink-400">{t('calendarViews.goalsNoProgress')}</span>}
      </div>
      {percent !== null && (
        <div className="mt-2" data-testid="goal-progress">
          <div className="mb-1 flex justify-between text-[10px] text-ink-500">
            <span>{t('calendarViews.goalsProgress', { done: goal.tasks!.completed, total: goal.tasks!.total })}</span>
            <span>{percent}%</span>
          </div>
          <div className="h-1.5 overflow-hidden rounded-full bg-ink-100">
            <div
              className={clsx('h-full rounded-full transition-all')}
              style={{ width: `${percent}%`, backgroundColor: color ?? 'rgb(var(--primary-500))' }}
            />
          </div>
        </div>
      )}
    </article>
  );
}

/**
 * The هدف section of the aggregate views. A month (season, year) should say
 * what it is *for*, not only how busy it is — the grid above counts blocks,
 * this section names the commitments that span it.
 */
export function GoalSection({ goals, className }: { goals: CalendarGoal[]; className?: string }) {
  const { t } = useTranslation();
  return (
    <section className={clsx('card p-4', className)} data-testid="goal-section">
      <h3 className="mb-2 flex items-center gap-2 text-xs font-semibold text-ink-700">
        <Target size={14} className="text-primary-600" aria-hidden />
        {t('calendarViews.goalsHeader')}
        {goals.length > 0 && (
          <span className="rounded-full bg-ink-50 px-1.5 text-[10px] font-normal text-ink-500" data-testid="goal-count">
            {goals.length}
          </span>
        )}
      </h3>
      {goals.length === 0 ? (
        <p className="text-[11px] text-ink-400">{t('calendarViews.goalsEmpty')}</p>
      ) : (
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3" data-testid="goal-list">
          {goals.map((goal) => (
            <GoalCard key={goal.id} goal={goal} />
          ))}
        </div>
      )}
    </section>
  );
}
