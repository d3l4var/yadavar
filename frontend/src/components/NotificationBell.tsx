import { useRef, useState } from 'react';
import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Bell, Check, Undo2, X, Zap } from 'lucide-react';
import clsx from 'clsx';
import { ApiError, errorMessage, get, patch, post } from '../lib/api';
import { useToast } from './ui';

/**
 * Reminders the server has already decided to show.
 *
 * The notifications service has existed with scheduling, four types and a dispatcher
 * that flips PENDING to SENT when the time comes -- and nothing in the product ever
 * displayed one. A reminder nobody sees is a database row.
 *
 * What is shown is `SENT`: due, and not yet handled. `PENDING` is deliberately excluded,
 * because showing a reminder before its time teaches the user to ignore the bell.
 * Dismissing is not deleting: the row stays with status DISMISSED, so "I saw it and said
 * no" remains distinguishable from "it never arrived".
 *
 * A3.2 — a suggestion is no longer only a sentence. Rows the sweep created carry
 * `agent_plan_id`, and `plan_status` (D7) is the server's own word on what that plan is
 * doing right now, so the bell never offers a dead button: PENDING gets one click —
 * «اعمال» — through the same atomic approve endpoint the assistant's cards use (AX-2);
 * COMPLETED with a token gets «بازگردانی» (AX-3 undo); EXPIRED gets the truth instead of
 * a button. Nothing runs on the user's behalf: the click IS the approval, and undo is
 * one click away. The undo token lives in localStorage keyed by plan id, so "take it
 * back" survives a reload; once a plan is decided, the suggestion never re-offers.
 */

const UNDO_TOKENS_KEY = 'yadavar-undo-tokens';

function readUndoTokens(): Record<string, string> {
  try {
    const raw = window.localStorage.getItem(UNDO_TOKENS_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const entries = Object.entries(parsed as Record<string, unknown>).filter(
      (entry): entry is [string, string] => typeof entry[1] === 'string',
    );
    return Object.fromEntries(entries);
  } catch {
    return {};
  }
}

function writeUndoTokens(tokens: Record<string, string>): void {
  try {
    window.localStorage.setItem(UNDO_TOKENS_KEY, JSON.stringify(tokens));
  } catch {
    // Storage blocked or full: undo stays alive for this session only.
  }
}

/** The claim the approve endpoint judges a plan against is the real clock; an
 *  expired plan comes back as a conflict carrying its true state (spec D8). */
function isExpiredConflict(error: unknown): boolean {
  return (
    error instanceof ApiError &&
    (error.details as { status?: string } | null | undefined)?.status === 'EXPIRED'
  );
}

/** What POST /agent/plans/:id/approve returns (AX-2/AX-3). */
interface ApproveResult {
  plan_id: string;
  status: string;
  undo_token: string | null;
}

/** What POST /agent/plans/:id/undo returns (AX-3). */
interface UndoResult {
  plan_id: string;
  status: string;
}

/** A3.3 — GET /agent/plans/:id, only the steps the card renders. */
interface PlanStep {
  tool: string;
  input?: Record<string, unknown>;
  why?: string;
}
interface PlanDetail {
  id: string;
  status: string;
  plan: { steps: PlanStep[] };
}

/** The human line for one plan step: its title when it has one, else its why. */
function stepLine(step: PlanStep): { title: string; minutes: number | null } {
  const input = step.input ?? {};
  const rawTitle = input.title;
  const rawMinutes = input.estimated_duration_minutes;
  return {
    title: typeof rawTitle === 'string' ? rawTitle : (step.why ?? step.tool),
    minutes: typeof rawMinutes === 'number' ? rawMinutes : null,
  };
}

interface Notification {
  id: string;
  notification_type: 'TIME_BASED' | 'PREPARATION_BASED' | 'CONTEXT_BASED' | 'RECOVERY_BASED' | 'DETAIL_REQUEST';
  title: string;
  body: string;
  status: 'PENDING' | 'SENT' | 'READ' | 'DISMISSED';
  scheduled_at: string;
  /** The row this notification points at (for DETAIL_REQUEST: the gap id). */
  entity_type?: string | null;
  entity_id?: string | null;
  /** A3.2 — present only on rows the sweep created with a plan. */
  agent_plan_id?: string | null;
  /** D7 — the live state of the linked plan; null on plain rows. */
  plan_status?: 'PENDING' | 'EXECUTING' | 'COMPLETED' | 'PARTIAL' | 'FAILED' | 'EXPIRED' | 'UNDONE' | null;
}

/**
 * Detail follow-ups: a main detail (time, duration, energy, place, title, folder…)
 * that a task/block/note is still missing. The bell is where the user is asked —
 * the assistant may be closed, the conversation may be long over.
 */
interface FollowupOption {
  value: string;
  label?: string;
}
interface Followup {
  id: string;
  entity_type: 'TASK' | 'CALENDAR_ENTRY' | 'NOTE';
  entity_id: string;
  entity_title: string;
  field: string;
  question_key: string;
  source: string;
  asked_at: string;
  kind: 'date' | 'enum' | 'number' | 'text' | 'folder';
  options: FollowupOption[];
}

export function NotificationBell() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const { notify } = useToast();
  const [open, setOpen] = useState(false);
  const [undoTokens, setUndoTokens] = useState<Record<string, string>>(readUndoTokens);

  const delivered = useQuery({
    queryKey: ['notifications', 'SENT'],
    queryFn: () => get<Notification[]>('/notifications?status=SENT&limit=20'),
    // A reminder that appears only after a manual reload is not a reminder.
    refetchInterval: 60_000,
  });

  const items = delivered.data ?? [];

  // A3.3 — a suggestion's plan may carry several steps (SPLIT). The bell asks
  // the plan endpoint for the steps of PENDING suggestions so the user sees
  // what they are approving, not only a count in the title.
  const pendingPlanIds = items
    .filter((item) => item.agent_plan_id && item.plan_status === 'PENDING')
    .map((item) => item.agent_plan_id as string);
  const planQueries = useQueries({
    queries: pendingPlanIds.map((planId) => ({
      queryKey: ['agent-plan', planId],
      queryFn: () => get<PlanDetail>(`/agent/plans/${planId}`),
      enabled: open,
    })),
  });
  const plansById: Record<string, PlanDetail | undefined> = {};
  pendingPlanIds.forEach((planId, index) => {
    plansById[planId] = planQueries[index]?.data;
  });
  // The toast after apply/undo needs the step count of the plan that was acted
  // on; a ref keeps the mutation callback reading the latest fetched value.
  const stepCountsRef = useRef<Record<string, number>>({});
  stepCountsRef.current = Object.fromEntries(
    Object.entries(plansById).map(([planId, detail]) => [planId, detail?.plan.steps.length ?? 0]),
  );

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ['notifications'] });
    void queryClient.invalidateQueries({ queryKey: ['agent-plan'] });
  };

  const markRead = useMutation({
    mutationFn: (id: string) => patch<Notification>(`/notifications/${id}`, { status: 'READ' }),
    onSuccess: invalidate,
    onError: (error) => notify(errorMessage(error), 'error'),
  });

  const dismiss = useMutation({
    mutationFn: (id: string) => post<Notification>(`/notifications/${id}/dismiss`, {}),
    onSuccess: invalidate,
    onError: (error) => notify(errorMessage(error), 'error'),
  });

  // Detail follow-ups (activity gaps). Fetched only while the panel is open.
  const [followupDrafts, setFollowupDrafts] = useState<Record<string, string>>({});
  const followups = useQuery({
    queryKey: ['agent-followups'],
    queryFn: () => get<Followup[]>('/agent/followups'),
    refetchInterval: 60_000,
    enabled: open,
  });
  const followupList = followups.data ?? [];
  const gapById: Record<string, Followup> = Object.fromEntries(followupList.map((gap) => [gap.id, gap]));
  // An OPEN gap whose DETAIL_REQUEST notification is no longer shown (answered
  // elsewhere, dismissed) still needs a way back to the user.
  const orphanGaps = followupList.filter(
    (gap) => !items.some((item) => item.notification_type === 'DETAIL_REQUEST' && item.entity_id === gap.id),
  );
  const invalidateFollowups = () => {
    invalidate();
    void queryClient.invalidateQueries({ queryKey: ['agent-followups'] });
    void queryClient.invalidateQueries({ queryKey: ['tasks'] });
    void queryClient.invalidateQueries({ queryKey: ['task'] });
    void queryClient.invalidateQueries({ queryKey: ['notes'] });
  };
  const answerFollowup = useMutation({
    mutationFn: (input: { id: string; value: string | number }) =>
      post(`/agent/followups/${input.id}/answer`, { value: input.value }),
    onSuccess: (_result, input) => {
      setFollowupDrafts((prev) => {
        const next = { ...prev };
        delete next[input.id];
        return next;
      });
      notify(t('agent.followupAnswered'), 'success');
      invalidateFollowups();
    },
    onError: (error) => notify(errorMessage(error), 'error'),
  });
  // The question key and the enum values come from the server as data, so the
  // literals live here: the i18n key check can see them, and a new field cannot
  // silently render a raw key.
  const gapQuestion = (key: string): string => {
    switch (key) {
      case 'agent.gapWhen':
        return t('agent.gapWhen');
      case 'agent.gapDuration':
        return t('agent.gapDuration');
      case 'agent.gapEnergy':
        return t('agent.gapEnergy');
      case 'agent.gapPriority':
        return t('agent.gapPriority');
      case 'agent.gapTitle':
        return t('agent.gapTitle');
      case 'agent.gapFolder':
        return t('agent.gapFolder');
      case 'agent.gapLocation':
        return t('agent.gapLocation');
      case 'agent.gapDescription':
        return t('agent.gapDescription');
      default:
        return t('agent.gapContext');
    }
  };
  const levelLabel = (value: string): string => {
    switch (value) {
      case 'LOW':
        return t('tasks.low');
      case 'MEDIUM':
        return t('tasks.medium');
      case 'HIGH':
        return t('tasks.high');
      default:
        return value;
    }
  };
  const dismissFollowup = useMutation({
    mutationFn: (id: string) => post(`/agent/followups/${id}/dismiss`, {}),
    onSuccess: invalidateFollowups,
    onError: (error) => notify(errorMessage(error), 'error'),
  });

  // A3.2 — one click applies the suggestion through the plan it carries. The
  // approval is the user's own; nothing was executed without it (ADR-A01 §13).
  const applyPlan = useMutation({
    mutationFn: (planId: string) => post<ApproveResult>(`/agent/plans/${planId}/approve`, {}),
    onSuccess: (result, planId) => {
      const token = result.undo_token;
      if (token) {
        setUndoTokens((prev) => {
          const next = { ...prev, [planId]: token };
          writeUndoTokens(next);
          return next;
        });
      }
      notify(
        (stepCountsRef.current[planId] ?? 0) > 1 ? t('notifications.splitAppliedToast') : t('notifications.appliedToast'),
        'success',
      );
      invalidate();
    },
    onError: (error) => {
      // The plan expired while the panel was open: say so plainly and let the
      // refetch turn the dead button into the truth it now is.
      if (isExpiredConflict(error)) {
        notify(t('notifications.planExpiredToast'), 'error');
        invalidate();
      } else {
        notify(errorMessage(error), 'error');
      }
    },
  });

  const undoPlan = useMutation({
    mutationFn: (input: { planId: string; token: string }) =>
      post<UndoResult>(`/agent/plans/${input.planId}/undo`, { undo_token: input.token }),
    onSuccess: (_result, input) => {
      setUndoTokens((prev) => {
        const next = { ...prev };
        delete next[input.planId];
        writeUndoTokens(next);
        return next;
      });
      notify(
        (stepCountsRef.current[input.planId] ?? 0) > 1 ? t('notifications.splitUndoneToast') : t('notifications.undoneToast'),
        'success',
      );
      invalidate();
    },
    onError: (error) => notify(errorMessage(error), 'error'),
  });

  // One card for one gap: a DETAIL_REQUEST notification row and an orphan gap (still
  // OPEN after its notification was dismissed) share these controls.
  const renderGapControls = (gap: Followup) => (
    <div data-testid="followup-item">
      <p className="text-[11px] font-medium text-ink-800">{gap.entity_title || '—'}</p>
      <p className="mt-0.5 text-[11px] leading-5 text-ink-600" data-testid="followup-question">
        {gapQuestion(gap.question_key)}
      </p>
      <div className="mt-1 flex flex-wrap items-center gap-1">
        {gap.kind === 'date' && (
          <>
            <input
              type="datetime-local"
              className="input px-1.5 py-0.5 text-[11px]"
              data-testid="followup-date"
              value={followupDrafts[gap.id] ?? ''}
              onChange={(event) => setFollowupDrafts((prev) => ({ ...prev, [gap.id]: event.target.value }))}
            />
            <button
              type="button"
              className="btn-primary px-2 py-0.5 text-[11px]"
              data-testid="followup-save"
              disabled={!followupDrafts[gap.id] || answerFollowup.isPending}
              onClick={() =>
                answerFollowup.mutate({
                  id: gap.id,
                  value: new Date(followupDrafts[gap.id]).toISOString(),
                })
              }
            >
              {t('agent.followupSave')}
            </button>
          </>
        )}
        {gap.kind === 'text' && (
          <>
            <input
              className="input px-1.5 py-0.5 text-[11px]"
              data-testid="followup-text"
              value={followupDrafts[gap.id] ?? ''}
              onChange={(event) => setFollowupDrafts((prev) => ({ ...prev, [gap.id]: event.target.value }))}
            />
            <button
              type="button"
              className="btn-primary px-2 py-0.5 text-[11px]"
              data-testid="followup-save"
              disabled={!(followupDrafts[gap.id] ?? '').trim() || answerFollowup.isPending}
              onClick={() => answerFollowup.mutate({ id: gap.id, value: (followupDrafts[gap.id] ?? '').trim() })}
            >
              {t('agent.followupSave')}
            </button>
          </>
        )}
        {(gap.kind === 'enum' || gap.kind === 'number' || gap.kind === 'folder') &&
          gap.options.map((option) => (
            <button
              key={option.value}
              type="button"
              className="btn-ghost px-2 py-0.5 text-[11px]"
              data-testid="followup-option"
              disabled={answerFollowup.isPending}
              onClick={() =>
                answerFollowup.mutate({
                  id: gap.id,
                  value: gap.kind === 'number' ? Number(option.value) : option.value,
                })
              }
            >
              {gap.kind === 'enum'
                ? levelLabel(option.value)
                : gap.kind === 'number'
                  ? `${option.value} ${t('agent.minuteShort')}`
                  : (option.label ?? option.value)}
            </button>
          ))}
        <button
          type="button"
          className="ms-auto text-ink-400 hover:text-ink-600"
          data-testid="followup-dismiss"
          aria-label={t('agent.followupSkip')}
          onClick={() => dismissFollowup.mutate(gap.id)}
        >
          <X size={13} />
        </button>
      </div>
    </div>
  );

  return (
    <div className="relative">
      <button
        type="button"
        className="btn-ghost relative px-2 py-1"
        aria-label={t('notifications.bell')}
        aria-expanded={open}
        data-testid="notification-bell"
        onClick={() => setOpen((value) => !value)}
      >
        <Bell size={16} />
        {items.length > 0 && (
          <span
            className="absolute -end-0.5 -top-0.5 grid h-4 min-w-4 place-items-center rounded-full bg-primary-600 px-1 text-[10px] font-bold text-white"
            data-testid="notification-count"
          >
            {items.length}
          </span>
        )}
      </button>

      {open && (
        <div
          className="absolute end-0 top-full z-30 mt-2 w-80 rounded-2xl border border-ink-200 bg-white p-2 shadow-lg"
          data-testid="notification-panel"
        >
          <p className="px-2 py-1 text-[11px] font-semibold text-ink-600">{t('notifications.title')}</p>

          {orphanGaps.length > 0 && (
            <>
              <p className="px-2 py-1 text-[11px] font-semibold text-primary-700">{t('agent.followupsTitle')}</p>
              <ul className="mb-1 space-y-1 border-b border-ink-100 pb-1" data-testid="followup-orphans">
                {orphanGaps.map((gap) => (
                  <li key={`orphan-${gap.id}`} className="rounded-xl bg-primary-50/60 p-2">
                    {renderGapControls(gap)}
                  </li>
                ))}
              </ul>
            </>
          )}

          {delivered.isLoading ? (
            <p className="px-2 py-3 text-[11px] text-ink-400">{t('common.loading')}</p>
          ) : items.length === 0 ? (
            <p className="px-2 py-3 text-[11px] text-ink-400" data-testid="notification-empty">
              {t('notifications.empty')}
            </p>
          ) : (
            <ul className="max-h-80 space-y-1 overflow-y-auto">
              {items.map((item) => {
                // A DETAIL_REQUEST notification IS the question card: the gap its
                // entity_id points at supplies the title, kind and options.
                const gap = item.notification_type === 'DETAIL_REQUEST' ? gapById[item.entity_id ?? ''] : undefined;
                if (item.notification_type === 'DETAIL_REQUEST' && gap) {
                  return (
                    <li key={item.id} className="rounded-xl bg-primary-50/60 p-2" data-testid="notification-item">
                      {renderGapControls(gap)}
                    </li>
                  );
                }
                return (
                <li key={item.id} className="rounded-xl p-2 hover:bg-ink-50" data-testid="notification-item">
                  <p className="text-xs font-medium text-ink-800">{item.title}</p>
                  <p className="mt-0.5 text-[11px] leading-5 text-ink-500">{item.body}</p>
                  {item.agent_plan_id &&
                    item.plan_status === 'PENDING' &&
                    (() => {
                      const detail = plansById[item.agent_plan_id as string];
                      const steps = detail?.plan.steps ?? [];
                      if (steps.length === 0) return null;
                      return (
                        <div
                          className="mt-1 rounded-lg border border-ink-200 bg-ink-50 p-1.5"
                          data-testid="notification-plan"
                        >
                          <p className="text-[10px] font-semibold text-ink-600">
                            {t('notifications.planSteps', { count: steps.length })}
                          </p>
                          <ul className="mt-0.5 space-y-0.5">
                            {steps.map((step, index) => {
                              const line = stepLine(step);
                              return (
                                <li
                                  key={index}
                                  className="flex items-start gap-1 text-[10px] leading-4 text-ink-600"
                                  data-testid="notification-plan-step"
                                >
                                  <span className="min-w-0 flex-1">{line.title}</span>
                                  {line.minutes != null && (
                                    <span className="shrink-0 text-ink-400" dir="ltr">
                                      {t('notifications.stepMinutes', { count: line.minutes })}
                                    </span>
                                  )}
                                </li>
                              );
                            })}
                          </ul>
                        </div>
                      );
                    })()}
                  <div className="mt-1 flex items-center gap-1">
                    {item.agent_plan_id && item.plan_status === 'PENDING' && (
                      <button
                        type="button"
                        className="btn-soft px-2 py-0.5 text-[10px]"
                        onClick={() => applyPlan.mutate(item.agent_plan_id as string)}
                        disabled={applyPlan.isPending}
                        data-testid="notification-apply"
                      >
                        <Zap size={11} /> {t('notifications.apply')}
                      </button>
                    )}
                    {item.agent_plan_id && item.plan_status === 'EXPIRED' && (
                      <span
                        className="chip bg-ink-100 text-ink-500"
                        data-testid="notification-plan-expired"
                      >
                        {t('notifications.planExpired')}
                      </span>
                    )}
                    {item.agent_plan_id && undoTokens[item.agent_plan_id] && (
                      <button
                        type="button"
                        className="btn-ghost px-1.5 py-0.5 text-[10px]"
                        onClick={() =>
                          undoPlan.mutate({
                            planId: item.agent_plan_id as string,
                            token: undoTokens[item.agent_plan_id as string],
                          })
                        }
                        disabled={undoPlan.isPending}
                        data-testid="notification-undo"
                      >
                        <Undo2 size={11} /> {t('notifications.undo')}
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn-ghost px-1.5 py-0.5 text-[10px]"
                      onClick={() => markRead.mutate(item.id)}
                      disabled={markRead.isPending}
                      data-testid="notification-read"
                    >
                      <Check size={11} /> {t('notifications.markRead')}
                    </button>
                    <button
                      type="button"
                      className={clsx('btn-ghost px-1.5 py-0.5 text-[10px]')}
                      onClick={() => dismiss.mutate(item.id)}
                      disabled={dismiss.isPending}
                      data-testid="notification-dismiss"
                    >
                      <X size={11} /> {t('notifications.dismiss')}
                    </button>
                    <span className="ms-auto text-[10px] text-ink-400" dir="ltr">
                      {new Date(item.scheduled_at).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}
                    </span>
                  </div>
                  </li>
                );
              })}
            </ul>
          )}

          <p className="mt-1 px-2 text-[10px] leading-4 text-ink-400">{t('notifications.hint')}</p>
        </div>
      )}
    </div>
  );
}
