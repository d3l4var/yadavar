import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, Check, RotateCcw, X } from 'lucide-react';
import { errorMessage, get, post } from '../lib/api';
import { Badge, useToast } from './ui';
import type { ChangeSet, Disruption, DisruptionsResponse, RecoveryResponse } from '../lib/types';

/**
 * P2.3 — the day went off-plan, and here is what could be done about it.
 *
 * The card reports; it never scolds. Every disruption is a sentence about the
 * situation, and the only action offered is rebuilding the rest of the day —
 * which the user then approves or rejects, seeing exactly what would move.
 */

const severityTone = (severity: Disruption['severity']): 'red' | 'amber' | 'ink' =>
  severity === 'high' ? 'red' : severity === 'medium' ? 'amber' : 'ink';

const pad = (value: number) => String(value).padStart(2, '0');
const timeOf = (iso: unknown) => {
  if (typeof iso !== 'string') return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
};

export default function DisruptionCard() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const { notify } = useToast();
  const [proposal, setProposal] = useState<RecoveryResponse | null>(null);

  const disruptions = useQuery({
    queryKey: ['disruptions'],
    queryFn: () => get<DisruptionsResponse>('/planning/disruptions'),
  });

  const rebuild = useMutation({
    mutationFn: () => post<RecoveryResponse>('/planning/recovery', {}),
    onSuccess: (result) => {
      setProposal(result);
      if (result.reason !== 'proposed') notify(t(`recovery.reason.${result.reason}`), 'info');
    },
    onError: (error) => notify(errorMessage(error), 'error'),
  });

  const approve = useMutation({
    mutationFn: (id: string) => post(`/planning/change-sets/${id}/approve`, {}),
    onSuccess: () => {
      setProposal(null);
      void queryClient.invalidateQueries({ queryKey: ['disruptions'] });
      void queryClient.invalidateQueries({ queryKey: ['next-actions'] });
      void queryClient.invalidateQueries({ queryKey: ['tasks'] });
      notify(t('recovery.approved'), 'success');
    },
    onError: (error) => notify(errorMessage(error), 'error'),
  });

  const reject = useMutation({
    mutationFn: (id: string) => post(`/planning/change-sets/${id}/reject`, {}),
    onSuccess: () => {
      setProposal(null);
      notify(t('recovery.rejected'), 'info');
    },
    onError: (error) => notify(errorMessage(error), 'error'),
  });

  const items = disruptions.data?.disruptions ?? [];
  if (disruptions.isLoading || disruptions.isError || (!items.length && !proposal)) return null;

  const changeSet: ChangeSet | null = proposal?.change_set ?? null;

  return (
    <section className="card p-4" data-testid="disruption-card">
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <RotateCcw size={15} className="text-primary-600" aria-hidden />
        <h2 className="section-title">{t('recovery.title')}</h2>
        <div className="flex-1" />
        {!changeSet && (
          <button
            className="btn-soft px-3 py-1 text-xs"
            onClick={() => rebuild.mutate()}
            disabled={rebuild.isPending}
            type="button"
            data-testid="recovery-rebuild"
          >
            {t('recovery.rebuild')}
          </button>
        )}
      </div>

      <ul className="space-y-1.5" data-testid="disruption-list">
        {items.map((item) => (
          <li key={item.kind} className="flex flex-wrap items-center gap-2 text-xs text-ink-600">
            <AlertTriangle size={12} className="text-ink-400" aria-hidden />
            <span className="min-w-0 flex-1">
              {t(item.message_key, {
                count: Number(item.detail.count ?? 0),
                minutes: Number(item.detail.free_minutes ?? item.detail.available_minutes ?? 0),
                planned: Number(item.detail.planned_minutes ?? 0),
                defaultValue: t('recovery.unknownDisruption'),
              })}
            </span>
            <Badge tone={severityTone(item.severity)}>{t(`recovery.severity.${item.severity}`)}</Badge>
          </li>
        ))}
      </ul>

      {proposal && proposal.reason !== 'proposed' && (
        <p className="mt-3 rounded-xl bg-ink-100 p-2.5 text-[11px] leading-5 text-ink-600">
          {t(`recovery.reason.${proposal.reason}`)}
          {proposal.reason === 'no_free_time' && (
            <>
              {' '}
              {/* The working-hours rule lives on the planning tab now. */}
              <Link to="/settings?tab=planning" className="underline" data-testid="recovery-working-hours-link">
                {t('recovery.setWorkingHours')}
              </Link>
            </>
          )}
        </p>
      )}

      {changeSet && (
        <div className="mt-3 rounded-xl border border-primary-100 p-3 dark:border-primary-500/25" data-testid="recovery-preview">
          <p className="mb-2 text-xs font-medium text-ink-700">{t('recovery.previewTitle')}</p>
          {proposal?.method && (
            <p className="mb-2 text-[11px] text-ink-500" data-testid="recovery-method">
              {t(`method.type.${proposal.method.type}`)}
              {proposal.skipped?.length
                ? ` — ${t('method.skipped', { count: proposal.skipped.length })}`
                : ''}
            </p>
          )}
          <ul className="space-y-1.5">
            {changeSet.changes.map((change) => (
              <li key={change.id} className="flex flex-wrap items-center gap-2 text-[11px] text-ink-600">
                <span className="min-w-0 flex-1 truncate">
                  {String((change.to_state as { task_title?: string }).task_title ?? t('recovery.untitled'))}
                </span>
                <span dir="ltr" className="text-ink-500">
                  {timeOf((change.to_state as { preferred_time_window_start?: string }).preferred_time_window_start)}–
                  {timeOf((change.to_state as { preferred_time_window_end?: string }).preferred_time_window_end)}
                </span>
              </li>
            ))}
          </ul>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <button
              className="btn-primary px-3 py-1.5 text-xs"
              onClick={() => approve.mutate(changeSet.change_set_id)}
              disabled={approve.isPending}
              type="button"
              data-testid="recovery-approve"
            >
              <Check size={13} /> {t('recovery.approve')}
            </button>
            <button
              className="btn-ghost px-3 py-1.5 text-xs"
              onClick={() => reject.mutate(changeSet.change_set_id)}
              disabled={reject.isPending}
              type="button"
              data-testid="recovery-reject"
            >
              <X size={13} /> {t('recovery.reject')}
            </button>
            <div className="flex-1" />
            <button className="btn-ghost px-2 py-1 text-[11px]" onClick={() => setProposal(null)} type="button">
              {t('common.close')}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
