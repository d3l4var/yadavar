import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { ArrowRight, Check, Clock, RefreshCw, Sparkles, Undo2, X } from 'lucide-react';
import clsx from 'clsx';
import { errorMessage, get, post } from '../lib/api';
import {
  Badge,
  EmptyState,
  ErrorState,
  Field,
  LoadingBlock,
  PageHeader,
  useToast,
} from '../components/ui';
import {
  changeStatusLabel,
  changeTypeLabel,
  energyLabel,
  fmtDateTime,
  fmtTime,
  timeOfDayLabel,
  triggerLabel,
} from '../lib/format';
import type { ChangeSet, ChangeSetTrigger, ContextSnapshot, SuggestStyle } from '../lib/types';

const TRIGGERS: ChangeSetTrigger[] = ['DELAY', 'CANCEL', 'RESCHEDULE', 'CAPACITY_CHANGE', 'USER_REQUEST'];

export default function Planning() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const { notify } = useToast();
  const [trigger, setTrigger] = useState<ChangeSetTrigger>('DELAY');
  const [delay, setDelay] = useState(30);
  const [selectedChanges, setSelectedChanges] = useState<Record<string, string[]>>({});

  const context = useQuery({ queryKey: ['context'], queryFn: () => get<ContextSnapshot>('/planning/context') });
  const style = useQuery({ queryKey: ['suggest-style'], queryFn: () => get<SuggestStyle>('/planning/suggest-style') });
  const changeSets = useQuery({ queryKey: ['change-sets'], queryFn: () => get<ChangeSet[]>('/planning/change-sets') });

  const invalidate = () => queryClient.invalidateQueries();

  const generate = useMutation({
    mutationFn: () =>
      post<ChangeSet>('/planning/generate-change-set', {
        trigger_type: trigger,
        context: trigger === 'DELAY' ? { delay_minutes: delay } : undefined,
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
    <div>
      <PageHeader title={t('planning.title')} subtitle={t('planning.subtitle')} />

      <div className="mb-5 grid gap-3 md:grid-cols-3">
        <div className="card p-4">
          <p className="text-xs text-ink-500">{t('planning.now')}</p>
          <p className="mt-1 text-lg font-bold">
            {ctx?.time_context?.time_of_day ? timeOfDayLabel(ctx.time_context.time_of_day) || ctx.time_context.time_of_day : '—'}
          </p>
          <p className="text-[11px] text-ink-400">
            {t('planning.freeCapacity', { hours: Math.floor((ctx?.capacity_context?.free_minutes_today ?? 0) / 60) })}
          </p>
        </div>
        <div className="card p-4">
          <p className="text-xs text-ink-500">{t('planning.urgentTasks')}</p>
          <p className="mt-1 text-lg font-bold">{ctx?.priority_context?.urgent_tasks_count ?? 0}</p>
          <p className="text-[11px] text-ink-400">{t('planning.dueToday')}</p>
        </div>
        <div className="card p-4">
          <p className="text-xs text-ink-500">{t('planning.suggestedStyle')}</p>
          <p className="mt-1 text-lg font-bold">{style.data?.suggested_method ?? '—'}</p>
          <p className="line-clamp-2 text-[11px] text-ink-400">{style.data?.reasons?.[0] ?? t('planning.analyzing')}</p>
        </div>
      </div>

      <section className="card mb-5 p-5">
        <div className="mb-3 flex items-center gap-2">
          <RefreshCw size={17} className="text-primary-600" />
          <h2 className="section-title">{t('planning.replanning')}</h2>
        </div>
        <p className="mb-3 text-xs leading-6 text-ink-500">
          {t('planning.replanHint')}
        </p>
        <div className="flex flex-wrap items-end gap-2">
          <Field label={t('planning.reason')}>
            <select className="input w-44" value={trigger} onChange={(event) => setTrigger(event.target.value as ChangeSetTrigger)}>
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
                className="input w-32"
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
        <h2 className="mb-2 text-sm font-semibold">{t('planning.changeSets')}</h2>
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
                <div key={set.change_set_id} className="card p-4">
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
                              {change.impact_level}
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
        <section className="card mt-5 p-5">
          <div className="mb-2 flex items-center gap-2">
            <Clock size={16} className="text-ink-500" />
            <h2 className="section-title">{t('planning.upcomingDeadlines')}</h2>
          </div>
          <ul className="space-y-1 text-sm">
            {ctx.priority_context.upcoming_deadlines.map((deadline) => (
              <li key={deadline.id} className="flex justify-between rounded-lg bg-ink-50 px-2 py-1.5">
                <span className="truncate">{deadline.title}</span>
                <span className="text-[11px] text-ink-400">{fmtDateTime(deadline.due_date)}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {ctx?.energy_distribution?.length ? (
        <section className="card mt-5 p-5">
          <h2 className="mb-2 section-title">{t('planning.energyDist')}</h2>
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
  );
}
