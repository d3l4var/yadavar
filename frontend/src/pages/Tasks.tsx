import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import {
  CheckCircle2,
  Clock,
  ListChecks,
  Play,
  Plus,
  Sparkles,
  Trash2,
  Wand2,
  Zap,
} from 'lucide-react';
import clsx from 'clsx';
import { del, errorMessage, get, patch, post, qs } from '../lib/api';
import {
  Badge,
  Drawer,
  EmptyState,
  ErrorState,
  Field,
  LoadingBlock,
  Modal,
  PageHeader,
  useToast,
} from '../components/ui';
import {
  ENERGY_LABELS,
  PRIORITY_LABELS,
  STATUS_LABELS,
  minutesLabel,
  num,
  relativeDay,
  toLocalInput,
} from '../lib/format';
import type {
  BreakdownProposal,
  BreakdownResult,
  Calendar,
  CalendarEntry,
  ContinueAssist,
  EnergyLevel,
  NextActionsResponse,
  PriorityLevel,
  QuickWinsResponse,
  StartAssist,
  Task,
  TaskStatus,
} from '../lib/types';

const STATUS_OPTIONS: TaskStatus[] = [
  'INBOX',
  'READY',
  'SCHEDULED',
  'IN_PROGRESS',
  'COMPLETED',
  'BLOCKED',
  'STUCK',
  'CANCELED',
  'ARCHIVED',
];

interface TaskEdit {
  title: string;
  description: string;
  user_priority: PriorityLevel | '';
  energy_level: EnergyLevel | '';
  context: string;
  estimated_duration_minutes: string;
  due_date: string;
}

const toEdit = (task: Task): TaskEdit => ({
  title: task.title,
  description: task.description ?? '',
  user_priority: task.user_priority ?? '',
  energy_level: task.energy_level ?? '',
  context: task.context ?? '',
  estimated_duration_minutes: task.estimated_duration_minutes ? String(task.estimated_duration_minutes) : '',
  due_date: task.due_date ? toLocalInput(new Date(task.due_date)) : '',
});

export default function Tasks() {
  const queryClient = useQueryClient();
  const { notify } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();
  const [status, setStatus] = useState('');
  const [context, setContext] = useState('');
  const [energy, setEnergy] = useState('');
  const [quickTitle, setQuickTitle] = useState('');
  const [createOpen, setCreateOpen] = useState(searchParams.get('new') === '1');
  const [selectedId, setSelectedId] = useState<string | null>(searchParams.get('task'));
  const [edit, setEdit] = useState<TaskEdit | null>(null);
  const [stepTitle, setStepTitle] = useState('');
  const [proposal, setProposal] = useState<BreakdownProposal | null>(null);
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [scheduleForm, setScheduleForm] = useState({ calendar_id: '', start_at: '', end_at: '' });
  const [newTask, setNewTask] = useState({
    title: '',
    context: '',
    energy_level: '',
    user_priority: '',
    estimated_duration_minutes: '',
  });

  const tasks = useQuery({
    queryKey: ['tasks', status, context, energy],
    queryFn: () =>
      get<Task[]>(`/tasks${qs({ status, context, energy_level: energy, limit: 100 })}`),
  });
  const nextActions = useQuery({
    queryKey: ['next-actions', context, energy],
    queryFn: () => get<NextActionsResponse>(`/tasks/next-actions${qs({ context, energy_level: energy, limit: 5 })}`),
  });
  const quickWins = useQuery({ queryKey: ['quick-wins'], queryFn: () => get<QuickWinsResponse>('/tasks/quick-wins') });
  const calendars = useQuery({ queryKey: ['calendars'], queryFn: () => get<Calendar[]>('/calendar/calendars') });

  const detail = useQuery({
    queryKey: ['task', selectedId],
    queryFn: () => get<Task>(`/tasks/${selectedId}`),
    enabled: !!selectedId,
  });
  const startAssist = useQuery({
    queryKey: ['start-assist', selectedId],
    queryFn: () => get<StartAssist>(`/tasks/${selectedId}/start-assist`),
    enabled: !!selectedId && detail.data?.status !== 'IN_PROGRESS' && detail.data?.status !== 'COMPLETED',
  });
  const continueAssist = useQuery({
    queryKey: ['continue-assist', selectedId],
    queryFn: () => get<ContinueAssist>(`/tasks/${selectedId}/continue-assist`),
    enabled: !!selectedId && detail.data?.status === 'IN_PROGRESS',
  });

  useEffect(() => {
    if (detail.data) setEdit(toEdit(detail.data));
  }, [detail.data?.id, detail.data?.updated_at]);

  useEffect(() => {
    const taskId = searchParams.get('task');
    if (taskId) setSelectedId(taskId);
    if (searchParams.get('new') === '1') setCreateOpen(true);
  }, [searchParams]);

  const openTask = (id: string) => {
    setSelectedId(id);
    setSearchParams((current) => {
      const next = new URLSearchParams(current);
      next.set('task', id);
      next.delete('new');
      return next;
    });
  };

  const closeTask = () => {
    setSelectedId(null);
    setProposal(null);
    setScheduleOpen(false);
    setSearchParams((current) => {
      const next = new URLSearchParams(current);
      next.delete('task');
      return next;
    });
  };

  const invalidate = () => queryClient.invalidateQueries();

  const create = useMutation({
    mutationFn: (title: string) =>
      post<Task>('/tasks', {
        title,
        context: newTask.context || undefined,
        energy_level: newTask.energy_level || undefined,
        user_priority: newTask.user_priority || undefined,
        estimated_duration_minutes: newTask.estimated_duration_minutes
          ? Number(newTask.estimated_duration_minutes)
          : undefined,
      }),
    onSuccess: (task) => {
      void invalidate();
      setQuickTitle('');
      setCreateOpen(false);
      setNewTask({ title: '', context: '', energy_level: '', user_priority: '', estimated_duration_minutes: '' });
      notify('وظیفه ثبت شد؛ الان فقط یک قدم کوچک لازم است.', 'success', {
        label: 'باز کردن',
        onClick: () => openTask(task.id),
      });
    },
    onError: (error) => notify(errorMessage(error), 'error'),
  });

  const complete = useMutation({
    mutationFn: (id: string) => post<Task>(`/tasks/${id}/complete`, {}),
    onSuccess: () => {
      void invalidate();
      notify('عالی! تسک تکمیل شد.', 'success');
    },
    onError: (error) => notify(errorMessage(error), 'error'),
  });

  const start = useMutation({
    mutationFn: (id: string) => post<Task>(`/tasks/${id}/start`, {}),
    onSuccess: () => {
      void invalidate();
      notify('شروع کردی — همین کافی است.', 'success');
    },
    onError: (error) => notify(errorMessage(error), 'error'),
  });

  const update = useMutation({
    mutationFn: (body: Record<string, unknown>) => patch<Task>(`/tasks/${selectedId}`, body),
    onSuccess: () => {
      void invalidate();
      notify('ذخیره شد.', 'success');
    },
    onError: (error) => notify(errorMessage(error), 'error'),
  });

  const remove = useMutation({
    mutationFn: (id: string) => del(`/tasks/${id}`),
    onSuccess: () => {
      void invalidate();
      closeTask();
      notify('وظیفه حذف شد.', 'info');
    },
    onError: (error) => notify(errorMessage(error), 'error'),
  });

  const addStep = useMutation({
    mutationFn: (title: string) => post(`/tasks/${selectedId}/progress-steps`, { title }),
    onSuccess: () => {
      setStepTitle('');
      void invalidate();
    },
    onError: (error) => notify(errorMessage(error), 'error'),
  });

  const toggleStep = useMutation({
    mutationFn: ({ stepId, done }: { stepId: string; done: boolean }) =>
      patch(`/tasks/${selectedId}/progress-steps/${stepId}`, { is_completed: done }),
    onSuccess: () => void invalidate(),
    onError: (error) => notify(errorMessage(error), 'error'),
  });

  const propose = useMutation({
    mutationFn: () => post<BreakdownProposal>(`/tasks/${selectedId}/breakdown`, { mode: 'ai_suggested' }),
    onSuccess: (result) => setProposal(result),
    onError: (error) => notify(errorMessage(error), 'error'),
  });

  const acceptBreakdown = useMutation({
    mutationFn: () =>
      post<BreakdownResult>(`/tasks/${selectedId}/breakdown`, {
        mode: 'manual',
        subtasks: (proposal?.proposed_subtasks ?? []).map((item) => ({
          title: item.title,
          estimated_duration_minutes: item.estimated_duration_minutes,
        })),
      }),
    onSuccess: () => {
      setProposal(null);
      void invalidate();
      notify('زیروظیفه‌ها ساخته شدند.', 'success');
    },
    onError: (error) => notify(errorMessage(error), 'error'),
  });

  const schedule = useMutation({
    mutationFn: () =>
      post<{ task: Task; calendar_entry?: CalendarEntry }>(`/tasks/${selectedId}/schedule`, {
        calendar_id: scheduleForm.calendar_id,
        start_at: new Date(scheduleForm.start_at).toISOString(),
        end_at: new Date(scheduleForm.end_at).toISOString(),
      }),
    onSuccess: () => {
      setScheduleOpen(false);
      void invalidate();
      notify('در تقویم زمان‌بندی شد.', 'success');
    },
    onError: (error) => notify(errorMessage(error), 'error'),
  });

  const openSchedule = () => {
    const start = new Date();
    start.setMinutes(0, 0, 0);
    start.setHours(start.getHours() + 1);
    setScheduleForm({
      calendar_id: calendars.data?.[0]?.id ?? '',
      start_at: toLocalInput(start),
      end_at: toLocalInput(new Date(start.getTime() + 30 * 60 * 1000)),
    });
    setScheduleOpen(true);
  };

  const list = tasks.data ?? [];
  const task = detail.data;
  const progress = task && task.total_steps > 0 ? Math.round((task.completed_steps / task.total_steps) * 100) : 0;

  const contextOptions = useMemo(() => {
    const values = new Set<string>();
    for (const item of list) if (item.context) values.add(item.context);
    return Array.from(values);
  }, [list]);

  return (
    <div>
      <PageHeader
        title="وظایف"
        subtitle="تو فقط ثبت می‌کنی؛ سیستم به اقدام تبدیلش می‌کند"
        actions={
          <button className="btn-primary" onClick={() => setCreateOpen(true)} type="button">
            <Plus size={16} /> وظیفه
          </button>
        }
      />

      <div className="card mb-4 flex flex-wrap items-center gap-2 p-3">
        <input
          className="input min-w-[220px] flex-1"
          placeholder="یک وظیفه بنویس و Enter بزن…"
          value={quickTitle}
          onChange={(event) => setQuickTitle(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && quickTitle.trim()) create.mutate(quickTitle.trim());
          }}
          aria-label="افزودن سریع وظیفه"
        />
        <button
          className="btn-primary"
          onClick={() => quickTitle.trim() && create.mutate(quickTitle.trim())}
          disabled={!quickTitle.trim() || create.isPending}
          type="button"
        >
          <Plus size={16} /> افزودن
        </button>
      </div>

      <div className="mb-4 flex flex-wrap gap-2">
        <select className="input max-w-[180px]" value={status} onChange={(event) => setStatus(event.target.value)} aria-label="فیلتر وضعیت">
          <option value="">همه وضعیت‌ها</option>
          {STATUS_OPTIONS.map((value) => (
            <option key={value} value={value}>
              {STATUS_LABELS[value]}
            </option>
          ))}
        </select>
        <input
          className="input max-w-[180px]"
          list="task-contexts"
          placeholder="زمینه (مثلاً @home)"
          value={context}
          onChange={(event) => setContext(event.target.value)}
          aria-label="فیلتر زمینه"
        />
        <datalist id="task-contexts">
          {contextOptions.map((value) => (
            <option key={value} value={value} />
          ))}
        </datalist>
        <select className="input max-w-[180px]" value={energy} onChange={(event) => setEnergy(event.target.value)} aria-label="فیلتر انرژی">
          <option value="">همه انرژی‌ها</option>
          <option value="LOW">انرژی کم</option>
          <option value="MEDIUM">انرژی متوسط</option>
          <option value="HIGH">انرژی زیاد</option>
        </select>
        {(status || context || energy) && (
          <button
            className="btn-ghost text-xs"
            onClick={() => {
              setStatus('');
              setContext('');
              setEnergy('');
            }}
            type="button"
          >
            پاک کردن فیلترها
          </button>
        )}
      </div>

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_320px]">
        <section>
          {tasks.isLoading ? (
            <LoadingBlock />
          ) : tasks.isError ? (
            <ErrorState message={errorMessage(tasks.error)} onRetry={() => void tasks.refetch()} />
          ) : list.length ? (
            <ul className="space-y-2">
              {list.map((item) => (
                <li key={item.id} className="card flex items-center gap-3 p-3">
                  <button
                    className={clsx('rounded-full p-1', item.status === 'COMPLETED' ? 'text-emerald-500' : 'text-ink-300 hover:text-emerald-600')}
                    onClick={() => complete.mutate(item.id)}
                    aria-label={`تکمیل ${item.title}`}
                    type="button"
                  >
                    <CheckCircle2 size={20} />
                  </button>
                  <button className="min-w-0 flex-1 text-right" onClick={() => openTask(item.id)} type="button">
                    <p className={clsx('truncate text-sm', item.status === 'COMPLETED' ? 'text-ink-400 line-through' : 'font-medium')}>
                      {item.title}
                    </p>
                    <p className="mt-0.5 flex flex-wrap items-center gap-2 text-[11px] text-ink-400">
                      <span>{STATUS_LABELS[item.status]}</span>
                      {item.context && <span>· {item.context}</span>}
                      <span>· {relativeDay(item.due_date)}</span>
                      {item.estimated_duration_minutes ? <span>· {minutesLabel(item.estimated_duration_minutes)}</span> : null}
                    </p>
                  </button>
                  {item.energy_level && <Badge tone="violet">{ENERGY_LABELS[item.energy_level]}</Badge>}
                  {item.user_priority && (
                    <Badge tone={item.user_priority === 'HIGH' ? 'red' : item.user_priority === 'LOW' ? 'ink' : 'amber'}>
                      {PRIORITY_LABELS[item.user_priority]}
                    </Badge>
                  )}
                  {item.labels?.slice(0, 2).map((label) => (
                    <Badge key={label.id} tone="brand">
                      {label.name}
                    </Badge>
                  ))}
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState
              title="همه کارها انجام شده! عالی!"
              hint="یا هنوز وظیفه‌ای ثبت نکرده‌ای. با Ctrl+K شروع کن."
              action={
                <button className="btn-soft mt-2" onClick={() => setCreateOpen(true)} type="button">
                  <Plus size={15} /> وظیفه جدید
                </button>
              }
            />
          )}
        </section>

        <aside className="space-y-4">
          <section className="card p-4">
            <div className="mb-2 flex items-center gap-2">
              <Sparkles size={16} className="text-primary-600" />
              <h2 className="section-title">اقدام‌های بعدی</h2>
            </div>
            {nextActions.isLoading ? (
              <LoadingBlock label="در حال انتخاب…" />
            ) : nextActions.isError ? (
              <ErrorState message={errorMessage(nextActions.error)} onRetry={() => void nextActions.refetch()} />
            ) : (nextActions.data?.next_actions ?? []).length ? (
              <ul className="space-y-1.5">
                {nextActions.data?.next_actions.map((action) => (
                  <li key={action.id}>
                    <button
                      className="w-full rounded-lg bg-ink-50 px-2 py-1.5 text-right text-xs hover:bg-ink-100"
                      onClick={() => openTask(action.id)}
                      type="button"
                    >
                      <span className="block truncate font-medium text-ink-700">{action.title}</span>
                      <span className="text-[10px] text-ink-400">
                        {action.energy_level ? ENERGY_LABELS[action.energy_level] : 'هر زمان'}
                        {action.estimated_duration_minutes ? ` · ${minutesLabel(action.estimated_duration_minutes)}` : ''}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-xs text-ink-400">اقدام بعدی‌ای نیست.</p>
            )}
          </section>

          <section className="card p-4">
            <div className="mb-2 flex items-center gap-2">
              <Zap size={16} className="text-amber-500" />
              <h2 className="section-title">کارهای سریع</h2>
              <Badge tone="amber">{quickWins.data?.count ?? 0}</Badge>
            </div>
            {(quickWins.data?.quick_wins ?? []).length ? (
              <ul className="space-y-1.5">
                {quickWins.data?.quick_wins.slice(0, 5).map((item) => (
                  <li key={item.id} className="flex items-center gap-2 rounded-lg bg-ink-50 px-2 py-1.5">
                    <input
                      type="checkbox"
                      className="h-4 w-4 accent-primary-500"
                      onChange={() => complete.mutate(item.id)}
                      aria-label={`تکمیل ${item.title}`}
                    />
                    <button className="min-w-0 flex-1 truncate text-right text-xs" onClick={() => openTask(item.id)} type="button">
                      {item.title}
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-xs text-ink-400">کار زیر ۲ دقیقه‌ای نیست.</p>
            )}
          </section>
        </aside>
      </div>

      <Modal
        open={createOpen}
        onClose={() => {
          setCreateOpen(false);
          setSearchParams((current) => {
            const next = new URLSearchParams(current);
            next.delete('new');
            return next;
          });
        }}
        title="وظیفه جدید"
        footer={
          <>
            <button className="btn-ghost" onClick={() => setCreateOpen(false)} type="button">
              انصراف
            </button>
            <button
              className="btn-primary"
              onClick={() => newTask.title.trim() && create.mutate(newTask.title.trim())}
              disabled={!newTask.title.trim() || create.isPending}
              type="button"
            >
              ثبت
            </button>
          </>
        }
      >
        <div className="space-y-3">
          <Field label="عنوان (تنها فیلد لازم)">
            <input
              className="input"
              data-autofocus
              value={newTask.title}
              onChange={(event) => setNewTask({ ...newTask, title: event.target.value })}
            />
          </Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="مدت تخمینی (دقیقه)">
              <input
                type="number"
                min={1}
                className="input"
                value={newTask.estimated_duration_minutes}
                onChange={(event) => setNewTask({ ...newTask, estimated_duration_minutes: event.target.value })}
              />
            </Field>
            <Field label="اولویت">
              <select
                className="input"
                value={newTask.user_priority}
                onChange={(event) => setNewTask({ ...newTask, user_priority: event.target.value })}
              >
                <option value="">—</option>
                <option value="HIGH">زیاد</option>
                <option value="MEDIUM">متوسط</option>
                <option value="LOW">کم</option>
              </select>
            </Field>
            <Field label="انرژی">
              <select
                className="input"
                value={newTask.energy_level}
                onChange={(event) => setNewTask({ ...newTask, energy_level: event.target.value })}
              >
                <option value="">—</option>
                <option value="LOW">کم</option>
                <option value="MEDIUM">متوسط</option>
                <option value="HIGH">زیاد</option>
              </select>
            </Field>
            <Field label="زمینه">
              <input
                className="input"
                placeholder="@home"
                value={newTask.context}
                onChange={(event) => setNewTask({ ...newTask, context: event.target.value })}
              />
            </Field>
          </div>
        </div>
      </Modal>

      <Drawer open={!!selectedId} onClose={closeTask} title={task?.title ?? 'وظیفه'}>
        {detail.isLoading ? (
          <LoadingBlock />
        ) : detail.isError ? (
          <ErrorState message={errorMessage(detail.error)} onRetry={() => void detail.refetch()} />
        ) : task ? (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone="brand">{STATUS_LABELS[task.status]}</Badge>
              {task.user_priority && <Badge tone="amber">{PRIORITY_LABELS[task.user_priority]}</Badge>}
              {task.energy_level && <Badge tone="violet">{ENERGY_LABELS[task.energy_level]}</Badge>}
              {task.context && <Badge tone="ink">{task.context}</Badge>}
              <Badge tone="ink">{minutesLabel(task.estimated_duration_minutes)}</Badge>
              {task.actual_duration_minutes ? <Badge tone="green">واقعی: {minutesLabel(task.actual_duration_minutes)}</Badge> : null}
            </div>

            {task.total_steps > 0 && (
              <div>
                <div className="mb-1 flex justify-between text-[11px] text-ink-500">
                  <span>پیشرفت</span>
                  <span>{progress}%</span>
                </div>
                <div className="h-2 overflow-hidden rounded-full bg-ink-100">
                  <div className="h-full rounded-full bg-primary-500 transition-all" style={{ width: `${progress}%` }} />
                </div>
              </div>
            )}

            {task.status !== 'COMPLETED' && (
              <div className="flex flex-wrap gap-2">
                <button className="btn-soft" onClick={() => start.mutate(task.id)} disabled={start.isPending} type="button">
                  <Play size={15} /> شروع
                </button>
                <button className="btn-primary" onClick={() => complete.mutate(task.id)} type="button">
                  <CheckCircle2 size={15} /> انجام شد
                </button>
                {task.status !== 'READY' && (
                  <button className="btn-ghost" onClick={() => update.mutate({ status: 'READY' })} type="button">
                    آماده کن
                  </button>
                )}
                <button className="btn-ghost" onClick={openSchedule} type="button">
                  <Clock size={15} /> زمان‌بندی
                </button>
              </div>
            )}

            {(startAssist.data || continueAssist.data) && (
              <div className="rounded-xl bg-primary-50 p-3 text-xs leading-6 text-primary-900">
                {startAssist.data && (
                  <>
                    <p className="font-medium">شروع آسان:</p>
                    <p>{startAssist.data.first_step}</p>
                    <p className="text-primary-700">
                      {startAssist.data.smaller_version} · {minutesLabel(startAssist.data.estimated_first_step_minutes)}
                    </p>
                  </>
                )}
                {continueAssist.data && (
                  <>
                    <p className="font-medium">کجا بودی؟</p>
                    <p>آخرین گام: {continueAssist.data.last_completed_step ?? '—'}</p>
                    <p>گام بعدی: {continueAssist.data.next_step}</p>
                    <p className="text-primary-700">حدود {minutesLabel(continueAssist.data.estimated_remaining_minutes)} باقی مانده</p>
                  </>
                )}
              </div>
            )}

            {scheduleOpen && (
              <section className="rounded-xl border border-primary-100 bg-primary-50/50 p-3">
                <h3 className="mb-2 text-xs font-semibold text-primary-800">زمان‌بندی در تقویم</h3>
                <div className="space-y-2">
                  <Field label="تقویم">
                    <select
                      className="input"
                      value={scheduleForm.calendar_id}
                      onChange={(event) => setScheduleForm({ ...scheduleForm, calendar_id: event.target.value })}
                    >
                      {(calendars.data ?? []).map((calendar) => (
                        <option key={calendar.id} value={calendar.id}>
                          {calendar.name}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <div className="grid grid-cols-2 gap-2">
                    <Field label="شروع">
                      <input
                        type="datetime-local"
                        className="input"
                        value={scheduleForm.start_at}
                        onChange={(event) => setScheduleForm({ ...scheduleForm, start_at: event.target.value })}
                      />
                    </Field>
                    <Field label="پایان">
                      <input
                        type="datetime-local"
                        className="input"
                        value={scheduleForm.end_at}
                        onChange={(event) => setScheduleForm({ ...scheduleForm, end_at: event.target.value })}
                      />
                    </Field>
                  </div>
                  <div className="flex gap-2">
                    <button
                      className="btn-primary px-3 py-1.5 text-xs"
                      onClick={() => schedule.mutate()}
                      disabled={!scheduleForm.calendar_id || schedule.isPending}
                      type="button"
                    >
                      ثبت در تقویم
                    </button>
                    <button className="btn-ghost px-3 py-1.5 text-xs" onClick={() => setScheduleOpen(false)} type="button">
                      انصراف
                    </button>
                  </div>
                </div>
              </section>
            )}

            <section>
              <h3 className="mb-2 flex items-center gap-1 text-xs font-semibold text-ink-600">
                <ListChecks size={14} /> گام‌های پیشرفت
              </h3>
              {(task.progress_steps ?? []).length ? (
                <ul className="space-y-1">
                  {task.progress_steps.map((step) => (
                    <li key={step.id} className="flex items-center gap-2 text-sm">
                      <input
                        type="checkbox"
                        className="h-4 w-4 accent-primary-500"
                        checked={step.is_completed}
                        onChange={(event) => toggleStep.mutate({ stepId: step.id, done: event.target.checked })}
                      />
                      <span className={step.is_completed ? 'text-ink-400 line-through' : ''}>{step.title}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-xs text-ink-400">هنوز گامی ندارد. یک قدم کوچک اضافه کن.</p>
              )}
              <div className="mt-2 flex gap-2">
                <input
                  className="input"
                  placeholder="گام جدید…"
                  value={stepTitle}
                  onChange={(event) => setStepTitle(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' && stepTitle.trim()) addStep.mutate(stepTitle.trim());
                  }}
                />
                <button className="btn-soft" disabled={!stepTitle.trim()} onClick={() => addStep.mutate(stepTitle.trim())} type="button">
                  افزودن
                </button>
              </div>
            </section>

            <section>
              <h3 className="mb-2 text-xs font-semibold text-ink-600">زیروظیفه‌ها</h3>
              {(task.subtasks ?? []).length ? (
                <ul className="space-y-1 text-sm">
                  {task.subtasks.map((subtask) => (
                    <li key={subtask.id} className="flex items-center justify-between rounded-lg bg-ink-50 px-2 py-1.5">
                      <span className="truncate">{subtask.title}</span>
                      <span className="text-[11px] text-ink-400">{minutesLabel(subtask.estimated_duration_minutes)}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-xs text-ink-400">هنوز زیروظیفه‌ای ندارد.</p>
              )}
              <button className="btn-soft mt-2" onClick={() => propose.mutate()} disabled={propose.isPending} type="button">
                <Wand2 size={15} /> پیشنهاد شکستن
              </button>
              {proposal && (
                <div className="mt-2 rounded-xl border border-primary-100 bg-primary-50 p-3">
                  <p className="mb-2 flex items-center gap-1 text-xs font-medium text-primary-800">
                    <Sparkles size={14} /> پیشنهاد — قبل از ایجاد تأیید کن
                  </p>
                  <ul className="space-y-1 text-xs">
                    {proposal.proposed_subtasks.map((item, index) => (
                      <li key={`${item.title}-${index}`} className="flex justify-between gap-2">
                        <span>{item.title}</span>
                        <span className="shrink-0 text-ink-500">{minutesLabel(item.estimated_duration_minutes)}</span>
                      </li>
                    ))}
                  </ul>
                  <div className="mt-2 flex gap-2">
                    <button className="btn-primary px-3 py-1.5 text-xs" onClick={() => acceptBreakdown.mutate()} disabled={acceptBreakdown.isPending} type="button">
                      ایجاد زیروظیفه‌ها
                    </button>
                    <button className="btn-ghost px-3 py-1.5 text-xs" onClick={() => setProposal(null)} type="button">
                      رد
                    </button>
                  </div>
                </div>
              )}
            </section>

            <section className="border-t border-ink-100 pt-3">
              <h3 className="mb-2 text-xs font-semibold text-ink-600">ویرایش</h3>
              {edit && (
                <div className="space-y-2">
                  <Field label="عنوان">
                    <input className="input" value={edit.title} onChange={(event) => setEdit({ ...edit, title: event.target.value })} />
                  </Field>
                  <Field label="توضیح">
                    <textarea
                      className="input min-h-[70px]"
                      value={edit.description}
                      onChange={(event) => setEdit({ ...edit, description: event.target.value })}
                    />
                  </Field>
                  <div className="grid grid-cols-2 gap-2">
                    <Field label="اولویت">
                      <select
                        className="input"
                        value={edit.user_priority}
                        onChange={(event) => setEdit({ ...edit, user_priority: event.target.value as PriorityLevel | '' })}
                      >
                        <option value="">—</option>
                        <option value="HIGH">زیاد</option>
                        <option value="MEDIUM">متوسط</option>
                        <option value="LOW">کم</option>
                      </select>
                    </Field>
                    <Field label="انرژی">
                      <select
                        className="input"
                        value={edit.energy_level}
                        onChange={(event) => setEdit({ ...edit, energy_level: event.target.value as EnergyLevel | '' })}
                      >
                        <option value="">—</option>
                        <option value="LOW">کم</option>
                        <option value="MEDIUM">متوسط</option>
                        <option value="HIGH">زیاد</option>
                      </select>
                    </Field>
                    <Field label="مدت (دقیقه)">
                      <input
                        type="number"
                        min={1}
                        className="input"
                        value={edit.estimated_duration_minutes}
                        onChange={(event) => setEdit({ ...edit, estimated_duration_minutes: event.target.value })}
                      />
                    </Field>
                    <Field label="زمینه">
                      <input className="input" value={edit.context} onChange={(event) => setEdit({ ...edit, context: event.target.value })} />
                    </Field>
                  </div>
                  <Field label="موعد">
                    <input
                      type="datetime-local"
                      className="input"
                      value={edit.due_date}
                      onChange={(event) => setEdit({ ...edit, due_date: event.target.value })}
                    />
                  </Field>
                  <div className="flex justify-between gap-2 pt-1">
                    <button
                      className="btn-danger px-3 py-1.5 text-xs"
                      onClick={() => {
                        if (window.confirm('این وظیفه حذف شود؟')) remove.mutate(task.id);
                      }}
                      type="button"
                    >
                      <Trash2 size={14} /> حذف
                    </button>
                    <button
                      className="btn-primary px-3 py-1.5 text-xs"
                      onClick={() =>
                        update.mutate({
                          title: edit.title,
                          description: edit.description || undefined,
                          user_priority: edit.user_priority || undefined,
                          energy_level: edit.energy_level || undefined,
                          context: edit.context || undefined,
                          estimated_duration_minutes: edit.estimated_duration_minutes
                            ? Number(edit.estimated_duration_minutes)
                            : undefined,
                          due_date: edit.due_date ? new Date(edit.due_date).toISOString() : undefined,
                        })
                      }
                      disabled={update.isPending}
                      type="button"
                    >
                      ذخیره تغییرات
                    </button>
                  </div>
                </div>
              )}
            </section>

            {num(task.execution_readiness) !== null && (
              <p className="text-[11px] text-ink-400">
                آمادگی اجرا: {Math.round((num(task.execution_readiness) ?? 0) * 100)}%
              </p>
            )}
          </div>
        ) : null}
      </Drawer>
    </div>
  );
}
