import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { CalendarCheck, Check, Clock, Scissors, X } from 'lucide-react';
import clsx from 'clsx';
import { errorMessage, get, post } from '../lib/api';
import { EmptyState, LoadingBlock, PageHeader, useToast } from '../components/ui';

/**
 * The end-of-day review.
 *
 * The server has been building this for a while — what got done, what is still open,
 * what is overdue, what tomorrow already has committed, and three suggestions — and no
 * page asked for it. The data existed to help a decision nobody was invited to make.
 *
 * The tone matters more than the layout. This is not a scorecard: the server's own
 * message says "today nothing was recorded; let's start tomorrow with one small step",
 * and the four choices are all neutral. "Drop" cancels a task, which is a legitimate
 * answer to "this is not happening", not a failure.
 *
 * Decisions are collected locally and sent once. Sending each click immediately would
 * make "postpone" irreversible if the user changes their mind while reading the list.
 */

interface TaskBrief {
  id: string;
  title: string;
  status: string;
  due_date: string | null;
  estimated_duration_minutes: number | null;
  user_priority: number | null;
  context: string | null;
}

interface DailyReview {
  date: string;
  timezone: string;
  stats: { completed: number; open: number; overdue: number };
  completed: TaskBrief[];
  pending: TaskBrief[];
  overdue: TaskBrief[];
  tomorrow_commitments: Array<{ id: string; title: string; entry_type: string; start_at: string; end_at: string }>;
  suggestions: TaskBrief[];
  message: string;
}

type Action = 'keep' | 'postpone' | 'drop' | 'breakdown';

export default function DailyReviewPage() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const { notify } = useToast();
  const [decisions, setDecisions] = useState<Record<string, Action>>({});

  const review = useQuery({ queryKey: ['daily-review'], queryFn: () => get<DailyReview>('/planning/daily-review') });

  const submit = useMutation({
    mutationFn: () =>
      post<{ applied: number }>('/planning/daily-review/decisions', {
        decisions: Object.entries(decisions).map(([task_id, action]) => ({ task_id, action })),
      }),
    onSuccess: (result) => {
      setDecisions({});
      notify(t('review.applied', { count: result.applied }), 'success');
      void queryClient.invalidateQueries({ queryKey: ['daily-review'] });
      void queryClient.invalidateQueries({ queryKey: ['tasks'] });
    },
    onError: (error) => notify(errorMessage(error), 'error'),
  });

  const data = review.data;
  // Overdue first: those are the ones a person avoids looking at.
  const candidates = [...(data?.overdue ?? []), ...(data?.pending ?? [])].filter(
    (task, index, all) => all.findIndex((other) => other.id === task.id) === index,
  );
  const chosen = Object.keys(decisions).length;

  const setDecision = (id: string, action: Action) =>
    setDecisions((current) => {
      // Clicking the same choice twice clears it: a decision must be as easy to take
      // back as to make, or people stop making them.
      if (current[id] === action) {
        const { [id]: _removed, ...rest } = current;
        return rest;
      }
      return { ...current, [id]: action };
    });

  const ACTIONS: Array<{ key: Action; labelKey: string; icon: typeof Check }> = [
    { key: 'keep', labelKey: 'review.keep', icon: Check },
    { key: 'postpone', labelKey: 'review.postpone', icon: Clock },
    { key: 'drop', labelKey: 'review.drop', icon: X },
    { key: 'breakdown', labelKey: 'review.breakdown', icon: Scissors },
  ];

  return (
    <div>
      <PageHeader title={t('review.title')} subtitle={t('review.subtitle')} />

      {review.isLoading ? (
        <LoadingBlock />
      ) : !data ? (
        <EmptyState title={t('review.unavailable')} hint={t('review.unavailableHint')} />
      ) : (
        <div className="space-y-4">
          <section className="card p-5" data-testid="review-summary">
            <p className="text-sm leading-6 text-ink-700">{data.message}</p>
            <dl className="mt-3 grid grid-cols-3 gap-2 text-center">
              {[
                { key: 'completed', label: t('review.done'), value: data.stats.completed, tone: 'text-emerald-700' },
                { key: 'open', label: t('review.open'), value: data.stats.open, tone: 'text-ink-700' },
                { key: 'overdue', label: t('review.overdue'), value: data.stats.overdue, tone: 'text-amber-700' },
              ].map((stat) => (
                <div key={stat.key} className="rounded-xl bg-ink-50 p-2" data-testid={`review-stat-${stat.key}`}>
                  <dt className="text-[10px] text-ink-500">{stat.label}</dt>
                  <dd className={clsx('text-lg font-bold', stat.tone)}>{stat.value}</dd>
                </div>
              ))}
            </dl>
          </section>

          <section className="card p-5">
            <h2 className="section-title mb-1 flex items-center gap-2">
              <CalendarCheck size={15} className="text-primary-600" aria-hidden />
              {t('review.tomorrow')}
            </h2>
            <p className="mb-2 text-[11px] text-ink-500">{t('review.tomorrowHint')}</p>
            {data.tomorrow_commitments.length === 0 ? (
              <p className="text-[11px] text-ink-400" data-testid="review-tomorrow-empty">
                {t('review.tomorrowEmpty')}
              </p>
            ) : (
              <ul className="space-y-1">
                {data.tomorrow_commitments.map((entry) => (
                  <li key={entry.id} className="flex items-center justify-between gap-2 rounded-lg bg-ink-50 px-2 py-1.5 text-[11px]">
                    <span className="truncate text-ink-700">{entry.title}</span>
                    <span className="shrink-0 text-ink-400" dir="ltr">
                      {new Date(entry.start_at).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="card p-5" data-testid="review-decisions">
            <h2 className="section-title mb-1">{t('review.decide')}</h2>
            <p className="mb-3 text-[11px] leading-5 text-ink-500">{t('review.decideHint')}</p>

            {candidates.length === 0 ? (
              <p className="text-[11px] text-ink-400" data-testid="review-nothing-to-decide">
                {t('review.nothingToDecide')}
              </p>
            ) : (
              <ul className="space-y-2">
                {candidates.map((task) => (
                  <li key={task.id} className="rounded-xl border border-ink-100 p-2" data-testid="review-task">
                    <p className="text-xs font-medium text-ink-800">{task.title}</p>
                    <div className="mt-1 flex flex-wrap gap-1">
                      {ACTIONS.map(({ key, labelKey, icon: Icon }) => {
                        const active = decisions[task.id] === key;
                        return (
                          <button
                            key={key}
                            type="button"
                            aria-pressed={active}
                            data-testid={`review-${key}`}
                            onClick={() => setDecision(task.id, key)}
                            className={clsx(
                              'flex items-center gap-1 rounded-lg px-2 py-1 text-[10px] transition',
                              active ? 'bg-primary-600 text-white' : 'bg-ink-50 text-ink-600 hover:bg-ink-100',
                            )}
                          >
                            <Icon size={11} /> {t(labelKey)}
                          </button>
                        );
                      })}
                    </div>
                  </li>
                ))}
              </ul>
            )}

            <div className="mt-3 flex items-center gap-2">
              <button
                type="button"
                className="btn-primary"
                disabled={chosen === 0 || submit.isPending}
                onClick={() => submit.mutate()}
                data-testid="review-submit"
              >
                {submit.isPending ? t('review.applying') : t('review.apply', { count: chosen })}
              </button>
              {chosen > 0 && (
                <button type="button" className="btn-ghost text-xs" onClick={() => setDecisions({})} data-testid="review-clear">
                  {t('review.clear')}
                </button>
              )}
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
