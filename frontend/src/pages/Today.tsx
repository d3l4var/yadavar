import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import CheckinCard from '../components/CheckinCard';
import OnboardingCard from '../components/OnboardingCard';
import NextActionCard from '../components/NextActionCard';
import BlockedList from '../components/BlockedList';
import DisruptionCard from '../components/DisruptionCard';
import LearningCard from '../components/LearningCard';
import FocusRoomCard from '../components/FocusRoomCard';
import InsightCard from '../components/InsightCard';
import { SuggestionList } from '../components/discovery/SuggestionList';
import { useTranslation } from 'react-i18next';
import { BatteryLow, CheckCircle2, Clock, Plus, Sparkles, Sun } from 'lucide-react';
import { errorMessage, get, post, qs } from '../lib/api';
import { Badge, EmptyState, ErrorState, LoadingBlock, PageHeader, useToast } from '../components/ui';
import {
  ENTRY_TONES,
  endOfDay,
  energyLabel,
  entryLabel,
  fmtLongDate,
  fmtTime,
  minutesLabel,
  num,
  priorityLabel,
  relativeDay,
  startOfDay,
  timeOfDayLabel,
  toDateInput,
} from '../lib/format';
import type {
  CalendarEntry,
  ContextSnapshot,
  NextActionsResponse,
  Note,
  QuickWinsResponse,
  ReentryReport,
  Task,
} from '../lib/types';

export default function Today() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const { notify } = useToast();
  const now = new Date();
  const dateKey = toDateInput(now);

  const entries = useQuery({
    queryKey: ['entries-today', dateKey],
    queryFn: () =>
      get<CalendarEntry[]>(
        `/calendar/entries${qs({ start_date: startOfDay(now).toISOString(), end_date: endOfDay(now).toISOString(), limit: 100 })}`,
      ),
  });
  const daily = useQuery({ queryKey: ['daily', dateKey], queryFn: () => get<Note>(`/notes/daily/${dateKey}`) });
  const quickWins = useQuery({ queryKey: ['quick-wins'], queryFn: () => get<QuickWinsResponse>('/tasks/quick-wins') });
  const nextActions = useQuery({
    queryKey: ['next-actions'],
    // snapshot=true only here: this is the one place the list is actually read,
    // so background refetches and other pages never write a snapshot.
    queryFn: () => get<NextActionsResponse>('/tasks/next-actions?limit=6&snapshot=true'),
  });
  const context = useQuery({ queryKey: ['context'], queryFn: () => get<ContextSnapshot>('/planning/context') });
  // A-010 — after quiet days the page offers a gentle door back in.
  const reentry = useQuery({ queryKey: ['reentry'], queryFn: () => get<ReentryReport>('/planning/reentry') });
  const [reentryDismissed, setReentryDismissed] = useState(() => localStorage.getItem('yadavar-reentry-dismissed') === dateKey);

  const complete = useMutation({
    mutationFn: (id: string) => post<Task>(`/tasks/${id}/complete`, {}),
    onSuccess: () => {
      void queryClient.invalidateQueries();
      notify(t('today.doneToast'), 'success');
    },
    onError: (error) => notify(errorMessage(error), 'error'),
  });

  const freeMinutes = context.data?.capacity_context?.free_minutes_today ?? 0;
  const quickWinList = quickWins.data?.quick_wins ?? [];
  const actionList = nextActions.data?.next_actions ?? [];
  const entryList = entries.data ?? [];

  return (
    <div>
      <PageHeader
        title={t('today.title')}
        subtitle={fmtLongDate(now)}
        actions={
          <Link to="/calendar" className="btn-soft">
            <Plus size={16} /> {t('today.addToCalendar')}
          </Link>
        }
      />

      {reentry.data?.needs_reentry && !reentryDismissed && (
        <section className="card mb-5 border-primary-200 p-5" data-testid="reentry-card">
          <div className="mb-2 flex items-center gap-2">
            <Sparkles size={17} className="text-primary-600" />
            <h2 className="section-title">{t('reentry.title')}</h2>
          </div>
          <p className="text-sm text-ink-600">{t('reentry.body', { count: reentry.data.days_away ?? 0 })}</p>
          <div className="mt-3 flex flex-wrap gap-2">
            {reentry.data.suggestions.map((item) => (
              <Link key={item.id} to={`/tasks?task=${item.id}`} className="btn-soft" data-testid={`reentry-suggestion-${item.id}`}>
                {item.title}
                {item.estimated_duration_minutes ? (
                  <span className="ms-1 text-xs text-ink-400">· {minutesLabel(item.estimated_duration_minutes)}</span>
                ) : null}
              </Link>
            ))}
          </div>
          <button
            className="btn-ghost mt-3 text-xs"
            data-testid="reentry-dismiss"
            onClick={() => {
              localStorage.setItem('yadavar-reentry-dismissed', dateKey);
              setReentryDismissed(true);
            }}
            type="button"
          >
            {t('reentry.dismiss')}
          </button>
        </section>
      )}

      <section className="card mb-5 p-5" data-testid="today-next-action">
        <div className="mb-3 flex items-center gap-2">
          <Sparkles size={17} className="text-primary-600" />
          <h2 className="section-title">{t('today.nextActions')}</h2>
        </div>
        <NextActionCard
          data={nextActions.data}
          isLoading={nextActions.isLoading}
          isError={nextActions.isError}
          error={nextActions.error}
          onRetry={() => void nextActions.refetch()}
        />
        {!!nextActions.data?.blocked?.length && (
          <div className="mt-4">
            <BlockedList items={nextActions.data.blocked} />
          </div>
        )}
      </section>

      <div className="mb-5 grid gap-3 sm:grid-cols-3" data-testid="today-summary-stats">
        <div className="card p-4">
          <p className="text-xs text-ink-500">{t('today.freeTime')}</p>
          <p className="mt-1 text-2xl font-bold">
            {Math.floor(freeMinutes / 60)}
            <span className="text-sm font-normal text-ink-400"> {t('today.hourUnit')}</span>
          </p>
          <p className="text-[11px] text-ink-400">{t('today.minutesLeft', { count: Math.round(freeMinutes % 60) })}</p>
        </div>
        <div className="card p-4">
          <p className="text-xs text-ink-500">{t('today.quickTasks')}</p>
          <p className="mt-1 text-2xl font-bold">{quickWins.data?.count ?? 0}</p>
          <p className="text-[11px] text-ink-400">{t('today.underTwoMin')}</p>
        </div>
        <div className="card p-4">
          <p className="text-xs text-ink-500">{t('today.todayBlocks')}</p>
          <p className="mt-1 text-2xl font-bold">{entryList.length}</p>
          <p className="text-[11px] text-ink-400">
            {context.data?.time_context?.time_of_day
              ? timeOfDayLabel(context.data.time_context.time_of_day) || t('today.title')
              : t('today.dayPlan')}
          </p>
        </div>
      </div>

      <div className="mb-5 space-y-4">
        <OnboardingCard />
        <CheckinCard />
        <DisruptionCard />
        <LearningCard />
        <InsightCard />
        <FocusRoomCard />
      </div>

      <div className="grid gap-5 lg:grid-cols-2 [&>section]:min-w-0">
        <section className="card p-5">
          <div className="mb-3 flex items-center gap-2">
            <CheckCircle2 size={17} className="text-emerald-600" />
            <h2 className="section-title">{t('today.quickWinsTitle')}</h2>
          </div>
          {quickWins.isLoading ? (
            <LoadingBlock />
          ) : quickWins.isError ? (
            <ErrorState message={errorMessage(quickWins.error)} onRetry={() => void quickWins.refetch()} />
          ) : quickWinList.length ? (
            <ul className="space-y-2">
              {quickWinList.map((task) => (
                <li key={task.id} className="flex items-center gap-3 rounded-xl border border-ink-100 p-2.5">
                  <input
                    type="checkbox"
                    className="h-4 w-4 accent-primary-500"
                    checked={false}
                    onChange={() => complete.mutate(task.id)}
                    aria-label={t('today.completeAria', { title: task.title })}
                  />
                  <Link to={`/tasks?task=${task.id}`} className="flex-1 truncate text-sm hover:underline">
                    {task.title}
                  </Link>
                  <Badge tone="green">{minutesLabel(task.estimated_duration_minutes)}</Badge>
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState title={t('today.noQuickWins')} hint={t('today.noQuickWinsHint')} />
          )}
        </section>

        <section className="card p-5" data-testid="today-plan">
          <div className="mb-3 flex items-center gap-2">
            <Sun size={17} className="text-amber-500" />
            <h2 className="section-title">{t('today.todayPlan')}</h2>
          </div>
          {entries.isLoading ? (
            <LoadingBlock />
          ) : entries.isError ? (
            <ErrorState message={errorMessage(entries.error)} onRetry={() => void entries.refetch()} />
          ) : entryList.length ? (
            <ul className="space-y-2">
              {entryList.map((entry) => {
                // An all-day block has no clock time, and a block that started
                // yesterday only continues today — showing 00:00 or the start
                // time alone reads as if the block began this morning.
                const continued = new Date(entry.start_at).getTime() < startOfDay(now).getTime();
                return (
                  <li
                    key={entry.id}
                    className="flex items-center gap-3 rounded-xl border border-ink-100 p-2.5"
                    data-testid={`today-row-${entry.id}`}
                  >
                    <span className="w-16 shrink-0 text-xs font-medium text-ink-500" dir={entry.all_day ? undefined : 'ltr'}>
                      {entry.all_day ? t('calendar.allDay') : fmtTime(entry.start_at)}
                    </span>
                    <span className="flex-1 truncate text-sm">{entry.title}</span>
                    {continued && (
                      <Badge tone="ink">
                        {t('today.continued')}
                      </Badge>
                    )}
                    <Badge tone={ENTRY_TONES[entry.entry_type]}>{entryLabel(entry.entry_type)}</Badge>
                  </li>
                );
              })}
            </ul>
          ) : (
            <EmptyState
              title={t('today.noPlan')}
              hint={t('today.noPlanHint')}
              action={
                <Link to="/calendar" className="btn-soft mt-2">
                  {t('calendar.title')}
                </Link>
              }
            />
          )}
        </section>

        <section className="card p-5">
          <div className="mb-3 flex items-center gap-2">
            <Sparkles size={17} className="text-primary-600" />
            <h2 className="section-title">{t('events.discovery')}</h2>
          </div>
          <SuggestionList />
        </section>

        <section className="card p-5">
          <div className="mb-3 flex items-center gap-2">
            <Clock size={17} className="text-ink-500" />
            <h2 className="section-title">{t('today.dailyNote')}</h2>
          </div>
          {daily.isLoading ? (
            <LoadingBlock />
          ) : daily.isError ? (
            <ErrorState message={errorMessage(daily.error)} onRetry={() => void daily.refetch()} />
          ) : (
            <>
              <p className="line-clamp-6 whitespace-pre-wrap text-sm leading-7 text-ink-700">{daily.data?.content}</p>
              <Link to={`/notes?note=${daily.data?.id ?? ''}`} className="btn-ghost mt-3 px-2 text-xs">
                {t('today.openNotes')}
              </Link>
            </>
          )}
        </section>
      </div>

      {context.data?.energy_distribution?.length ? (
        <section className="card mt-5 p-5">
          <div className="mb-2 flex items-center gap-2">
            <BatteryLow size={17} className="text-violet-600" />
            <h2 className="section-title">{t('today.energyDist')}</h2>
          </div>
          <div className="flex flex-wrap gap-2">
            {context.data.energy_distribution.map((item) => (
              <Badge key={item.energy_level ?? 'none'} tone="violet">
                {item.energy_level ? energyLabel(item.energy_level) : t('common.noLevel')}: {item.count}
              </Badge>
            ))}
          </div>
        </section>
      ) : null}

      {context.data?.priority_context?.upcoming_deadlines?.length ? (
        <section className="card mt-5 p-5">
          <h2 className="mb-2 section-title">{t('today.upcomingDeadlines')}</h2>
          <ul className="space-y-1 text-sm">
            {context.data.priority_context.upcoming_deadlines.map((deadline) => (
              <li key={deadline.id} className="flex justify-between rounded-lg bg-ink-50 px-2 py-1.5">
                <span className="truncate">{deadline.title}</span>
                <span className="text-[11px] text-ink-400">{relativeDay(deadline.due_date)}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {num(context.data?.priority_context?.urgent_tasks_count) ? (
        <p className="mt-4 text-center text-[11px] text-ink-400">
          {t('today.urgent', { count: context.data?.priority_context.urgent_tasks_count })}
        </p>
      ) : null}
    </div>
  );
}
