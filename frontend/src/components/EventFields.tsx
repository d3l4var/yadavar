import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { CalendarPlus } from 'lucide-react';
import { Field } from './ui';
import LabelPicker from './LabelPicker';

/**
 * The editable shape of an event — one definition for the create modal, the
 * edit modal and the event's own page, so the three cannot drift apart.
 */
export interface EventDraft {
  title: string;
  event_type: string;
  commitment_status: string;
  start_at: string;
  end_at: string;
  all_day: boolean;
  location: string;
  description: string;
  label_ids: string[];
}

export const EVENT_TYPES = ['MEETING', 'CLASS', 'SOCIAL', 'APPOINTMENT', 'OTHER'];

interface Props {
  value: EventDraft;
  onChange: (next: EventDraft) => void;
  autoFocus?: boolean;
  /** The create form mentions that saving also creates a calendar block. */
  hint?: ReactNode;
}

export default function EventFields({ value, onChange, autoFocus, hint }: Props) {
  const { t } = useTranslation();
  const set = <K extends keyof EventDraft>(key: K, next: EventDraft[K]) => onChange({ ...value, [key]: next });

  return (
    <div className="space-y-3">
      <Field label={t('common.title')}>
        <input
          className="input"
          data-autofocus={autoFocus ? true : undefined}
          value={value.title}
          onChange={(event) => set('title', event.target.value)}
        />
      </Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t('events.type')}>
          <select className="input" value={value.event_type} onChange={(event) => set('event_type', event.target.value)}>
            {EVENT_TYPES.map((type) => (
              <option key={type} value={type}>
                {t(`events.types.${type}`, { defaultValue: type })}
              </option>
            ))}
          </select>
        </Field>
        <Field label={t('events.commitmentStatus')}>
          <select
            className="input"
            value={value.commitment_status}
            onChange={(event) => set('commitment_status', event.target.value)}
          >
            <option value="TENTATIVE">{t('events.tentative')}</option>
            <option value="CONFIRMED">{t('events.confirmed')}</option>
          </select>
        </Field>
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
      <label className="flex items-center justify-between gap-2 rounded-xl border border-ink-100 px-3 py-2 text-xs text-ink-700 dark:border-white/10">
        <span>{t('events.allDay')}</span>
        <input
          type="checkbox"
          className="h-4 w-4 accent-primary-600"
          data-testid="event-all-day"
          checked={value.all_day}
          onChange={(event) => set('all_day', event.target.checked)}
        />
      </label>
      <Field label={t('events.location')}>
        <input className="input" value={value.location} onChange={(event) => set('location', event.target.value)} />
      </Field>
      <Field label={t('events.description')}>
        <textarea
          className="input min-h-[70px]"
          value={value.description}
          onChange={(event) => set('description', event.target.value)}
        />
      </Field>
      <LabelPicker value={value.label_ids} onChange={(ids) => set('label_ids', ids)} />
      {hint && (
        <p className="flex items-center gap-1 text-[11px] text-ink-400">
          <CalendarPlus size={13} /> {hint}
        </p>
      )}
    </div>
  );
}
