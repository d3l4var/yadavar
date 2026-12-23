import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Field } from './ui';
import LabelPicker from './LabelPicker';
import { ENTRY_TYPES, entryLabel } from '../lib/format';
import type { EntryType } from '../lib/types';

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
}

export default function EntryFields({ value, onChange, showAllDay = false, extraField, autoFocus }: Props) {
  const { t } = useTranslation();
  const set = <K extends keyof EntryDraft>(key: K, next: EntryDraft[K]) => onChange({ ...value, [key]: next });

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
            type="datetime-local"
            className="input"
            value={value.start_at}
            onChange={(event) => set('start_at', event.target.value)}
          />
        </Field>
        <Field label={t('common.end')}>
          <input
            type="datetime-local"
            className="input"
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
            onChange={(event) => set('all_day', event.target.checked)}
          />
          {t('common.allDay')}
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
