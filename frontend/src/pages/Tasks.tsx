import { useEffect, useMemo, useState } from 'react';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import BlockLabelFields from '../components/BlockLabelFields';
import { RelationsPanel } from '../components/RelationsPanel';
import { DailyReviewPanel } from '../components/review/DailyReviewPanel';
import WeeklySummaryCard from '../components/review/WeeklySummaryCard';
import {
  CalendarCheck,
  Check,
  CheckCircle2,
  CheckSquare,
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
import { edgeTint, labelColor, solid } from '../lib/color';
import { del, errorMessage, get, getPage, patch, post, qs } from '../lib/api';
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
  STATUS_KEYS,
  energyLabel,
  minutesLabel,
  num,
  priorityLabel,
  relativeDay,
  statusLabel,
  toLocalInput,
} from '../lib/format';
import type {
  BreakdownProposal,
  KnowledgeBreakdown,
  BreakdownResult,
  Calendar,
  CalendarEntry,
  AssistAction,
  ContinueAssist,
  EnergyLevel,
  NextActionsResponse,
  PriorityLevel,
  QuickWinsResponse,
  StartAssist,
  Task,
  TaskStatus,
} from '../lib/types';

const STATUS_OPTIONS: TaskStatus[] = STATUS_KEYS;
// Bulk status cannot schedule: a SCHEDULED task owns a calendar block and a time
// window, which is a per-task operation (POST /tasks/:id/schedule).
const BULK_STATUS_OPTIONS: TaskStatus[] = STATUS_KEYS.filter((value) => value !== 'SCHEDULED');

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
  const { t, i18n } = useTranslation();
  const queryClient = useQueryClient();
  const { notify } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();
  const [status, setStatus] = useState('');
  const [context, setContext] = useState('');
  const [energy, setEnergy] = useState('');
  const [quickTitle, setQuickTitle] = useState('');
  // A ticked selection: the list is the only place where acting on many rows at
  // once makes sense, so the checkbox lives on the row and the bar appears above.
  const [selected, setSelected] = useState<Set<string>>(new Set());
  // Selection is a mode, not a permanent checkbox column: a toggle turns the list
  // into a picker, where a click anywhere on a row selects it and the row's own
  // controls stop responding until the mode ends.
  const [selecting, setSelecting] = useState(false);
  const [bulkStatus, setBulkStatus] = useState<TaskStatus | ''>('');
  const [createOpen, setCreateOpen] = useState(searchParams.get('new') === '1');
  // The end-of-day review is a panel of this page now, opened on demand: the
  // list is the daily surface, the review is the closing ritual.
  const [reviewOpen, setReviewOpen] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(searchParams.get('task'));
  const [edit, setEdit] = useState<TaskEdit | null>(null);
  const [stepTitle, setStepTitle] = useState('');
  const [proposal, setProposal] = useState<BreakdownProposal | null>(null);
  // A task is scheduled one of two ways: a due date, or a block with a start and
  // an end. One control switches between them; the server keeps the two apart.
  const [scheduleMode, setScheduleMode] = useState<'due' | 'window'>('due');
  const [dismissedAssistFor, setDismissedAssistFor] = useState<string | null>(null);
  const [scheduleForm, setScheduleForm] = useState({ calendar_id: '', start_at: '', end_at: '' });
  const [newTask, setNewTask] = useState({
    title: '',
    context: '',
    energy_level: '',
    user_priority: '',
    estimated_duration_minutes: '',
  });
  const [newBlockLabels, setNewBlockLabels] = useState<{ labelIds: string[]; blockId: string | null }>({ labelIds: [], blockId: null });
  const [editBlockLabels, setEditBlockLabels] = useState<{ labelIds: string[]; blockId: string | null }>({ labelIds: [], blockId: null });

  // Keyset-paginated (#123 P2): the list used to stop at 100 rows with no way
  // to reach the rest. Pages are flattened in the same order the API returned.
  const tasks = useInfiniteQuery({
    queryKey: ['tasks', status, context, energy],
    queryFn: ({ pageParam }) =>
      getPage<Task>(`/tasks${qs({ status, context, energy_level: energy, limit: 100, cursor: pageParam })}`),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => (last.has_more ? last.cursor : null),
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
  const ASSIST_INELIGIBLE = ['IN_PROGRESS', 'COMPLETED', 'BLOCKED', 'CANCELED', 'ARCHIVED'];
  const startAssist = useQuery({
    queryKey: ['start-assist', selectedId],
    queryFn: () => get<StartAssist>(`/tasks/${selectedId}/start-assist`),
    // A task that is BLOCKED, CANCELED or ARCHIVED cannot be started (the API
    // answers 400), so the card must not offer the action. Waiting for the
    // detail also stops the query from firing before the status is known.
    enabled: !!selectedId && !!detail.data && !ASSIST_INELIGIBLE.includes(detail.data.status),
  });
  const continueAssist = useQuery({
    queryKey: ['continue-assist', selectedId],
    queryFn: () => get<ContinueAssist>(`/tasks/${selectedId}/continue-assist`),
    enabled: !!selectedId && detail.data?.status === 'IN_PROGRESS',
  });

  const executionEvents = useQuery({
    queryKey: ['task-execution-events', selectedId],
    queryFn: () => get<{ events: Array<{ kind: string }> }>(`/tasks/${selectedId}/execution-events`),
    enabled: !!selectedId && detail.data?.status === 'IN_PROGRESS',
  });

  // The block behind the "start and end" mode: its times seed the form so a
  // re-schedule shows what is actually booked.
  const linkedEntry = useQuery({
    queryKey: ['calendar-entry', detail.data?.scheduled_slot_id],
    queryFn: () => get<CalendarEntry>(`/calendar/entries/${detail.data!.scheduled_slot_id}`),
    enabled: !!detail.data?.scheduled_slot_id,
    retry: false,
  });

  useEffect(() => {
    if (!detail.data) return;
    setEdit(toEdit(detail.data));
    setScheduleMode(detail.data.scheduled_slot_id ? 'window' : 'due');
  }, [detail.data?.id, detail.data?.updated_at]);

  useEffect(() => {
    const entry = linkedEntry.data;
    if (!entry) return;
    setScheduleForm({
      calendar_id: entry.calendar_id,
      start_at: toLocalInput(new Date(entry.start_at)),
      end_at: toLocalInput(new Date(entry.end_at)),
    });
  }, [linkedEntry.data?.id, linkedEntry.data?.start_at, linkedEntry.data?.end_at]);

  useEffect(() => {
    const taskId = searchParams.get('task');
    if (taskId) setSelectedId(taskId);
    if (searchParams.get('new') === '1') setCreateOpen(true);
  }, [searchParams]);

  const openTask = (id: string) => {
    setDismissedAssistFor(null);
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
        label_ids: newBlockLabels.labelIds.length ? newBlockLabels.labelIds : undefined,
        block_id: newBlockLabels.blockId,
      }),
    onSuccess: (task) => {
      void invalidate();
      setQuickTitle('');
      setCreateOpen(false);
      setNewTask({ title: '', context: '', energy_level: '', user_priority: '', estimated_duration_minutes: '' });
      setNewBlockLabels({ labelIds: [], blockId: null });
      notify(t('tasks.createdToast'), 'success', {
        label: t('tasks.openAction'),
        onClick: () => openTask(task.id),
      });
    },
    onError: (error) => notify(errorMessage(error), 'error'),
  });

  const complete = useMutation({
    mutationFn: (id: string) => post<Task>(`/tasks/${id}/complete`, {}),
    onSuccess: () => {
      void invalidate();
      notify(t('tasks.completedToast'), 'success');
    },
    onError: (error) => notify(errorMessage(error), 'error'),
  });

  const start = useMutation({
    mutationFn: (id: string) => post<Task>(`/tasks/${id}/start`, {}),
    onSuccess: () => {
      void invalidate();
      notify(t('tasks.startedToast'), 'success');
    },
    onError: (error) => notify(errorMessage(error), 'error'),
  });

  const startFromAssist = useMutation({
    mutationFn: ({ taskId, action }: { taskId: string; action: AssistAction }) =>
      post<{ task: Task; started_step_id: string | null }>(`/tasks/${taskId}/assist/start`,
        action.kind === 'progress_step'
          ? { progress_step_id: action.progress_step_id }
          : { confirm_micro_start: true }),
    onSuccess: () => {
      void invalidate();
      notify(t('tasks.startedToast'), 'success');
    },
    onError: (error) => notify(errorMessage(error), 'error'),
  });

  // Pausing is an execution event, not a task-status change: the task remains
  // IN_PROGRESS so Continue Assist can resume the same attempt later.
  const pause = useMutation({
    mutationFn: (id: string) => post(`/tasks/${id}/execution-events`, { kind: 'PAUSED' }),
    onSuccess: () => {
      void invalidate();
      notify(t('tasks.pausedToast'), 'info');
    },
    onError: (error) => notify(errorMessage(error), 'error'),
  });

  const update = useMutation({
    mutationFn: (body: Record<string, unknown>) => patch<Task>(`/tasks/${selectedId}`, body),
    onSuccess: () => {
      void invalidate();
      notify(t('tasks.savedToast'), 'success');
    },
    onError: (error) => notify(errorMessage(error), 'error'),
  });

  const remove = useMutation({
    mutationFn: (id: string) => del(`/tasks/${id}`),
    onSuccess: () => {
      void invalidate();
      closeTask();
      notify(t('tasks.deletedToast'), 'info');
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

  /**
   * KAP-7 — the model's breakdown, grounded in the knowledge base. It fills the same
   * `proposal` the rule-based button fills, so confirming still goes through the one
   * manual write path. When no provider answers, the rule-based proposal is offered
   * instead of an empty panel.
   */
  const proposeWithKnowledge = useMutation({
    mutationFn: () => post<KnowledgeBreakdown>(`/agent/breakdown`, { task_id: selectedId, locale: i18n.language === 'en' ? 'en' : 'fa' }),
    onSuccess: (result) => {
      if (result.steps && result.steps.length >= 2) {
        setProposal({
          mode: 'ai_suggested',
          requires_confirmation: true,
          proposed_subtasks: result.steps.map((title) => ({ title, estimated_duration_minutes: null })),
        });
        return;
      }
      notify(t('tasks.breakdownFallback'), 'info');
      propose.mutate();
    },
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
      notify(t('tasks.subtasksCreatedToast'), 'success');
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
      void invalidate();
      notify(t('tasks.scheduledToast'), 'success');
    },
    onError: (error) => notify(errorMessage(error), 'error'),
  });

  const unschedule = useMutation({
    mutationFn: () => del<Task>(`/tasks/${selectedId}/schedule`),
    onSuccess: () => {
      void invalidate();
      notify(t('tasks.unscheduledToast'), 'success');
    },
    onError: (error) => notify(errorMessage(error), 'error'),
  });

  /** Seed the start/end form for a task that has no block yet. */
  const openSchedule = () => {
    setScheduleMode('window');
    if (scheduleForm.calendar_id && scheduleForm.start_at) return;
    const start = new Date();
    start.setMinutes(0, 0, 0);
    start.setHours(start.getHours() + 1);
    setScheduleForm({
      calendar_id: scheduleForm.calendar_id || calendars.data?.[0]?.id || '',
      start_at: toLocalInput(start),
      end_at: toLocalInput(
        new Date(start.getTime() + (detail.data?.estimated_duration_minutes ?? 30) * 60 * 1000),
      ),
    });
  };

  const bulk = useMutation({
    mutationFn: (payload: { action: 'delete' | 'status'; status?: string }) =>
      post<{ affected: number }>('/tasks/bulk', {
        action: payload.action,
        ids: [...selected],
        ...(payload.status ? { status: payload.status } : {}),
      }),
    onSuccess: (result, payload) => {
      void queryClient.invalidateQueries();
      setSelected(new Set());
      setSelecting(false);
      notify(
        payload.action === 'delete'
          ? t('tasks.bulkDeletedToast', { count: result.affected })
          : t('tasks.bulkStatusToast', { count: result.affected }),
        'success',
      );
    },
    onError: (error) => notify(errorMessage(error), 'error'),
  });

  const list = useMemo(() => tasks.data?.pages.flatMap((page) => page.data) ?? [], [tasks.data]);

  const toggle = (id: string) =>
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const allSelected = list.length > 0 && list.every((item) => selected.has(item.id));
  const selectAll = () => setSelected(new Set(list.map((item) => item.id)));

  // A selection must not survive a filter change or a refetch that dropped rows:
  // acting on an id that is no longer on screen would be acting on something the
  // user cannot see.
  useEffect(() => {
    setSelected((current) => {
      const visible = new Set(list.map((item) => item.id));
      const next = new Set([...current].filter((id) => visible.has(id)));
      return next.size === current.size ? current : next;
    });
  }, [list]);

  const task = detail.data;

  // Seed the label/block picker from the task being edited.
  useEffect(() => {
    if (!task) return;
    setEditBlockLabels({
      labelIds: (task.labels ?? []).map((label) => label.id),
      blockId: task.scheduled_slot_id ?? null,
    });
  }, [task?.id, task?.scheduled_slot_id]);

  const progress = task && task.total_steps > 0 ? Math.round((task.completed_steps / task.total_steps) * 100) : 0;

  const contextOptions = useMemo(() => {
    const values = new Set<string>();
    for (const item of list) if (item.context) values.add(item.context);
    return Array.from(values);
  }, [list]);

  return (
    <div>
      <PageHeader
        title={t('tasks.title')}
        subtitle={t('tasks.subtitle')}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <button
              className={clsx('btn-ghost', reviewOpen && 'bg-primary-50 text-primary-700')}
              onClick={() => setReviewOpen((current) => !current)}
              aria-expanded={reviewOpen}
              data-testid="review-toggle"
              type="button"
            >
              <CalendarCheck size={16} /> {t('tasks.openReview')}
            </button>
            <button className="btn-primary" onClick={() => setCreateOpen(true)} type="button">
              <Plus size={16} /> {t('tasks.newTask')}
            </button>
          </div>
        }
      />

      <div className="card mb-4 flex flex-wrap items-center gap-2 p-3">
        <input
          className="input min-w-[220px] flex-1"
          placeholder={t('tasks.quickPlaceholder')}
          value={quickTitle}
          onChange={(event) => setQuickTitle(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && quickTitle.trim()) create.mutate(quickTitle.trim());
          }}
          aria-label={t('tasks.quickAria')}
        />
        <button
          className="btn-primary"
          onClick={() => quickTitle.trim() && create.mutate(quickTitle.trim())}
          disabled={!quickTitle.trim() || create.isPending}
          type="button"
        >
          <Plus size={16} /> {t('tasks.add')}
        </button>
      </div>

      <div className="mb-4 flex flex-wrap gap-2">
        <select className="input max-w-[180px]" value={status} onChange={(event) => setStatus(event.target.value)} aria-label={t('tasks.filterStatus')}>
          <option value="">{t('tasks.allStatuses')}</option>
          {STATUS_OPTIONS.map((value) => (
            <option key={value} value={value}>
              {statusLabel(value)}
            </option>
          ))}
        </select>
        <input
          className="input max-w-[180px]"
          list="task-contexts"
          placeholder={t('tasks.contextPlaceholder')}
          value={context}
          onChange={(event) => setContext(event.target.value)}
          aria-label={t('tasks.filterContext')}
        />
        <datalist id="task-contexts">
          {contextOptions.map((value) => (
            <option key={value} value={value} />
          ))}
        </datalist>
        <select className="input max-w-[180px]" value={energy} onChange={(event) => setEnergy(event.target.value)} aria-label={t('tasks.filterEnergy')}>
          <option value="">{t('tasks.allEnergies')}</option>
          <option value="LOW">{t('tasks.lowEnergy')}</option>
          <option value="MEDIUM">{t('tasks.medEnergy')}</option>
          <option value="HIGH">{t('tasks.highEnergy')}</option>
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
            {t('tasks.clearFilters')}
          </button>
        )}
      </div>

      {reviewOpen && (
        <div className="mb-4 space-y-4">
          <WeeklySummaryCard />
          <DailyReviewPanel />
        </div>
      )}

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_320px]">
        {/* `min-w-0` on the grid children: a grid item defaults to min-width:auto,
            so a long task title (even with `truncate` inside) widened the column
            to 475px inside a 375px viewport and the page scrolled sideways. */}
        <section className="min-w-0">
          {tasks.isLoading ? (
            <LoadingBlock />
          ) : tasks.isError ? (
            <ErrorState message={errorMessage(tasks.error)} onRetry={() => void tasks.refetch()} />
          ) : list.length ? (
            <>
            {list.length > 0 && (
              <div className="mb-2 flex flex-wrap items-center gap-2 rounded-xl border border-ink-100 bg-ink-50/60 px-3 py-2">
                <button
                  type="button"
                  onClick={() => {
                    setSelecting((current) => !current);
                    setSelected(new Set());
                  }}
                  aria-pressed={selecting}
                  className={clsx(
                    'flex items-center gap-1.5 rounded-lg px-2 py-1 text-xs transition',
                    selecting
                      ? 'bg-primary-600 font-semibold text-white'
                      : 'text-ink-600 hover:bg-primary-50 hover:text-primary-700',
                  )}
                  data-testid="tasks-select-mode"
                >
                  <CheckSquare size={14} aria-hidden />
                  {selecting ? t('tasks.selectExit') : t('tasks.selectMode')}
                </button>

                {selecting && (
                  <div className="flex flex-wrap items-center gap-2" data-testid="tasks-bulk-bar">
                    <button
                      type="button"
                      className="btn-ghost px-2 py-1 text-xs"
                      onClick={() => (allSelected ? setSelected(new Set()) : selectAll())}
                      data-testid="tasks-select-all"
                    >
                      {allSelected ? t('tasks.clearSelection') : t('tasks.selectAll')}
                    </button>
                    <span className="text-xs font-medium text-ink-700">
                      {t('tasks.selectedCount', { count: selected.size })}
                    </span>
                    <select
                      className="input h-8 max-w-[150px] py-1 text-xs"
                      value={bulkStatus}
                      onChange={(event) => setBulkStatus(event.target.value as TaskStatus | '')}
                      aria-label={t('tasks.bulkStatus')}
                      data-testid="tasks-bulk-status"
                    >
                      <option value="">{t('tasks.bulkStatus')}</option>
                      {BULK_STATUS_OPTIONS.map((value) => (
                        <option key={value} value={value}>
                          {statusLabel(value)}
                        </option>
                      ))}
                    </select>
                    <button
                      className="btn-soft px-2 py-1 text-xs"
                      onClick={() => bulkStatus && bulk.mutate({ action: 'status', status: bulkStatus })}
                      disabled={!bulkStatus || bulk.isPending || !selected.size}
                      type="button"
                      data-testid="tasks-bulk-apply"
                    >
                      {t('tasks.bulkApply')}
                    </button>
                    <button
                      className="btn-danger px-2 py-1 text-xs"
                      onClick={() => {
                        if (window.confirm(t('tasks.bulkDeleteConfirm', { count: selected.size }))) {
                          bulk.mutate({ action: 'delete' });
                        }
                      }}
                      disabled={bulk.isPending || !selected.size}
                      type="button"
                      data-testid="tasks-bulk-delete"
                    >
                      <Trash2 size={14} /> {t('common.delete')}
                    </button>
                  </div>
                )}
              </div>
            )}
            <ul className="space-y-2">
              {list.map((item) => (
                <li
                  key={item.id}
                  className={clsx(
                    'card relative p-3 transition',
                    selecting && 'cursor-pointer hover:border-primary-300',
                    selected.has(item.id) && 'ring-1 ring-emerald-400',
                  )}
                  // The task's own label colour marks the row.
                  style={edgeTint(labelColor(item.labels))}
                  onClick={selecting ? () => toggle(item.id) : undefined}
                  aria-selected={selecting ? selected.has(item.id) : undefined}
                  data-testid={`task-row-${item.id}`}
                >
                  {/* In selection mode the row's own controls stop responding:
                      the click belongs to the selection, not to the task. */}
                  <div
                    className={clsx(
                      'flex items-start gap-2.5 transition',
                      selecting && 'pointer-events-none',
                      selecting && selected.has(item.id) && 'opacity-60 blur-[1.5px]',
                    )}
                  >
                    <button
                      className={clsx(
                        'shrink-0 rounded-full p-1',
                        item.status === 'COMPLETED' ? 'text-emerald-500' : 'text-ink-300 hover:text-emerald-600',
                      )}
                      onClick={() => complete.mutate(item.id)}
                      aria-label={t('tasks.completeAria', { title: item.title })}
                      type="button"
                    >
                      <CheckCircle2 size={20} />
                    </button>
                    <div className="min-w-0 flex-1">
                      <button className="block w-full min-w-0 text-end" onClick={() => openTask(item.id)} type="button">
                        <p
                          className={clsx(
                            'truncate text-sm',
                            item.status === 'COMPLETED' ? 'text-ink-400 line-through' : 'font-medium text-ink-800',
                          )}
                          title={item.title}
                        >
                          {item.title}
                        </p>
                      </button>
                      <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-ink-400">
                        <span>{statusLabel(item.status)}</span>
                        {item.context && <span>· {item.context}</span>}
                        <span>· {relativeDay(item.due_date)}</span>
                        {item.estimated_duration_minutes ? <span>· {item.estimated_duration_minutes ? minutesLabel(item.estimated_duration_minutes) : ''}</span> : null}
                      </p>
                      {(item.energy_level || item.user_priority || item.labels?.length) && (
                        <div className="mt-1 flex flex-wrap items-center gap-1">
                          {item.energy_level && <Badge tone="violet">{energyLabel(item.energy_level)}</Badge>}
                          {item.user_priority && (
                            <Badge tone={item.user_priority === 'HIGH' ? 'red' : item.user_priority === 'LOW' ? 'ink' : 'amber'}>
                              {priorityLabel(item.user_priority)}
                            </Badge>
                          )}
                          {item.labels?.slice(0, 3).map((label) => (
                            <span
                              key={label.id}
                              className="inline-flex items-center gap-1 rounded-full border border-ink-200 px-2 py-0.5 text-[10px] text-ink-600 dark:border-white/20 dark:text-ink-600"
                            >
                              {label.color && (
                                <span
                                  className="h-1.5 w-1.5 rounded-full"
                                  style={{ backgroundColor: solid(label.color) ?? undefined }}
                                  aria-hidden
                                />
                              )}
                              {label.name}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                  {selecting && selected.has(item.id) && (
                    <span
                      className="pointer-events-none absolute inset-0 flex items-center justify-center"
                      aria-hidden
                      data-testid={`task-selected-${item.id}`}
                    >
                      <span className="flex h-7 w-7 items-center justify-center rounded-full bg-emerald-500 text-white shadow-sm ring-2 ring-white/70">
                        <Check size={16} />
                      </span>
                    </span>
                  )}
                </li>
              ))}
            </ul>
            {tasks.hasNextPage && (
              <button
                className="btn-soft mt-3 w-full"
                data-testid="tasks-load-more"
                onClick={() => void tasks.fetchNextPage()}
                disabled={tasks.isFetchingNextPage}
                type="button"
              >
                {tasks.isFetchingNextPage ? t('common.loading') : t('common.loadMore')}
              </button>
            )}
            </>
          ) : (
            <EmptyState
              title={t('tasks.allDone')}
              hint={t('tasks.allDoneHint')}
              action={
                <button className="btn-soft mt-2" onClick={() => setCreateOpen(true)} type="button">
                  <Plus size={15} /> {t('tasks.newTaskBtn')}
                </button>
              }
            />
          )}
        </section>

        <aside className="min-w-0 space-y-4">
          <section className="card p-4">
            <div className="mb-2 flex items-center gap-2">
              <Sparkles size={16} className="text-primary-600" />
              <h2 className="section-title">{t('tasks.nextActions')}</h2>
            </div>
            {nextActions.isLoading ? (
              <LoadingBlock label={t('tasks.selecting')} />
            ) : nextActions.isError ? (
              <ErrorState message={errorMessage(nextActions.error)} onRetry={() => void nextActions.refetch()} />
            ) : (nextActions.data?.next_actions ?? []).length ? (
              <ul className="space-y-1.5">
                {nextActions.data?.next_actions.map((action) => (
                  <li key={action.id}>
                    <button
                      className="w-full rounded-lg bg-ink-50 px-2 py-1.5 text-end text-xs hover:bg-ink-100"
                      onClick={() => openTask(action.id)}
                      type="button"
                    >
                      <span className="block truncate font-medium text-ink-700">{action.title}</span>
                      <span className="text-[10px] text-ink-400">
                        {action.energy_level ? energyLabel(action.energy_level) : t('common.anyTime')}
                        {action.estimated_duration_minutes ? ` · ${minutesLabel(action.estimated_duration_minutes)}` : ''}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-xs text-ink-400">{t('tasks.noNext')}</p>
            )}
          </section>

          <section className="card p-4">
            <div className="mb-2 flex items-center gap-2">
              <Zap size={16} className="text-amber-500" />
              <h2 className="section-title">{t('tasks.quickWins')}</h2>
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
                      aria-label={t('tasks.completeAria', { title: item.title })}
                    />
                    <button className="min-w-0 flex-1 truncate text-end text-xs" onClick={() => openTask(item.id)} type="button">
                      {item.title}
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-xs text-ink-400">{t('tasks.noQuick')}</p>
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
        title={t('tasks.createTitle')}
        footer={
          <>
            <button className="btn-ghost" onClick={() => setCreateOpen(false)} type="button">
              {t('common.cancel')}
            </button>
            <button
              className="btn-primary"
              onClick={() => newTask.title.trim() && create.mutate(newTask.title.trim())}
              disabled={!newTask.title.trim() || create.isPending}
              type="button"
            >
              {t('common.submit')}
            </button>
          </>
        }
      >
        <div className="space-y-3">
          <Field label={t('tasks.titleField')}>
            <input
              className="input"
              data-autofocus
              value={newTask.title}
              onChange={(event) => setNewTask({ ...newTask, title: event.target.value })}
            />
          </Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={t('tasks.duration')}>
              <input
                type="number"
                min={1}
                className="input"
                value={newTask.estimated_duration_minutes}
                onChange={(event) => setNewTask({ ...newTask, estimated_duration_minutes: event.target.value })}
              />
            </Field>
            <Field label={t('tasks.priority')}>
              <select
                className="input"
                value={newTask.user_priority}
                onChange={(event) => setNewTask({ ...newTask, user_priority: event.target.value })}
              >
                <option value="">—</option>
                <option value="HIGH">{t('tasks.high')}</option>
                <option value="MEDIUM">{t('tasks.medium')}</option>
                <option value="LOW">{t('tasks.low')}</option>
              </select>
            </Field>
            <Field label={t('tasks.energy')}>
              <select
                className="input"
                value={newTask.energy_level}
                onChange={(event) => setNewTask({ ...newTask, energy_level: event.target.value })}
              >
                <option value="">—</option>
                <option value="LOW">{t('tasks.low')}</option>
                <option value="MEDIUM">{t('tasks.medium')}</option>
                <option value="HIGH">{t('tasks.high')}</option>
              </select>
            </Field>
            <Field label={t('tasks.context')}>
              <input
                className="input"
                placeholder="@home"
                value={newTask.context}
                onChange={(event) => setNewTask({ ...newTask, context: event.target.value })}
              />
            </Field>
          </div>
          <BlockLabelFields value={newBlockLabels} onChange={setNewBlockLabels} calendars={calendars.data} />
        </div>
      </Modal>

      <Drawer open={!!selectedId} onClose={closeTask} title={task?.title ?? t('tasks.taskFallback')}>
        {detail.isLoading ? (
          <LoadingBlock />
        ) : detail.isError ? (
          <ErrorState message={errorMessage(detail.error)} onRetry={() => void detail.refetch()} />
        ) : task ? (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone="brand">{statusLabel(task.status)}</Badge>
              {task.user_priority && <Badge tone="amber">{priorityLabel(task.user_priority)}</Badge>}
              {task.energy_level && <Badge tone="violet">{energyLabel(task.energy_level)}</Badge>}
              {task.context && <Badge tone="ink">{task.context}</Badge>}
              <Badge tone="ink">{minutesLabel(task.estimated_duration_minutes)}</Badge>
              {task.actual_duration_minutes ? <Badge tone="green">{t('tasks.actual', { value: minutesLabel(task.actual_duration_minutes) })}</Badge> : null}
            </div>

            {task.total_steps > 0 && (
              <div>
                <div className="mb-1 flex justify-between text-[11px] text-ink-500">
                  <span>{t('tasks.progress')}</span>
                  <span>{progress}%</span>
                </div>
                <div className="h-2 overflow-hidden rounded-full bg-ink-100">
                  <div className="h-full rounded-full bg-primary-500 transition-all" style={{ width: `${progress}%` }} />
                </div>
              </div>
            )}

            {task.status !== 'COMPLETED' && (
              <div className="flex flex-wrap gap-2">
                {!['CANCELED', 'ARCHIVED'].includes(task.status) && (
                  <>
                    {task.status !== 'IN_PROGRESS' ? (
                      <button className="btn-soft" onClick={() => start.mutate(task.id)} disabled={start.isPending} type="button">
                        <Play size={15} /> {t('tasks.startBtn')}
                      </button>
                    ) : executionEvents.data?.events[0]?.kind !== 'PAUSED' ? (
                      <button
                        className="btn-soft"
                        data-testid="task-pause"
                        onClick={() => pause.mutate(task.id)}
                        disabled={pause.isPending || executionEvents.isLoading}
                        type="button"
                      >
                        {t('tasks.pauseBtn')}
                      </button>
                    ) : null}
                    <button className="btn-primary" onClick={() => complete.mutate(task.id)} type="button">
                      <CheckCircle2 size={15} /> {t('tasks.doneBtn')}
                    </button>
                  </>
                )}
                {task.status !== 'READY' && (
                  <button className="btn-ghost" onClick={() => update.mutate({ status: 'READY' })} type="button">
                    {t('tasks.readyBtn')}
                  </button>
                )}
              </div>
            )}

            {(startAssist.data || continueAssist.data) && dismissedAssistFor !== task.id && (
              <div className="rounded-xl bg-primary-50 p-3 text-xs leading-6 text-primary-900" data-testid="task-assist-card">
                {startAssist.data && (
                  <>
                    <p className="font-medium">{t('tasks.easyStart')}</p>
                    {startAssist.data.state === 'all_complete' ? (
                      <p>{t('tasks.assistAllComplete')}</p>
                    ) : startAssist.data.action ? (
                      <>
                        <p>{startAssist.data.action.kind === 'micro_start' ? t('tasks.assistMicroStart') : startAssist.data.action.title}</p>
                        {startAssist.data.action.requires_confirmation && (
                          <p className="text-primary-700">{t('tasks.assistSuggestionHint')}</p>
                        )}
                        <p className="text-primary-700">{minutesLabel(startAssist.data.action.estimated_minutes)}</p>
                        <div className="mt-2 flex flex-wrap gap-2">
                          <button
                            className="btn-primary px-3 py-1.5 text-xs"
                            onClick={() => startFromAssist.mutate({ taskId: task.id, action: startAssist.data!.action! })}
                            disabled={startFromAssist.isPending}
                            type="button"
                          >
                            {t('tasks.assistStartAction')}
                          </button>
                          <button className="btn-ghost px-3 py-1.5 text-xs" onClick={() => setDismissedAssistFor(task.id)} type="button">
                            {t('tasks.assistNotNow')}
                          </button>
                        </div>
                      </>
                    ) : null}
                  </>
                )}
                {continueAssist.data && (
                  <>
                    <p className="font-medium">{t('tasks.whereWereYou')}</p>
                    <p>{t('tasks.lastStep', { step: continueAssist.data.last_completed_step ?? '—' })}</p>
                    {continueAssist.data.state === 'all_complete' ? (
                      <p>{t('tasks.assistAllComplete')}</p>
                    ) : continueAssist.data.next_action ? (
                      <>
                        <p>{t('tasks.nextStep', { step: continueAssist.data.next_action.kind === 'micro_start' ? t('tasks.assistMicroStart') : continueAssist.data.next_action.title })}</p>
                        {continueAssist.data.next_action.requires_confirmation && (
                          <p className="text-primary-700">{t('tasks.assistSuggestionHint')}</p>
                        )}
                        <p className="text-primary-700">{t('tasks.remaining', { value: minutesLabel(continueAssist.data.estimated_remaining_minutes) })}</p>
                        <div className="mt-2 flex flex-wrap gap-2">
                          <button
                            className="btn-primary px-3 py-1.5 text-xs"
                            onClick={() => startFromAssist.mutate({ taskId: task.id, action: continueAssist.data!.next_action! })}
                            disabled={startFromAssist.isPending}
                            type="button"
                          >
                            {t('tasks.assistResumeAction')}
                          </button>
                          <button className="btn-ghost px-3 py-1.5 text-xs" onClick={() => setDismissedAssistFor(task.id)} type="button">
                            {t('tasks.assistNotNow')}
                          </button>
                        </div>
                      </>
                    ) : null}
                  </>
                )}
              </div>
            )}

            <section className="rounded-xl border border-primary-100 bg-primary-50/50 p-3" data-testid="task-schedule">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <h3 className="flex items-center gap-1 text-xs font-semibold text-primary-800">
                  <Clock size={14} /> {t('tasks.scheduleTitle')}
                </h3>
                <div className="flex rounded-lg bg-white p-0.5" role="tablist" aria-label={t('tasks.scheduleTitle')}>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={scheduleMode === 'due'}
                    data-testid="task-schedule-mode-due"
                    className={clsx(
                      'rounded-md px-2.5 py-1 text-[11px]',
                      scheduleMode === 'due' ? 'bg-primary-500 text-white' : 'text-ink-600',
                    )}
                    onClick={() => setScheduleMode('due')}
                  >
                    {t('tasks.scheduleModeDue')}
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={scheduleMode === 'window'}
                    data-testid="task-schedule-mode-window"
                    className={clsx(
                      'rounded-md px-2.5 py-1 text-[11px]',
                      scheduleMode === 'window' ? 'bg-primary-500 text-white' : 'text-ink-600',
                    )}
                    onClick={openSchedule}
                  >
                    {t('tasks.scheduleModeWindow')}
                  </button>
                </div>
              </div>

              {scheduleMode === 'due' ? (
                <div data-testid="task-schedule-due">
                  <Field label={t('tasks.due')}>
                    <input
                      type="datetime-local"
                      className="input"
                      data-testid="task-due-input"
                      value={edit?.due_date ?? ''}
                      onChange={(event) => setEdit((current) => (current ? { ...current, due_date: event.target.value } : current))}
                    />
                  </Field>
                  <p className="mt-1 text-[11px] text-ink-500">{t('tasks.scheduleDueHint')}</p>
                  {task.scheduled_slot_id && (
                    <div className="mt-2 flex flex-wrap items-center gap-2 rounded-lg bg-amber-50 px-2 py-1.5 text-[11px] text-amber-800">
                      <span>{t('tasks.scheduleWindowActiveHint')}</span>
                      <button
                        className="btn-ghost px-2 py-0.5 text-[11px]"
                        data-testid="task-unschedule"
                        onClick={() => unschedule.mutate()}
                        disabled={unschedule.isPending}
                        type="button"
                      >
                        {t('tasks.unscheduleBtn')}
                      </button>
                    </div>
                  )}
                </div>
              ) : (
                <div data-testid="task-schedule-window" className="space-y-2">
                  <Field label={t('tasks.calendarField')}>
                    <select
                      className="input"
                      data-testid="task-schedule-calendar"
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
                    <Field label={t('tasks.startField')}>
                      <input
                        type="datetime-local"
                        className="input"
                        data-testid="task-schedule-start"
                        value={scheduleForm.start_at}
                        onChange={(event) => setScheduleForm({ ...scheduleForm, start_at: event.target.value })}
                      />
                    </Field>
                    <Field label={t('tasks.endField')}>
                      <input
                        type="datetime-local"
                        className="input"
                        data-testid="task-schedule-end"
                        value={scheduleForm.end_at}
                        onChange={(event) => setScheduleForm({ ...scheduleForm, end_at: event.target.value })}
                      />
                    </Field>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      className="btn-primary px-3 py-1.5 text-xs"
                      data-testid="task-schedule-save"
                      onClick={() => schedule.mutate()}
                      disabled={
                        !scheduleForm.calendar_id ||
                        !scheduleForm.start_at ||
                        !scheduleForm.end_at ||
                        schedule.isPending
                      }
                      type="button"
                    >
                      {t('tasks.saveToCalendar')}
                    </button>
                    {task.scheduled_slot_id && (
                      <button
                        className="btn-ghost px-3 py-1.5 text-xs"
                        data-testid="task-unschedule"
                        onClick={() => unschedule.mutate()}
                        disabled={unschedule.isPending}
                        type="button"
                      >
                        {t('tasks.unscheduleBtn')}
                      </button>
                    )}
                  </div>
                  <p className="text-[11px] text-ink-500">{t('tasks.scheduleWindowHint')}</p>
                  {task.due_date && (
                    <p className="text-[11px] text-ink-500">{t('tasks.scheduleDueActiveHint')}</p>
                  )}
                </div>
              )}
            </section>

            <section>
              <h3 className="mb-2 flex items-center gap-1 text-xs font-semibold text-ink-600">
                <ListChecks size={14} /> {t('tasks.steps')}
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
                <p className="text-xs text-ink-400">{t('tasks.noSteps')}</p>
              )}
              <div className="mt-2 flex gap-2">
                <input
                  className="input"
                  placeholder={t('tasks.newStep')}
                  value={stepTitle}
                  onChange={(event) => setStepTitle(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' && stepTitle.trim()) addStep.mutate(stepTitle.trim());
                  }}
                />
                <button className="btn-soft" disabled={!stepTitle.trim()} onClick={() => addStep.mutate(stepTitle.trim())} type="button">
                  {t('common.add')}
                </button>
              </div>
            </section>

            <section>
              <RelationsPanel entityType="TASK" entityId={task.id} />
            </section>

            <section>
              <h3 className="mb-2 text-xs font-semibold text-ink-600">{t('tasks.subtasks')}</h3>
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
                <p className="text-xs text-ink-400">{t('tasks.noSubtasks')}</p>
              )}
              <div className="mt-2 flex flex-wrap gap-2">
                <button className="btn-soft" onClick={() => propose.mutate()} disabled={propose.isPending} type="button">
                  <Wand2 size={15} /> {t('tasks.suggestBreakdown')}
                </button>
                <button
                  className="btn-ghost"
                  onClick={() => proposeWithKnowledge.mutate()}
                  disabled={proposeWithKnowledge.isPending}
                  type="button"
                  data-testid="task-breakdown-knowledge"
                >
                  <Sparkles size={15} /> {proposeWithKnowledge.isPending ? t('tasks.breakdownThinking') : t('tasks.suggestWithKnowledge')}
                </button>
              </div>
              {proposal && (
                <div className="mt-2 rounded-xl border border-primary-100 bg-primary-50 p-3">
                  <p className="mb-2 flex items-center gap-1 text-xs font-medium text-primary-800">
                    <Sparkles size={14} /> {t('tasks.breakdownHint')}
                  </p>
                  <ul className="space-y-1 text-xs">
                    {proposal.proposed_subtasks.map((item, index) => (
                      <li key={`${item.title}-${index}`} className="flex justify-between gap-2">
                        <span>{item.title}</span>
                        <span className="shrink-0 text-ink-500">{item.estimated_duration_minutes ? minutesLabel(item.estimated_duration_minutes) : ''}</span>
                      </li>
                    ))}
                  </ul>
                  <div className="mt-2 flex gap-2">
                    <button className="btn-primary px-3 py-1.5 text-xs" onClick={() => acceptBreakdown.mutate()} disabled={acceptBreakdown.isPending} type="button">
                      {t('tasks.createSubtasks')}
                    </button>
                    <button className="btn-ghost px-3 py-1.5 text-xs" onClick={() => setProposal(null)} type="button">
                      {t('common.reject')}
                    </button>
                  </div>
                </div>
              )}
            </section>

            <section className="border-t border-ink-100 pt-3">
              <h3 className="mb-2 text-xs font-semibold text-ink-600">{t('tasks.edit')}</h3>
              {edit && (
                <div className="space-y-2">
                  <Field label={t('tasks.titleLabel')}>
                    <input className="input" value={edit.title} onChange={(event) => setEdit({ ...edit, title: event.target.value })} />
                  </Field>
                  <Field label={t('tasks.descriptionLabel')}>
                    <textarea
                      className="input min-h-[70px]"
                      value={edit.description}
                      onChange={(event) => setEdit({ ...edit, description: event.target.value })}
                    />
                  </Field>
                  <div className="grid grid-cols-2 gap-2">
                    <Field label={t('tasks.priority')}>
                      <select
                        className="input"
                        value={edit.user_priority}
                        onChange={(event) => setEdit({ ...edit, user_priority: event.target.value as PriorityLevel | '' })}
                      >
                        <option value="">—</option>
                        <option value="HIGH">{t('tasks.high')}</option>
                        <option value="MEDIUM">{t('tasks.medium')}</option>
                        <option value="LOW">{t('tasks.low')}</option>
                      </select>
                    </Field>
                    <Field label={t('tasks.energy')}>
                      <select
                        className="input"
                        value={edit.energy_level}
                        onChange={(event) => setEdit({ ...edit, energy_level: event.target.value as EnergyLevel | '' })}
                      >
                        <option value="">—</option>
                        <option value="LOW">{t('tasks.low')}</option>
                        <option value="MEDIUM">{t('tasks.medium')}</option>
                        <option value="HIGH">{t('tasks.high')}</option>
                      </select>
                    </Field>
                    <Field label={t('tasks.durationMin')}>
                      <input
                        type="number"
                        min={1}
                        className="input"
                        value={edit.estimated_duration_minutes}
                        onChange={(event) => setEdit({ ...edit, estimated_duration_minutes: event.target.value })}
                      />
                    </Field>
                    <Field label={t('tasks.context')}>
                      <input className="input" value={edit.context} onChange={(event) => setEdit({ ...edit, context: event.target.value })} />
                    </Field>
                  </div>
                  <BlockLabelFields
                    at={edit.due_date ? new Date(edit.due_date).toISOString() : null}
                    value={editBlockLabels}
                    onChange={setEditBlockLabels}
                    calendars={calendars.data}
                  />
                  <div className="flex justify-between gap-2 pt-1">
                    <button
                      className="btn-danger px-3 py-1.5 text-xs"
                      onClick={() => {
                        if (window.confirm(t('tasks.deleteConfirm'))) remove.mutate(task.id);
                      }}
                      type="button"
                    >
                      <Trash2 size={14} /> {t('common.delete')}
                    </button>
                    <button
                      className="btn-primary px-3 py-1.5 text-xs"
                      onClick={() => {
                        // Saving in "due" mode on a task that still has a calendar
                        // block drops the block: the two modes are exclusive.
                        const dropWindow = scheduleMode === 'due' && !!task.scheduled_slot_id;
                        if (dropWindow) unschedule.mutate();
                        update.mutate({
                          title: edit.title,
                          // null clears; undefined ("not sent") kept the old value,
                          // so emptying a field in the drawer did nothing.
                          description: edit.description.trim() ? edit.description : null,
                          user_priority: edit.user_priority || null,
                          energy_level: edit.energy_level || null,
                          context: edit.context.trim() ? edit.context.trim() : null,
                          estimated_duration_minutes: edit.estimated_duration_minutes
                            ? Number(edit.estimated_duration_minutes)
                            : null,
                          ...(scheduleMode === 'due'
                            ? { due_date: edit.due_date ? new Date(edit.due_date).toISOString() : null }
                            : {}),
                          label_ids: editBlockLabels.labelIds,
                          block_id: dropWindow ? null : editBlockLabels.blockId,
                        });
                      }}
                      disabled={update.isPending}
                      type="button"
                    >
                      {t('common.saveChanges')}
                    </button>
                  </div>
                </div>
              )}
            </section>

            {num(task.execution_readiness) !== null && (
              <p className="text-[11px] text-ink-400">
                {t('tasks.readiness', { value: Math.round((num(task.execution_readiness) ?? 0) * 100) })}
              </p>
            )}
          </div>
        ) : null}
      </Drawer>
    </div>
  );
}