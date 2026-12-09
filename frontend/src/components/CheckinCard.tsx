import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { BatteryCharging, Brain, Clock, Pencil, X } from 'lucide-react';
import { errorMessage, get, post } from '../lib/api';
import { useToast } from './ui';
import type { CheckinTodayResponse, EnergyLevel, FocusLevel } from '../lib/types';

/**
 * Daily check-in — the only input the ranking engine cannot infer.
 *
 * Every field is optional and the whole card can be dismissed; skipping is
 * recorded so the prompt does not come back until tomorrow. Nothing here
 * assumes a value the user did not give.
 */

const ENERGY: EnergyLevel[] = ['LOW', 'MEDIUM', 'HIGH'];
const FOCUS: FocusLevel[] = ['SCATTERED', 'OK', 'DEEP'];
const MINUTES = [30, 60, 120];

export default function CheckinCard() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const { notify } = useToast();

  const [editing, setEditing] = useState(false);
  const [energy, setEnergy] = useState<EnergyLevel | null>(null);
  const [focus, setFocus] = useState<FocusLevel | null>(null);
  const [minutes, setMinutes] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  const today = useQuery({
    queryKey: ['checkin-today'],
    queryFn: () => get<CheckinTodayResponse>('/checkins/today'),
  });

  const checkin = today.data?.checkin ?? null;
  const dismissed = !!checkin?.skipped;
  const open = editing || (!checkin && !dismissed);

  const save = useMutation({
    mutationFn: () =>
      post('/checkins', {
        ...(energy ? { energy } : {}),
        ...(focus ? { focus } : {}),
        ...(minutes != null ? { minutes_available: minutes } : {}),
      }),
    onSuccess: () => {
      setError(null);
      setEditing(false);
      void queryClient.invalidateQueries({ queryKey: ['checkin-today'] });
      void queryClient.invalidateQueries({ queryKey: ['next-actions'] });
      notify(t('checkin.saved'), 'success');
    },
    // Keep the typed values on failure: retyping them is exactly the friction
    // that makes a daily check-in die.
    onError: (err) => setError(errorMessage(err)),
  });

  const skip = useMutation({
    mutationFn: () => post('/checkins/today/skip', {}),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['checkin-today'] });
      notify(t('checkin.skipped'), 'info');
    },
    onError: (err) => setError(errorMessage(err)),
  });

  const seedFromExisting = () => {
    setEnergy(checkin?.energy ?? null);
    setFocus(checkin?.focus ?? null);
    setMinutes(checkin?.minutes_available ?? null);
    setEditing(true);
  };

  if (today.isLoading) return null;
  if (today.isError) {
    return (
      <section className="card p-4 text-xs text-ink-500">
        {t('checkin.unavailable')}
      </section>
    );
  }

  if (!open) {
    return (
      <section className="card flex flex-wrap items-center gap-2 p-4" data-testid="checkin-summary">
        <BatteryCharging size={16} className="text-primary-600" aria-hidden />
        <span className="text-sm font-medium">{t('checkin.title')}</span>
        {checkin?.energy && <span className="chip bg-primary-50 text-primary-700 dark:bg-primary-500/15 dark:text-primary-600">{t(`checkin.levels.${checkin.energy.toLowerCase()}`)}</span>}
        {checkin?.focus && <span className="chip bg-ink-100 text-ink-600">{t(`checkin.focusLevels.${checkin.focus.toLowerCase()}`)}</span>}
        {checkin?.minutes_available != null && (
          <span className="chip bg-ink-100 text-ink-600" dir="ltr">
            {checkin.minutes_available} {t('checkin.minutesShort')}
          </span>
        )}
        <div className="flex-1" />
        <button className="btn-ghost px-2 py-1 text-xs" onClick={seedFromExisting} type="button">
          <Pencil size={13} /> {t('checkin.edit')}
        </button>
      </section>
    );
  }

  return (
    <section className="card space-y-3 p-4" data-testid="checkin-card">
      <div className="flex items-center gap-2">
        <BatteryCharging size={16} className="text-primary-600" aria-hidden />
        <h2 className="section-title">{t('checkin.title')}</h2>
        <div className="flex-1" />
        <button
          className="btn-ghost px-1.5 py-1"
          onClick={() => skip.mutate()}
          disabled={skip.isPending}
          aria-label={t('checkin.later')}
          title={t('checkin.later')}
          type="button"
        >
          <X size={15} />
        </button>
      </div>
      <p className="text-xs text-ink-500">{t('checkin.hint')}</p>

      <div>
        <p className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-ink-600">
          <BatteryCharging size={13} aria-hidden /> {t('checkin.energy')}
        </p>
        <div className="flex flex-wrap gap-1.5" role="group" aria-label={t('checkin.energy')}>
          {ENERGY.map((level) => (
            <button
              key={level}
              type="button"
              aria-pressed={energy === level}
              data-testid={`checkin-energy-${level}`}
              onClick={() => setEnergy(energy === level ? null : level)}
              className={`rounded-full border px-3 py-1 text-xs transition ${
                energy === level
                  ? 'border-primary-500 bg-primary-50 text-primary-700 dark:bg-primary-500/15 dark:text-primary-600'
                  : 'border-ink-200 text-ink-600 hover:border-ink-300'
              }`}
            >
              {t(`checkin.levels.${level.toLowerCase()}`)}
            </button>
          ))}
        </div>
      </div>

      <div>
        <p className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-ink-600">
          <Brain size={13} aria-hidden /> {t('checkin.focus')}
        </p>
        <div className="flex flex-wrap gap-1.5" role="group" aria-label={t('checkin.focus')}>
          {FOCUS.map((level) => (
            <button
              key={level}
              type="button"
              aria-pressed={focus === level}
              data-testid={`checkin-focus-${level}`}
              onClick={() => setFocus(focus === level ? null : level)}
              className={`rounded-full border px-3 py-1 text-xs transition ${
                focus === level
                  ? 'border-primary-500 bg-primary-50 text-primary-700 dark:bg-primary-500/15 dark:text-primary-600'
                  : 'border-ink-200 text-ink-600 hover:border-ink-300'
              }`}
            >
              {t(`checkin.focusLevels.${level.toLowerCase()}`)}
            </button>
          ))}
        </div>
      </div>

      <div>
        <p className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-ink-600">
          <Clock size={13} aria-hidden /> {t('checkin.minutes')}
        </p>
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label={t('checkin.minutes')}>
          {MINUTES.map((value) => (
            <button
              key={value}
              type="button"
              aria-pressed={minutes === value}
              data-testid={`checkin-minutes-${value}`}
              onClick={() => setMinutes(minutes === value ? null : value)}
              className={`rounded-full border px-3 py-1 text-xs transition ${
                minutes === value
                  ? 'border-primary-500 bg-primary-50 text-primary-700 dark:bg-primary-500/15 dark:text-primary-600'
                  : 'border-ink-200 text-ink-600 hover:border-ink-300'
              }`}
            >
              <span dir="ltr">{value}</span>
            </button>
          ))}
          <input
            type="number"
            min={0}
            max={720}
            className="input w-20 py-1 text-xs"
            value={minutes ?? ''}
            onChange={(event) => setMinutes(event.target.value === '' ? null : Number(event.target.value))}
            aria-label={t('checkin.minutesCustom')}
            placeholder="…"
          />
        </div>
      </div>

      {error && (
        <p className="text-xs text-red-600" role="alert">
          {error}
        </p>
      )}

      <div className="flex items-center gap-2">
        <button
          className="btn-primary"
          onClick={() => save.mutate()}
          disabled={save.isPending || (!energy && !focus && minutes == null)}
          type="button"
          data-testid="checkin-save"
        >
          {t('checkin.save')}
        </button>
        <button className="btn-ghost" onClick={() => skip.mutate()} disabled={skip.isPending} type="button">
          {t('checkin.later')}
        </button>
      </div>
    </section>
  );
}
