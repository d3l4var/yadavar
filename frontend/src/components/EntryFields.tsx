import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Field } from './ui';
import LabelPicker from './LabelPicker';
import { ENTRY_TYPES, entryLabel } from '../lib/format';
import type { EntryType } from '../lib/types';
import { calendarDateTimeToUtc } from '../lib/calendar-date';
import { toLocalInput } from '../lib/format';

/**
 * The editable shape of a calendar block.
 *
 * One definition, three call sites — the create modal, the edit modal and the
 * block's own page. Keeping it here is what stops the three from drifting apart:
 * a field added in one place used to be missing in the others.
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
  /** Both the create form and the edit modal show the all-day switch. */
  showAllDay?: boolean;
  /** An extra field inside the type/time grid (the calendar picker on create). */
  extraField?: ReactNode;
  /** Focus the title input when the form opens. */
  autoFocus?: boolean;
  /** IANA timezone belonging to the selected calendar. */
  timeZone?: string;
}

export default function EntryFields({ value, onChange, showAllDay = false, extraField, autoFocus, timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone }: Props) {
  const { t } = useTranslation();
  const set = <K extends keyof EntryDraft>(key: K, next: EntryDraft[K]) => onChange({ ...value, [key]: next });
  const toggleGoal = (enabled: boolean) => {
    if (enabled === value.all_day) return;
    if (enabled) {
      const start = new Date(value.start_at);
      const end = new Date(value.end_at);
      if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime()) || end <= start) return;
      const dateOptions: Intl.DateTimeFormatOptions = { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' };
      const startDate = new Intl.DateTimeFormat('en-CA', dateOptions).format(start);
      const endDate = new Intl.DateTimeFormat('en-CA', dateOptions).format(new Date(end.getTime() - 1));
      onChange({ ...value, all_day: true, start_at: startDate, end_at: endDate < startDate ? startDate : endDate });
      return;
    }
    // A goal has no clock time. Convert it back to a neutral daytime slot in
    // the calendar timezone, then render that instant in the device timezone.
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
          value={value.title}
          onChange={(event) => set('title', event.target.value)}
          placeholder={t('calendar.titlePlaceholder')}
        />
      </Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t('common.type')}>
          <select
            className="input"
            value={value.entry_type}
            onChange={(event) => set('entry_type', event.target.value as EntryType)}
          >
            {ENTRY_TYPES.map((type) => (
              <option key={type} value={type}>
                {entryLabel(type)}
              </option>
            ))}
          </select>
        </Field>
        {extraField}
        <Field label={t('common.start')}>
          <input
            type={value.all_day ? 'date' : 'datetime-local'}
            className="input"
            data-testid={value.all_day ? 'entry-goal-start' : 'entry-time-start'}
            value={value.start_at}
            onChange={(event) => set('start_at', event.target.value)}
          />
        </Field>
        <Field label={t('common.end')}>
          <input
            type={value.all_day ? 'date' : 'datetime-local'}
            className="input"
            data-testid={value.all_day ? 'entry-goal-end' : 'entry-time-end'}
            value={value.end_at}
            onChange={(event) => set('end_at', event.target.value)}
          />
        </Field>
      </div>
      {showAllDay && (
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            className="h-4 w-4 accent-primary-500"
            data-testid="entry-all-day"
            checked={value.all_day}
            onChange={(event) => toggleGoal(event.target.checked)}
          />
          {t('common.goal')}
        </label>
      )}
      <Field label={`${t('common.description')} (${t('common.optional')})`}>
        <textarea
          className="input min-h-[70px]"
          value={value.description}
          onChange={(event) => set('description', event.target.value)}
        />
      </Field>
      <Field label={`${t('common.location')} (${t('common.optional')})`}>
        <input
          className="input"
          value={value.location}
          onChange={(event) => set('location', event.target.value)}
        />
      </Field>
      <LabelPicker value={value.label_ids} onChange={(ids) => set('label_ids', ids)} />
    </div>
  );
}
