import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Sparkles } from 'lucide-react';
import { get } from '../lib/api';
import type { Patterns, EstimateResponse } from '../lib/types';

/**
 * P2.4 — what the engine has learned about this person, said plainly.
 *
 * Two facts only: how long their work really takes, and when they actually
 * finish it. No score, no streak, no advice. With too little history the card
 * shows progress towards the threshold rather than an empty promise.
 */

const hour = (value: number) => `${String(value).padStart(2, '0')}:00`;

const peak = (buckets: Array<{ count: number }>) =>
  buckets.reduce<number>((best, bucket, index, all) => (bucket.count > all[best].count ? index : best), 0);

export default function InsightCard() {
  const { t } = useTranslation();

  const estimates = useQuery({
    queryKey: ['estimates'],
    queryFn: () => get<EstimateResponse>('/planning/estimates'),
    staleTime: 5 * 60_000,
  });
  const patterns = useQuery({
    queryKey: ['patterns'],
    queryFn: () => get<Patterns>('/planning/patterns'),
    staleTime: 5 * 60_000,
  });

  const model = estimates.data?.model;
  const pattern = patterns.data;
  if (!model || !pattern) return null;

  const learnedEstimate = model.state === 'learned';
  const learnedPattern = pattern.state === 'learned';
  if (!learnedEstimate && !learnedPattern && model.samples === 0 && pattern.samples === 0) return null;

  const busiest = peak(pattern.hourly);
  const busiestDay = pattern.weekday[peak(pattern.weekday)];
  // Progress belongs to the metric that is still missing. Reporting the larger
  // of the two sample counts said "5 of 5" while one model was still unlearned.
  const pending = !learnedEstimate
    ? { samples: model.samples, needed: model.minimum_samples }
    : { samples: pattern.samples, needed: pattern.minimum_samples };

  return (
    <section className="card p-4" data-testid="insight-card">
      <div className="mb-2 flex items-center gap-2">
        <Sparkles size={15} className="text-primary-600" aria-hidden />
        <h2 className="section-title">{t('insight.title')}</h2>
      </div>

      <ul className="space-y-1.5 text-xs text-ink-600" data-testid="insight-list">
        {learnedEstimate && (
          <li>
            {t('insight.estimate', { factor: model.multiplier.toLocaleString('en-US') })}
            {model.clamped && <span className="text-ink-500"> {t('insight.clamped')}</span>}
          </li>
        )}
        {learnedPattern && (
          <li>
            {t('insight.peak', { from: hour(pattern.hourly[busiest].from), to: hour(pattern.hourly[busiest].to) })}
          </li>
        )}
        {learnedPattern && busiestDay.count > 0 && (
          <li>{t('insight.weekday', { day: t(`insight.days.${busiestDay.day}`) })}</li>
        )}
        {(!learnedEstimate || !learnedPattern) && (
          <li className="text-ink-500">
            {t('insight.progress', {
              samples: pending.samples,
              needed: pending.needed,
            })}
          </li>
        )}
      </ul>
    </section>
  );
}
