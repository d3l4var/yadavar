import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { BatteryLow, CheckCircle2, Clock, Plus, Sparkles, Sun } from 'lucide-react';
import { errorMessage, get, post, qs } from '../lib/api';
import { Badge, EmptyState, ErrorState, LoadingBlock, PageHeader, useToast } from '../components/ui';
import {
  ENERGY_LABELS,
  ENTRY_LABELS,
  ENTRY_TONES,
  PRIORITY_LABELS,
  TIME_OF_DAY_LABELS,
  endOfDay,
  fmtLongDate,
  fmtTime,
  minutesLabel,
  num,
  relativeDay,
  startOfDay,
  toDateInput,
} from '../lib/format';
import type {
  CalendarEntry,
  ContextSnapshot,
  NextActionsResponse,
  Note,
  QuickWinsResponse,
  Task,
} from '../lib/types';

export default function Today() {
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
    queryFn: () => get<NextActionsResponse>('/tasks/next-actions?limit=6'),
  });
  const context = useQuery({ queryKey: ['context'], queryFn: () => get<ContextSnapshot>('/planning/context') });

  const complete = useMutation({
    mutationFn: (id: string) => post<Task>(`/tasks/${id}/complete`, {}),
    onSuccess: () => {
      void queryClient.invalidateQueries();
      notify('عالی! یک کار کوچک انجام شد.', 'success');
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
        title="امروز"
        subtitle={fmtLongDate(now)}
        actions={
          <Link to="/calendar" className="btn-soft">
            <Plus size={16} /> افزودن به تقویم
          </Link>
        }
      />

      <div className="mb-5 grid gap-3 sm:grid-cols-3">
        <div className="card p-4">
          <p className="text-xs text-ink-500">زمان آزاد امروز</p>
          <p className="mt-1 text-2xl font-bold">
            {Math.floor(freeMinutes / 60)}
            <span className="text-sm font-normal text-ink-400"> ساعت</span>
          </p>
          <p className="text-[11px] text-ink-400">{Math.round(freeMinutes % 60)} دقیقه باقی‌مانده</p>
        </div>
        <div className="card p-4">
          <p className="text-xs text-ink-500">کارهای سریع</p>
          <p className="mt-1 text-2xl font-bold">{quickWins.data?.count ?? 0}</p>
          <p className="text-[11px] text-ink-400">زیر ۲ دقیقه — همین حالا انجام بده</p>
        </div>
        <div className="card p-4">
          <p className="text-xs text-ink-500">بلوک‌های امروز</p>
          <p className="mt-1 text-2xl font-bold">{entryList.length}</p>
          <p className="text-[11px] text-ink-400">
            {context.data?.time_context?.time_of_day
              ? TIME_OF_DAY_LABELS[context.data.time_context.time_of_day] ?? 'امروز'
              : 'برنامه روز'}
          </p>
        </div>
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <section className="card p-5">
          <div className="mb-3 flex items-center gap-2">
            <CheckCircle2 size={17} className="text-emerald-600" />
            <h2 className="section-title">کارهای سریع (۲ دقیقه‌ای)</h2>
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
                    aria-label={`تکمیل ${task.title}`}
                  />
                  <Link to={`/tasks?task=${task.id}`} className="flex-1 truncate text-sm hover:underline">
                    {task.title}
                  </Link>
                  <Badge tone="green">{minutesLabel(task.estimated_duration_minutes)}</Badge>
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState title="کار سریعی نیست" hint="هر چیزی زیر ۲ دقیقه اینجا ظاهر می‌شود." />
          )}
        </section>

        <section className="card p-5">
          <div className="mb-3 flex items-center gap-2">
            <Sun size={17} className="text-amber-500" />
            <h2 className="section-title">برنامه امروز</h2>
          </div>
          {entries.isLoading ? (
            <LoadingBlock />
          ) : entries.isError ? (
            <ErrorState message={errorMessage(entries.error)} onRetry={() => void entries.refetch()} />
          ) : entryList.length ? (
            <ul className="space-y-2">
              {entryList.map((entry) => (
                <li key={entry.id} className="flex items-center gap-3 rounded-xl border border-ink-100 p-2.5">
                  <span className="w-14 shrink-0 text-xs font-medium text-ink-500" dir="ltr">
                    {fmtTime(entry.start_at)}
                  </span>
                  <span className="flex-1 truncate text-sm">{entry.title}</span>
                  <Badge tone={ENTRY_TONES[entry.entry_type]}>{ENTRY_LABELS[entry.entry_type]}</Badge>
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState
              title="برنامه‌ای برای امروز نداری. آرامش!"
              hint="یک بلوک تمرکز اضافه کن یا از ثبت سریع استفاده کن."
              action={
                <Link to="/calendar" className="btn-soft mt-2">
                  تقویم
                </Link>
              }
            />
          )}
        </section>

        <section className="card p-5">
          <div className="mb-3 flex items-center gap-2">
            <Sparkles size={17} className="text-primary-600" />
            <h2 className="section-title">اقدام‌های بعدی</h2>
          </div>
          {nextActions.isLoading ? (
            <LoadingBlock />
          ) : nextActions.isError ? (
            <ErrorState message={errorMessage(nextActions.error)} onRetry={() => void nextActions.refetch()} />
          ) : actionList.length ? (
            <ul className="space-y-2">
              {actionList.map((task) => (
                <li key={task.id} className="flex items-center gap-2 rounded-xl border border-ink-100 p-2.5">
                  <Link to={`/tasks?task=${task.id}`} className="min-w-0 flex-1 truncate text-sm hover:underline">
                    {task.title}
                  </Link>
                  {task.energy_level && <Badge tone="violet">{ENERGY_LABELS[task.energy_level]}</Badge>}
                  {task.due_date && <Badge tone="amber">{relativeDay(task.due_date)}</Badge>}
                  {task.user_priority && <Badge tone="ink">{PRIORITY_LABELS[task.user_priority]}</Badge>}
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState title="اقدام بعدی‌ای ثبت نشده" hint="از ثبت سریع (Ctrl+K) استفاده کن." />
          )}
        </section>

        <section className="card p-5">
          <div className="mb-3 flex items-center gap-2">
            <Clock size={17} className="text-ink-500" />
            <h2 className="section-title">یادداشت روزانه</h2>
          </div>
          {daily.isLoading ? (
            <LoadingBlock />
          ) : daily.isError ? (
            <ErrorState message={errorMessage(daily.error)} onRetry={() => void daily.refetch()} />
          ) : (
            <>
              <p className="line-clamp-6 whitespace-pre-wrap text-sm leading-7 text-ink-700">{daily.data?.content}</p>
              <Link to={`/notes?note=${daily.data?.id ?? ''}`} className="btn-ghost mt-3 px-2 text-xs">
                باز کردن یادداشت‌ها ←
              </Link>
            </>
          )}
        </section>
      </div>

      {context.data?.energy_distribution?.length ? (
        <section className="card mt-5 p-5">
          <div className="mb-2 flex items-center gap-2">
            <BatteryLow size={17} className="text-violet-600" />
            <h2 className="section-title">توزیع انرژی کارها</h2>
          </div>
          <div className="flex flex-wrap gap-2">
            {context.data.energy_distribution.map((item) => (
              <Badge key={item.energy_level ?? 'none'} tone="violet">
                {item.energy_level ? ENERGY_LABELS[item.energy_level] : 'بدون سطح'}: {item.count}
              </Badge>
            ))}
          </div>
        </section>
      ) : null}

      {context.data?.priority_context?.upcoming_deadlines?.length ? (
        <section className="card mt-5 p-5">
          <h2 className="mb-2 section-title">موعدهای نزدیک</h2>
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
          {context.data?.priority_context.urgent_tasks_count} کار فوری تا پایان امروز — یکی را انتخاب کن، نه همه را.
        </p>
      ) : null}
    </div>
  );
}
