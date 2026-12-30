import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Field } from './ui';
import LabelPicker from './LabelPicker';
import { ENTRY_TYPES, entryLabel, toLocalInput } from '../lib/format';
import type { EntryType } from '../lib/types';
import { addCalendarDays, calendarDateTimeToUtc, dateInCalendarZone, timeInCalendarZone } from '../lib/calendar-date';
import { intlLocale } from '../i18n';

/**
 * The editable shape of a calendar block.
 *
 * One definition, three call sites — the create modal, the edit modal and the
 * block's own page. Keeping it here is what stops the three from drifting apart.
 */
export interface EntryDraft {
  entry_type: EntryType;
  title: string;
  description: string;
  start_at: string;
  end_at: string;
  all_day: boolean;
  location: string;
  label_ids: string[];
}

interface Props {
  value: EntryDraft;
  onChange: (next: EntryDraft) => void;
  showAllDay?: boolean;
  extraField?: ReactNode;
  autoFocus?: boolean;
  /** IANA timezone belonging to the selected calendar. */
  timeZone?: string;
}

function formatGoalDate(value: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return '';
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day, 12));
  return new Intl.DateTimeFormat(intlLocale(), {
    weekday: 'long', year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC',
  }).format(date);
}

export default function EntryFields({ value, onChange, showAllDay = false, extraField, autoFocus, timeZone }: Props) {
  const { t } = useTranslation();
  const [timedOrigin, setTimedOrigin] = useState<{ start_at: string; end_at: string } | null>(null);
  const set = <K extends keyof EntryDraft>(key: K, next: EntryDraft[K]) => onChange({ ...value, [key]: next });

  const toggleGoal = (enabled: boolean) => {
    if (enabled === value.all_day || !timeZone) return;
    if (enabled) {
      const start = new Date(value.start_at);
      const end = new Date(value.end_at);
      if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime()) || end <= start) return;
      const startDate = dateInCalendarZone(start, timeZone);
      const endDate = dateInCalendarZone(new Date(end.getTime() - 1), timeZone);
      setTimedOrigin({ start_at: value.start_at, end_at: value.end_at });
      onChange({ ...value, all_day: true, start_at: startDate, end_at: endDate < startDate ? startDate : endDate });
      return;
    }

    // When the conversion happened in this form session, retain the original
    // wall-clock times but apply them to the currently selected Goal dates.
    if (timedOrigin) {
      const startTime = timeInCalendarZone(new Date(timedOrigin.start_at), timeZone);
      const endTime = timeInCalendarZone(new Date(timedOrigin.end_at), timeZone);
      const start = calendarDateTimeToUtc(value.start_at + 'T' + startTime, timeZone);
      let end = calendarDateTimeToUtc(value.end_at + 'T' + endTime, timeZone);
      // A block that crossed midnight (23:00 → 00:00 the next day) comes back from
      // a single-day Goal with the same end date as the start date, so the end
      // time landed *before* the start (2026-12-28T00:00 instead of 2026-12-29T00:00).
      if (end <= start) {
        end = calendarDateTimeToUtc(addCalendarDays(value.end_at, 1) + 'T' + endTime, timeZone);
      }
      onChange({ ...value, all_day: false, start_at: toLocalInput(start), end_at: toLocalInput(end) });
      setTimedOrigin(null);
      return;
    }

    // A previously saved Goal has no clock-time metadata. Use a neutral slot
    // only in this case; never overwrite a time captured during this edit.
    const start = calendarDateTimeToUtc(value.start_at + 'T09:00', timeZone);
    const end = calendarDateTimeToUtc(value.end_at + 'T10:00', timeZone);
    onChange({ ...value, all_day: false, start_at: toLocalInput(start), end_at: toLocalInput(end) });
  };

  return (
    <div className="space-y-3">
      <Field label={t('common.title')}>
        <input
          className="input"
          data-autofocus={autoFocus ? true : undefined}
          data-testid="entry-title"
          value={value.title}
          onChange={(event) => set('title', event.target.value)}
          placeholder={t('calendar.titlePlaceholder')}
        />
      </Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t('common.type')}>
          <select className="input" value={value.entry_type} onChange={(event) => set('entry_type', event.target.value as EntryType)}>
            {ENTRY_TYPES.map((type) => <option key={type} value={type}>{entryLabel(type)}</option>)}
          </select>
        </Field>
        {extraField}
        <Field label={t('common.start')}>
          <input
            type={value.all_day ? 'date' : 'datetime-local'}
            lang={intlLocale()}
            className="input"
            data-testid={value.all_day ? 'entry-goal-start' : 'entry-time-start'}
            value={value.start_at}
            onChange={(event) => set('start_at', event.target.value)}
          />
          {value.all_day && <p className="mt-1 text-[11px] text-ink-500">{formatGoalDate(value.start_at)}</p>}
        </Field>
        <Field label={t('common.end')}>
          <input
            type={value.all_day ? 'date' : 'datetime-local'}
            lang={intlLocale()}
            className="input"
            data-testid={value.all_day ? 'entry-goal-end' : 'entry-time-end'}
            value={value.end_at}
            onChange={(event) => set('end_at', event.target.value)}
          />
          {value.all_day && <p className="mt-1 text-[11px] text-ink-500">{formatGoalDate(value.end_at)}</p>}
        </Field>
      </div>
      {showAllDay && (
        <div className="space-y-2">
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              disabled={!timeZone}
              title={!timeZone ? t('calendar.timezoneLoading') : undefined}
              className="h-4 w-4 accent-primary-500"
              data-testid="entry-all-day"
              checked={value.all_day}
              onChange={(event) => toggleGoal(event.target.checked)}
            />
            {t('common.goal')}
          </label>
          {value.all_day && timedOrigin && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-primary-200 bg-primary-50/60 px-3 py-2 text-xs text-primary-800 dark:border-primary-800 dark:bg-primary-950/20 dark:text-primary-200" data-testid="goal-conversion-preview">
              <span>{t('common.goalConversionPreview')}</span>
              <button type="button" className="font-semibold underline underline-offset-2" onClick={() => toggleGoal(false)} data-testid="goal-conversion-undo">
                {t('common.restoreTime')}
              </button>
            </div>
          )}
        </div>
      )}
      <Field label={`${t('common.description')} (${t('common.optional')})`}>
        <textarea className="input min-h-[70px]" value={value.description} onChange={(event) => set('description', event.target.value)} />
      </Field>
      <Field label={`${t('common.location')} (${t('common.optional')})`}>
        <input className="input" value={value.location} onChange={(event) => set('location', event.target.value)} />
      </Field>
      <LabelPicker value={value.label_ids} onChange={(ids) => set('label_ids', ids)} />
    </div>
  );
}
