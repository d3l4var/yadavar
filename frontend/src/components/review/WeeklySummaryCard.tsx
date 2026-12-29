import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { CalendarRange, Square, Volume2 } from 'lucide-react';
import clsx from 'clsx';
import { get } from '../../lib/api';
import { fmtDate } from '../../lib/format';
import { EmptyState, LoadingBlock } from '../ui';

/**
 * v0.38 (B) — the week in review, with a read-aloud button.
 *
 * The server sends facts plus a rule-based narrative as message_key + params
 * (same pattern as the disruption card), so every line is translated in fa/en/ar
 * and nothing is composed in the browser. Speech uses the browser's own
 * speechSynthesis — no external TTS provider, no audio leaves the device; the
 * button only appears where the API exists.
 */

interface WeeklyNarrativeLine {
  message_key: string;
  params: Record<string, string | number>;
}

export interface WeeklySummary {
  period: { from: string; to: string; timezone: string };
  stats: {
    completed: number;
    created: number;
    overdue_open: number;
    checkins: number;
    avg_energy: 'LOW' | 'MEDIUM' | 'HIGH' | null;
    calendar_entries: number;
    best_day: { date: string; completed: number } | null;
  };
  days: Array<{ date: string; completed: number; checkins: number }>;
  narrative: WeeklyNarrativeLine[];
}

const dayStart = (date: string) => `${date}T00:00:00`;

export default function WeeklySummaryCard() {
  const { t, i18n } = useTranslation();
  const [speaking, setSpeaking] = useState(false);

  const summary = useQuery({
    queryKey: ['weekly-summary'],
    queryFn: () => get<WeeklySummary>('/planning/weekly-summary'),
  });

  const canSpeak =
    typeof window !== 'undefined' && 'speechSynthesis' in window && typeof SpeechSynthesisUtterance !== 'undefined';

  const data = summary.data;
  const lines = (data?.narrative ?? []).map((line) => ({
    key: line.message_key,
    params: {
      ...line.params,
      ...(typeof line.params.date === 'string' ? { date: fmtDate(dayStart(line.params.date)) } : {}),
    },
  }));

  const stop = () => {
    if (canSpeak) window.speechSynthesis.cancel();
    setSpeaking(false);
  };

  const readAloud = () => {
    if (!canSpeak || lines.length === 0) return;
    const text = lines.map((line) => t(line.key, line.params)).join(' ');
    const lang = i18n.language === 'fa' ? 'fa-IR' : i18n.language === 'ar' ? 'ar-SA' : 'en-US';
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = lang;
    utterance.onend = () => setSpeaking(false);
    utterance.onerror = () => setSpeaking(false);
    setSpeaking(true);
    window.speechSynthesis.speak(utterance);
  };

  if (summary.isLoading) {
    return (
      <section className="card p-5" data-testid="weekly-summary">
        <LoadingBlock />
      </section>
    );
  }
  if (!data) {
    return (
      <section className="card p-5" data-testid="weekly-summary">
        <EmptyState title={t('weekly.unavailable')} hint={t('weekly.unavailableHint')} />
      </section>
    );
  }

  const chips: Array<{ key: string; label: string; value: string | number; tone?: string }> = [
    { key: 'completed', label: t('weekly.chip.completed'), value: data.stats.completed, tone: 'text-emerald-700 dark:text-emerald-300' },
    { key: 'created', label: t('weekly.chip.created'), value: data.stats.created },
    { key: 'overdue', label: t('weekly.chip.overdue'), value: data.stats.overdue_open, tone: 'text-amber-700 dark:text-amber-300' },
    { key: 'checkins', label: t('weekly.chip.checkins'), value: data.stats.checkins },
    { key: 'entries', label: t('weekly.chip.entries'), value: data.stats.calendar_entries },
    {
      key: 'energy',
      label: t('weekly.chip.energy'),
      value: data.stats.avg_energy ? t(`weekly.energyLevel.${data.stats.avg_energy}`) : '—',
    },
  ];

  return (
    <section className="card p-5" data-testid="weekly-summary">
      <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
        <h2 className="section-title flex items-center gap-2">
          <CalendarRange size={15} className="text-primary-600" aria-hidden />
          {t('weekly.title')}
        </h2>
        {canSpeak && (
          <button
            type="button"
            className="btn-ghost text-xs"
            data-testid="weekly-read"
            onClick={speaking ? stop : readAloud}
          >
            {speaking ? <Square size={14} /> : <Volume2 size={14} />}
            {speaking ? t('weekly.stop') : t('weekly.read')}
          </button>
        )}
      </div>
      <p className="mb-3 text-xs text-ink-500">
        {t('weekly.period', { from: fmtDate(dayStart(data.period.from)), to: fmtDate(dayStart(data.period.to)) })}
      </p>

      <div className="mb-3 space-y-1 text-sm leading-6 text-ink-700">
        {lines.map((line, index) => (
          <p key={`${line.key}-${index}`}>{t(line.key, line.params)}</p>
        ))}
      </div>

      <dl className="grid grid-cols-2 gap-2 text-center sm:grid-cols-6">
        {chips.map((chip) => (
          <div key={chip.key} className="rounded-xl bg-ink-50 p-2" data-testid={`weekly-stat-${chip.key}`}>
            <dt className="text-[10px] text-ink-500">{chip.label}</dt>
            <dd className={clsx('text-base font-bold', chip.tone ?? 'text-ink-700')}>{chip.value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
