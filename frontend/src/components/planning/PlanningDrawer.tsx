import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { ArrowRight, Check, Clock, RefreshCw, Sparkles, Undo2, X } from 'lucide-react';
import clsx from 'clsx';
import { errorMessage, get, post } from '../../lib/api';
import { Badge, Drawer, EmptyState, ErrorState, Field, LoadingBlock, useToast } from '../ui';
import {
  changeStatusLabel,
  changeTypeLabel,
  energyLabel,
  fmtDateTime,
  fmtTime,
  timeOfDayLabel,
  triggerLabel,
} from '../../lib/format';
import type { ChangeSet, ChangeSetTrigger, ContextSnapshot } from '../../lib/types';

const TRIGGERS: ChangeSetTrigger[] = ['DELAY', 'CANCEL', 'RESCHEDULE', 'CAPACITY_CHANGE', 'USER_REQUEST'];

/**
 * Planning horizons, mapped onto the one knob the change-set engine already takes:
 * `days_ahead`. A day is one, a week seven, and the month is the engine's own
 * ceiling (14) — no backend change, and the label stays honest about what will
 * actually be replanned.
 */
const SCOPES: Array<{ key: 'day' | 'week' | 'month'; daysAhead: number; labelKey: string }> = [
  { key: 'day', daysAhead: 1, labelKey: 'planning.scopeDay' },
  { key: 'week', daysAhead: 7, labelKey: 'planning.scopeWeek' },
  { key: 'month', daysAhead: 14, labelKey: 'planning.scopeMonth' },
];

/**
 * The planning surface as a drawer of the calendar page (the standalone /planning
 * page is gone). The calendar is the hub; planning changes its blocks, so the
 * change-set preview opens where the blocks are.
 *
 * Every change arrives as a *preview*: nothing moves until the user approves the
 * set (or the items inside it) here. That is the same change-set contract the
 * engine has always enforced, now drawn on top of the calendar itself.
 */
export function PlanningDrawer({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const { notify } = useToast();
  const [trigger, setTrigger] = useState<ChangeSetTrigger>('DELAY');
  const [scope, setScope] = useState<'day' | 'week' | 'month'>('week');
  const [delay, setDelay] = useState(30);
  const [selectedChanges, setSelectedChanges] = useState<Record<string, string[]>>({});

  const context = useQuery({
    queryKey: ['context'],
    queryFn: () => get<ContextSnapshot>('/planning/context'),
    enabled: open,
  });
  const style = useQuery({
    queryKey: ['suggest-style'],
    queryFn: () => get<{ suggested_method?: string; reasons?: string[] }>('/planning/suggest-style'),
    enabled: open,
  });
  const changeSets = useQuery({
    queryKey: ['change-sets'],
    queryFn: () => get<ChangeSet[]>('/planning/change-sets'),
    enabled: open,
  });

  const invalidate = () => queryClient.invalidateQueries();

  const generate = useMutation({
    mutationFn: () =>
      post<ChangeSet>('/planning/generate-change-set', {
        trigger_type: trigger,
        context: {
          days_ahead: SCOPES.find((s) => s.key === scope)?.daysAhead ?? 7,
          ...(trigger === 'DELAY' ? { delay_minutes: delay } : {}),
        },
      }),
    onSuccess: () => {
      void invalidate();
      notify(t('planning.generatedToast'), 'success');
    },
    onError: (error) => notify(errorMessage(error), 'error'),
  });

  const decide = useMutation({
    mutationFn: ({ id, action, approved }: { id: string; action: 'approve' | 'reject' | 'apply-auto' | 'undo'; approved?: string[] }) =>
      post(
        `/planning/change-sets/${id}/${action}`,
        action === 'approve' && approved && approved.length > 0 ? { approved_changes: approved } : {},
      ),
    onSuccess: () => {
      void invalidate();
      notify(t('planning.appliedToast'), 'success');
    },
    onError: (error) => notify(errorMessage(error), 'error'),
  });

  const ctx = context.data;
  const sets = changeSets.data ?? [];

  const toggleChange = (setId: string, changeId: string) => {
    setSelectedChanges((current) => {
      const list = current[setId] ?? [];
      return {
        ...current,
        [setId]: list.includes(changeId) ? list.filter((id) => id !== changeId) : [...list, changeId],
      };
    });
  };

  return (
    <Drawer open={open} onClose={onClose} title={t('planning.title')}>
      <div className="space-y-4">
        <div className="grid grid-cols-3 gap-2">
          <div className="rounded-xl bg-ink-50 p-2.5">
            <p className="text-[10px] text-ink-500">{t('planning.now')}</p>
            <p className="text-sm font-bold">
              {ctx?.time_context?.time_of_day ? timeOfDayLabel(ctx.time_context.time_of_day) || ctx.time_context.time_of_day : '—'}
            </p>
            <p className="text-[10px] text-ink-400">
              {t('planning.freeCapacity', { hours: Math.floor((ctx?.capacity_context?.free_minutes_today ?? 0) / 60) })}
            </p>
          </div>
          <div className="rounded-xl bg-ink-50 p-2.5">
            <p className="text-[10px] text-ink-500">{t('planning.urgentTasks')}</p>
            <p className="text-sm font-bold">{ctx?.priority_context?.urgent_tasks_count ?? 0}</p>
            <p className="text-[10px] text-ink-400">{t('planning.dueToday')}</p>
          </div>
          <div className="rounded-xl bg-ink-50 p-2.5">
            <p className="text-[10px] text-ink-500">{t('planning.suggestedStyle')}</p>
            <p className="text-sm font-bold">
              {style.data?.suggested_method
                ? t(`method.type.${style.data.suggested_method}`, { defaultValue: style.data.suggested_method })
                : '—'}
            </p>
            <p className="line-clamp-2 text-[10px] text-ink-400">{style.data?.reasons?.[0] ?? t('planning.analyzing')}</p>
          </div>
        </div>

        <section className="rounded-xl border border-ink-100 p-3" data-testid="planning-generate">
          <div className="mb-2 flex items-center gap-2">
            <RefreshCw size={15} className="text-primary-600" />
            <h3 className="text-xs font-semibold text-ink-700">{t('planning.replanning')}</h3>
          </div>
          <p className="mb-2 text-[11px] leading-5 text-ink-500">{t('planning.replanHint')}</p>
          <div className="mb-2 flex flex-wrap gap-1" role="group" aria-label={t('planning.scopeAria')}>
            {SCOPES.map(({ key, labelKey }) => {
              const active = scope === key;
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => setScope(key)}
                  aria-pressed={active}
                  data-testid={`planning-scope-${key}`}
                  className={clsx(
                    'rounded-lg px-2.5 py-1 text-[11px] transition',
                    active ? 'bg-primary-600 font-semibold text-white' : 'bg-ink-50 text-ink-600 hover:bg-ink-100',
                  )}
                >
                  {t(labelKey)}
                </button>
              );
            })}
          </div>
          <div className="flex flex-wrap items-end gap-2">
            <Field label={t('planning.reason')}>
              <select className="input w-40" value={trigger} onChange={(event) => setTrigger(event.target.value as ChangeSetTrigger)}>
                {TRIGGERS.map((value) => (
                  <option key={value} value={value}>
                    {triggerLabel(value)}
                  </option>
                ))}
              </select>
            </Field>
            {trigger === 'DELAY' && (
              <Field label={t('planning.delayMinutes')}>
                <input
                  type="number"
                  min={5}
                  step={5}
                  className="input w-28"
                  value={delay}
                  onChange={(event) => setDelay(Number(event.target.value))}
                />
              </Field>
            )}
            <button className="btn-primary" onClick={() => generate.mutate()} disabled={generate.isPending} type="button">
              <Sparkles size={15} /> {generate.isPending ? t('planning.generating') : t('planning.generate')}
            </button>
          </div>
        </section>

        <section>
          <h3 className="mb-2 text-xs font-semibold text-ink-700">{t('planning.changeSets')}</h3>
          {changeSets.isLoading ? (
            <LoadingBlock />
          ) : changeSets.isError ? (
            <ErrorState message={errorMessage(changeSets.error)} onRetry={() => void changeSets.refetch()} />
          ) : sets.length ? (
            <div className="space-y-3">
              {sets.map((set) => {
                const approved = selectedChanges[set.change_set_id] ?? [];
                const canDecide = set.status === 'PENDING_USER' || set.status === 'AUTO_APPROVED' || set.status === 'PROPOSED';
                return (
                  <div key={set.change_set_id} className="rounded-xl border border-ink-100 p-3" data-testid="planning-change-set">
                    <div className="mb-2 flex flex-wrap items-center gap-2">
                      <Badge
                        tone={
                          set.status === 'APPLIED'
                            ? 'green'
                            : set.status === 'PENDING_USER'
                              ? 'amber'
                              : set.status === 'AUTO_APPROVED'
                                ? 'brand'
                                : set.status === 'REJECTED'
                                  ? 'red'
                                  : 'ink'
                        }
                      >
                        {changeStatusLabel(set.status) || set.status}
                      </Badge>
                      <Badge tone="ink">{triggerLabel(set.trigger_type) || set.trigger_type}</Badge>
                      <span className="text-[11px] text-ink-400">{fmtDateTime(set.created_at)}</span>
                      {set.impact_analysis?.undone && <Badge tone="red">{t('planning.undone')}</Badge>}
                    </div>

                    {set.impact_analysis?.side_effects?.length ? (
                      <ul className="mb-2 space-y-1 rounded-xl bg-amber-50 p-2 text-[11px] leading-5 text-amber-800">
                        {set.impact_analysis.side_effects.slice(0, 3).map((effect, index) => (
                          <li key={`${effect}-${index}`}>• {effect}</li>
                        ))}
                      </ul>
                    ) : null}

                    <ul className="space-y-2">
                      {set.changes.map((change) => {
                        const checked = approved.includes(change.id);
                        return (
                          <li key={change.id} className={clsx('rounded-xl p-2.5 text-xs', checked ? 'bg-primary-50' : 'bg-ink-50')}>
                            <div className="flex flex-wrap items-center gap-2">
                              {canDecide && (
                                <input
                                  type="checkbox"
                                  className="h-4 w-4 accent-primary-500"
                                  checked={checked}
                                  onChange={() => toggleChange(set.change_set_id, change.id)}
                                  aria-label={t('planning.selectChangeAria', { type: changeTypeLabel(change.change_type) || change.change_type })}
                                />
                              )}
                              <ArrowRight size={13} className="text-ink-400" />
                              <span className="font-medium">{changeTypeLabel(change.change_type) || change.change_type}</span>
                              <span className="text-ink-500" dir="ltr">
                                {fmtTime(typeof change.from_state?.start_at === 'string' ? change.from_state.start_at : null)} →{' '}
                                {fmtTime(typeof change.to_state?.start_at === 'string' ? change.to_state.start_at : null)}
                              </span>
                              <Badge tone={change.impact_level === 'LOW' ? 'green' : change.impact_level === 'MEDIUM' ? 'amber' : 'red'}>
                                {t(`planning.impact.${change.impact_level}`, { defaultValue: change.impact_level })}
                              </Badge>
                              <span className="text-ink-400">{t('planning.confidence', { value: Math.round((change.confidence ?? 0) * 100) })}</span>
                            </div>
                            <p className="mt-1 leading-5 text-ink-500">{change.reason}</p>
                          </li>
                        );
                      })}
                    </ul>

                    <div className="mt-3 flex flex-wrap gap-2">
                      {canDecide && (
                        <>
                          <button
                            className="btn-primary px-3 py-1.5 text-xs"
                            onClick={() =>
                              decide.mutate({
                                id: set.change_set_id,
                                action: set.status === 'AUTO_APPROVED' && approved.length === 0 ? 'apply-auto' : 'approve',
                                approved,
                              })
                            }
                            disabled={decide.isPending}
                            type="button"
                          >
                            <Check size={14} /> {approved.length ? t('planning.approveN', { count: approved.length }) : t('planning.approveAll')}
                          </button>
                          <button
                            className="btn-ghost px-3 py-1.5 text-xs"
                            onClick={() => decide.mutate({ id: set.change_set_id, action: 'reject' })}
                            type="button"
                          >
                            <X size={14} /> {t('planning.reject')}
                          </button>
                        </>
                      )}
                      {set.status === 'APPLIED' && !set.impact_analysis?.undone && (
                        <button
                          className="btn-soft px-3 py-1.5 text-xs"
                          onClick={() => decide.mutate({ id: set.change_set_id, action: 'undo' })}
                          type="button"
                        >
                          <Undo2 size={14} /> {t('planning.undo')}
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <EmptyState title={t('planning.noChangeSets')} hint={t('planning.noChangeSetsHint')} />
          )}
        </section>

        {ctx?.priority_context?.upcoming_deadlines?.length ? (
          <section className="rounded-xl border border-ink-100 p-3">
            <div className="mb-2 flex items-center gap-2">
              <Clock size={14} className="text-ink-500" />
              <h3 className="text-xs font-semibold text-ink-700">{t('planning.upcomingDeadlines')}</h3>
            </div>
            <ul className="space-y-1 text-xs">
              {ctx.priority_context.upcoming_deadlines.slice(0, 5).map((deadline) => (
                <li key={deadline.id} className="flex justify-between rounded-lg bg-ink-50 px-2 py-1.5">
                  <span className="truncate">{deadline.title}</span>
                  <span className="text-[10px] text-ink-400">{fmtDateTime(deadline.due_date)}</span>
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        {ctx?.energy_distribution?.length ? (
          <section className="rounded-xl border border-ink-100 p-3">
            <h3 className="mb-2 text-xs font-semibold text-ink-700">{t('planning.energyDist')}</h3>
            <div className="flex flex-wrap gap-2">
              {ctx.energy_distribution.map((item) => (
                <Badge key={item.energy_level ?? 'none'} tone="violet">
                  {item.energy_level ? energyLabel(item.energy_level) : t('common.noLevel')}: {item.count}
                </Badge>
              ))}
            </div>
          </section>
        ) : null}
      </div>
    </Drawer>
  );
}
