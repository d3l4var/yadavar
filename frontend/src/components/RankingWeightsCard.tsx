import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Scale } from 'lucide-react';
import { get } from '../lib/api';
import { LoadingBlock } from './ui';

/**
 * Why this task came first.
 *
 * The ranking is a weighted sum of six components, and until now the user could only see
 * its output — "next action" with a confidence label — never the arithmetic behind it.
 * "Why this one?" is the first question anyone asks of a ranked list, and the honest
 * answer is a number, not a vibe.
 *
 * Read-only on purpose. `PATCH /ranking/weights` is an operator action behind
 * `RANKING_ADMIN_EMAILS`, closed by default, because weights are product-wide and
 * immutable (a change creates a new version so old snapshots stay replayable). A form
 * here would be a button that fails for almost everyone; showing the weights and saying
 * who may change them is the truthful version.
 */

interface WeightsResponse {
  active: { version: number; weights: Record<string, number>; created_at: string } | null;
  history: Array<{ version: number; is_active: boolean; created_at: string }>;
}

const COMPONENTS: Array<{ key: string; labelKey: string }> = [
  { key: 'p', labelKey: 'ranking.priority' },
  { key: 'd', labelKey: 'ranking.due' },
  { key: 'i', labelKey: 'ranking.importance' },
  { key: 'e', labelKey: 'ranking.energy' },
  { key: 'h', labelKey: 'ranking.history' },
  { key: 'c', labelKey: 'ranking.capacity' },
];

export function RankingWeightsCard() {
  const { t } = useTranslation();
  const weights = useQuery({ queryKey: ['ranking-weights'], queryFn: () => get<WeightsResponse>('/ranking/weights') });

  if (weights.isLoading) return <LoadingBlock />;
  const active = weights.data?.active;
  if (!active) return null;

  const total = Object.values(active.weights).reduce((sum, value) => sum + value, 0) || 1;

  return (
    <section className="card p-5" data-testid="ranking-weights">
      <h2 className="section-title mb-1 flex items-center gap-2">
        <Scale size={15} className="text-primary-600" aria-hidden />
        {t('ranking.title')}
      </h2>
      <p className="mb-3 text-[11px] leading-5 text-ink-500">{t('ranking.hint')}</p>

      <ul className="space-y-1.5">
        {COMPONENTS.map(({ key, labelKey }) => {
          const value = active.weights[key] ?? 0;
          return (
            <li key={key} className="flex items-center gap-2" data-testid={`ranking-weight-${key}`}>
              <span className="w-24 shrink-0 text-[11px] text-ink-600">{t(labelKey)}</span>
              <span className="h-2 flex-1 overflow-hidden rounded-full bg-ink-100">
                <span
                  className="block h-full rounded-full bg-primary-500"
                  style={{ width: `${Math.round((value / total) * 100)}%` }}
                />
              </span>
              <span className="w-10 shrink-0 text-end text-[11px] tabular-nums text-ink-700" dir="ltr">
                {value.toFixed(2)}
              </span>
            </li>
          );
        })}
      </ul>

      <p className="mt-3 text-[10px] leading-4 text-ink-400" data-testid="ranking-version">
        {t('ranking.version', { version: active.version, count: weights.data?.history.length ?? 1 })}
      </p>
      <p className="mt-1 text-[10px] leading-4 text-ink-400">{t('ranking.operatorOnly')}</p>
    </section>
  );
}
