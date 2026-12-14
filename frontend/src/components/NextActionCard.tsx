import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Clock, Info, Play, Shuffle, Timer, Sparkles, ThumbsDown } from 'lucide-react';
import { errorMessage, post, uuid } from '../lib/api';
import { Badge, EmptyState, ErrorState, LoadingBlock, Modal, useToast } from './ui';
import { relativeDay } from '../lib/format';
import type { FeedbackReason, NextAction, NextActionsResponse } from '../lib/types';

/**
 * The single next action the engine recommends, with its reasoning.
 *
 * One card, one action: the point is to remove the decision, not to present a
 * better-sorted list. Reasons are shown in plain language and only when a
 * translation exists, so internal codes never leak into the UI.
 */

/** KAP-6 — the shape `POST /agent/explain` returns. */
interface Explanation {
  answer: string | null;
  sources: Array<{ id: string; title: string; source_ref: string | null }>;
  engine: 'llm' | 'template';
  model: string | null;
  fallback_reason?: string;
  reasons: string[];
  rank: number;
}

const REASON_KEYS = [
  // positive: why this task
  'high_priority',
  'due_soon',
  'energy_match',
  'fits_capacity',
  'good_history',
  // caveats: what is uncertain
  'due_date_unset',
  'energy_unknown',
  'capacity_unknown',
  'no_history',
  'working_hours_not_configured',
  'day_full',
  'in_fixed_block',
] as const;

/** Declining is a normal choice; the reason is optional and never required. */
const REJECT_REASONS: FeedbackReason[] = [
  'MISFIT',
  'NO_TIME',
  'LOW_ENERGY',
  'BLOCKED',
  'PRIORITY_CHANGED',
  'CONSCIOUS_CHOICE',
];

const confidenceTone = (confidence: number): 'brand' | 'amber' | 'ink' =>
  confidence >= 0.7 ? 'brand' : confidence >= 0.4 ? 'amber' : 'ink';

const confidenceLabel = (confidence: number): 'high' | 'medium' | 'low' =>
  confidence >= 0.7 ? 'high' : confidence >= 0.4 ? 'medium' : 'low';

export default function NextActionCard({
  data,
  isLoading,
  isError,
  error,
  onRetry,
}: {
  data?: NextActionsResponse;
  isLoading: boolean;
  isError: boolean;
  error: unknown;
  onRetry: () => void;
}) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { notify } = useToast();
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [pickOpen, setPickOpen] = useState(false);
  const [rejectOpen, setRejectOpen] = useState(false);
  // Snoozing must visibly move on. The engine deliberately does not re-rank on
  // feedback, so the dismissal lives in the session rather than in the score.
  const [dismissed, setDismissed] = useState<string[]>([]);
  /** KAP-6 — the written explanation, when one was asked for. */
  const [explanation, setExplanation] = useState<Explanation | null>(null);

  const all = data?.next_actions ?? [];
  const items = all.filter((item) => !dismissed.includes(item.id));
  const top: NextAction | undefined = items[0];
  const others = items.slice(1);
  const snapshotId = data?.snapshot_id;

  const reasons = useMemo(() => {
    if (!top) return [];
    return top.reasons
      .filter((code) => (REASON_KEYS as readonly string[]).includes(code))
      .map((code) => t(`reasons.${code}`))
      .filter((text) => !!text)
      .slice(0, 4);
  }, [top, t]);

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ['next-actions'] });
    void queryClient.invalidateQueries({ queryKey: ['tasks'] });
  };

  const start = useMutation({
    mutationFn: (taskId: string) => post(`/tasks/${taskId}/execution-events`, { kind: 'STARTED' }),
    onSuccess: (_result, taskId) => {
      invalidate();
      navigate(`/tasks?task=${taskId}`);
    },
    onError: (err) => notify(errorMessage(err), 'error'),
  });

  /**
   * KAP-6 — "why this one?" in prose. The ranking engine's reason codes stay on the
   * card either way; this only adds the sentence that connects them. A null answer
   * means no provider replied, and the card says so instead of inventing one.
   */
  const explain = useMutation({
    mutationFn: (taskId: string) =>
      post<Explanation>('/agent/explain', { task_id: taskId, locale: i18n.language === 'en' ? 'en' : 'fa' }),
    onSuccess: (result) => setExplanation(result),
    onError: (err) => notify(errorMessage(err), 'error'),
  });

  const feedback = useMutation({
    mutationFn: (body: { action: 'SNOOZE' | 'PICK_OTHER' | 'REJECT'; picked_task_id?: string; reason?: FeedbackReason | null }) =>
      post('/ranking/feedback', {
        snapshot_id: snapshotId,
        task_id: top?.id,
        idempotency_key: uuid(),
        ...body,
      }),
    onSuccess: (_result, body) => {
      setPickOpen(false);
      setRejectOpen(false);
      if ((body.action === 'SNOOZE' || body.action === 'REJECT') && top) {
        setDismissed((current) => [...current, top.id]);
      }
      invalidate();
      // Deliberately neutral: declining a suggestion is not a failure and must
      // not look like one.
      const message =
        body.action === 'SNOOZE'
          ? t('nextAction.snoozed')
          : body.action === 'REJECT'
            ? t('nextAction.rejected')
            : t('nextAction.pickedOther');
      notify(message, 'info');
    },
    onError: (err) => notify(errorMessage(err), 'error'),
  });

  if (isLoading) return <LoadingBlock />;
  if (isError) return <ErrorState message={errorMessage(error)} onRetry={onRetry} />;
  if (!top) {
    return (
      <EmptyState
        title={all.length ? t('nextAction.allDeferred') : t('today.noNext')}
        hint={all.length ? t('nextAction.allDeferredHint') : t('today.noNextHint')}
      />
    );
  }

  const capacity = data?.capacity;
  const estimated = capacity?.source === 'DEFAULT_ASSUMPTION';

  return (
    <>
      <div className="rounded-2xl border border-primary-100 bg-primary-50/40 p-4 dark:border-primary-500/25 dark:bg-primary-500/10" data-testid="next-action-card">
        <div className="mb-2 flex flex-wrap items-center gap-2">
          <Sparkles size={15} className="text-primary-600" aria-hidden />
          <span className="text-xs font-medium text-ink-600">{t('nextAction.title')}</span>
          <div className="flex-1" />
          <span data-testid="next-action-confidence">
            <Badge tone={confidenceTone(top.confidence)}>
              {t(`nextAction.confidenceLevels.${confidenceLabel(top.confidence)}`)}
            </Badge>
          </span>
        </div>

        <Link
          to={`/tasks?task=${top.id}`}
          className="block text-lg font-semibold leading-7 text-ink-900 hover:text-primary-700"
          data-testid="next-action-title"
        >
          {top.title}
        </Link>

        <p className="mt-1 flex flex-wrap items-center gap-2 text-xs text-ink-500">
          {top.estimated_duration_minutes != null && (
            <span className="inline-flex items-center gap-1">
              <Timer size={12} aria-hidden />
              {t('nextAction.minutes', { count: top.estimated_duration_minutes })}
            </span>
          )}
          {top.due_date && (
            <span className="inline-flex items-center gap-1">
              <Clock size={12} aria-hidden />
              {relativeDay(top.due_date)}
            </span>
          )}
        </p>

        {!!reasons.length && (
          <div className="mt-3">
            <p className="mb-1 text-xs font-medium text-ink-600">{t('nextAction.why')}</p>
            <ul className="space-y-0.5 text-xs text-ink-600" data-testid="next-action-reasons">
              {reasons.map((reason) => (
                <li key={reason} className="flex items-start gap-1.5">
                  <span aria-hidden className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-primary-500" />
                  <span>{reason}</span>
                </li>
              ))}
            </ul>
          </div>
        )}

        <div className="mt-2">
          <button
            type="button"
            className="btn-ghost px-2 py-1 text-xs"
            onClick={() => explain.mutate(top.id)}
            disabled={explain.isPending}
            data-testid="next-action-explain"
          >
            <Sparkles size={12} className="me-1 inline" />
            {explain.isPending ? t('nextAction.explainLoading') : t('nextAction.explain')}
          </button>
        </div>

        {explanation && (
          <div className="mt-2 rounded-lg border border-primary-200 bg-primary-50 p-2" data-testid="next-action-explanation">
            {explanation.answer ? (
              <>
                <p className="whitespace-pre-line text-xs text-ink-900">{explanation.answer}</p>
                {explanation.sources.length > 0 && (
                  <p className="mt-1 text-[11px] text-ink-600">
                    {t('nextAction.explainSources')}: {explanation.sources.map((source) => source.title).join(' · ')}
                  </p>
                )}
              </>
            ) : (
              <p className="text-xs text-ink-600">{t('nextAction.explainUnavailable')}</p>
            )}
          </div>
        )}

        <p className="mt-3 flex flex-wrap items-center gap-1 text-[11px] text-ink-500">
          <span>{t('nextAction.confidence')}: {t(`nextAction.confidenceLevels.${confidenceLabel(top.confidence)}`)}</span>
          {capacity && (
            <>
              <span aria-hidden>·</span>
              <span data-testid="next-action-capacity">
                {estimated
                  ? t('nextAction.capacityEstimated')
                  : t('nextAction.capacityMeasured', { count: capacity.time_minutes })}
              </span>
            </>
          )}
        </p>

        <div className="mt-3 flex flex-wrap items-center gap-2">
          <button
            className="btn-primary px-3 py-1.5 text-xs"
            onClick={() => start.mutate(top.id)}
            disabled={start.isPending}
            type="button"
            data-testid="next-action-start"
          >
            <Play size={13} /> {t('nextAction.start')}
          </button>
          <button
            className="btn-ghost px-3 py-1.5 text-xs"
            onClick={() => feedback.mutate({ action: 'SNOOZE' })}
            disabled={feedback.isPending || !snapshotId}
            type="button"
            data-testid="next-action-later"
          >
            {t('nextAction.later')}
          </button>
          <button
            className="btn-ghost px-3 py-1.5 text-xs"
            onClick={() => setRejectOpen(true)}
            disabled={feedback.isPending || !snapshotId}
            type="button"
            data-testid="next-action-reject"
          >
            <ThumbsDown size={13} /> {t('nextAction.reject')}
          </button>
          {!!others.length && (
            <button
              className="btn-ghost px-3 py-1.5 text-xs"
              onClick={() => setPickOpen(true)}
              disabled={!snapshotId}
              type="button"
              data-testid="next-action-other"
            >
              <Shuffle size={13} /> {t('nextAction.other')}
            </button>
          )}
          <div className="flex-1" />
          <button
            className="btn-ghost px-2 py-1 text-[11px]"
            onClick={() => setDetailsOpen(true)}
            type="button"
            data-testid="next-action-details"
          >
            <Info size={12} /> {t('nextAction.technical')}
          </button>
        </div>
      </div>

      <Modal open={pickOpen} onClose={() => setPickOpen(false)} title={t('nextAction.other')}>
        <ul className="space-y-1.5">
          {others.map((item) => (
            <li key={item.id}>
              <button
                className="w-full rounded-xl border border-ink-100 p-2.5 text-end text-sm hover:border-primary-300"
                onClick={() => feedback.mutate({ action: 'PICK_OTHER', picked_task_id: item.id })}
                disabled={feedback.isPending}
                type="button"
              >
                <span className="block truncate font-medium">{item.title}</span>
                <span className="text-[11px] text-ink-500">
                  {t(`nextAction.confidenceLevels.${confidenceLabel(item.confidence)}`)}
                  {item.estimated_duration_minutes != null && ` · ${t('nextAction.minutes', { count: item.estimated_duration_minutes })}`}
                </span>
              </button>
            </li>
          ))}
        </ul>
      </Modal>

      <Modal open={rejectOpen} onClose={() => setRejectOpen(false)} title={t('nextAction.rejectTitle')}>
        <p className="mb-3 text-xs text-ink-500">{t('nextAction.rejectHint')}</p>
        <div className="flex flex-wrap gap-1.5" data-testid="reject-reasons">
          {REJECT_REASONS.map((reason) => (
            <button
              key={reason}
              type="button"
              className="rounded-full border border-ink-200 px-3 py-1 text-xs text-ink-600 transition hover:border-primary-300"
              onClick={() => feedback.mutate({ action: 'REJECT', reason })}
              disabled={feedback.isPending}
              data-testid={`reject-reason-${reason}`}
            >
              {t(`feedbackReasons.${reason}`)}
            </button>
          ))}
        </div>
        <div className="mt-4 flex items-center gap-2">
          {/* Declining without a reason is fully valid. */}
          <button
            className="btn-ghost px-3 py-1.5 text-xs"
            onClick={() => feedback.mutate({ action: 'REJECT' })}
            disabled={feedback.isPending}
            type="button"
            data-testid="reject-without-reason"
          >
            {t('nextAction.rejectNoReason')}
          </button>
          <div className="flex-1" />
          <button className="btn-ghost px-3 py-1.5 text-xs" onClick={() => setRejectOpen(false)} type="button">
            {t('common.cancel')}
          </button>
        </div>
      </Modal>

      <Modal open={detailsOpen} onClose={() => setDetailsOpen(false)} title={t('nextAction.technical')}>
        <dl className="grid grid-cols-2 gap-2 text-xs">
          <dt className="text-ink-500">{t('nextAction.score')}</dt>
          <dd dir="ltr">{top.score}</dd>
          <dt className="text-ink-500">{t('nextAction.rank')}</dt>
          <dd dir="ltr">{top.rank}</dd>
          <dt className="text-ink-500">{t('nextAction.weightsVersion')}</dt>
          <dd dir="ltr">{data?.weights_version ?? '—'}</dd>
          <dt className="text-ink-500">{t('nextAction.engine')}</dt>
          <dd dir="ltr">{data?.engine_version ?? '—'}</dd>
        </dl>
        <table className="mt-3 w-full text-[11px]" dir="ltr">
          <thead>
            <tr className="text-ink-500">
              <th className="text-start font-medium">{t('nextAction.factor')}</th>
              <th className="text-end font-medium">{t('nextAction.value')}</th>
              <th className="text-end font-medium">{t('nextAction.weight')}</th>
              <th className="text-end font-medium">{t('nextAction.state')}</th>
            </tr>
          </thead>
          <tbody>
            {(Object.keys(top.components) as Array<keyof typeof top.components>).map((key) => (
              <tr key={key}>
                <td>{key}</td>
                <td className="text-end">{top.components[key].value}</td>
                <td className="text-end">{top.components[key].weight}</td>
                <td className="text-end">{top.components[key].state}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Modal>
    </>
  );
}
