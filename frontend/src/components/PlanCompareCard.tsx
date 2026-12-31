import { useMutation } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { GitCompare } from 'lucide-react';
import { errorMessage, post } from '../lib/api';
import { minutesLabel } from '../lib/format';
import { useToast } from './ui';
import type { PlanCompareResponse } from '../lib/types';

/**
 * C-008 — compare plans.
 *
 * Planning used to be a black box: the user picked a method and got a day.
 * This runs the same snapshot through the profile's methods (or all six when
 * the profile has none) and shows what each one would have done — nothing is
 * saved, so comparing is free.
 */
export default function PlanCompareCard() {
  const { t } = useTranslation();
  const { notify } = useToast();

  const compare = useMutation({
    mutationFn: () => post<PlanCompareResponse>('/planning/compare', {}),
    onError: (error) => notify(errorMessage(error), 'error'),
  });

  const comparisons = compare.data?.comparisons ?? [];

  return (
    <section className="card p-5" data-testid="plan-compare">
      <div className="mb-2 flex items-center gap-2">
        <GitCompare size={17} className="text-primary-600" aria-hidden />
        <h2 className="section-title">{t('planCompare.title')}</h2>
        <div className="flex-1" />
        <button
          className="btn-soft px-3 py-1 text-xs"
          type="button"
          data-testid="plan-compare-run"
          onClick={() => compare.mutate()}
          disabled={compare.isPending}
        >
          {compare.isPending ? t('planCompare.running') : t('planCompare.run')}
        </button>
      </div>
      <p className="text-xs text-ink-500">{t('planCompare.hint')}</p>

      {comparisons.length > 0 && (
        <ul className="mt-3 space-y-2">
          {comparisons.map((row) => {
            const type = row.method?.type ?? 'FLEXIBLE';
            return (
              <li key={type} className="rounded-xl border border-ink-100 p-2.5" data-testid={`plan-compare-${type}`}>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-medium">{t(`method.type.${type}`)}</span>
                  <div className="flex-1" />
                  <span className="text-xs text-ink-500" data-testid={`plan-compare-count-${type}`}>
                    {t('planCompare.summary', { count: row.scheduled_count, minutes: row.scheduled_minutes })}
                  </span>
                </div>
                {row.items.length > 0 && (
                  <ul className="mt-1 space-y-0.5 text-xs text-ink-600">
                    {row.items.slice(0, 4).map((item) => (
                      <li key={`${item.task_id}-${item.start_at}`} className="truncate">
                        · {item.title} — {minutesLabel(item.minutes)}
                      </li>
                    ))}
                  </ul>
                )}
                {row.skipped_count > 0 && (
                  <p className="mt-1 text-[11px] text-ink-400">{t('planCompare.skipped', { count: row.skipped_count })}</p>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
