import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Tag } from 'lucide-react';
import { get } from '../lib/api';
import type { Label } from '../lib/types';

/**
 * Multi-select label picker shared by every form that can carry labels.
 *
 * Kept separate from the block picker: a calendar entry or an event has no
 * parent block, so it must be able to render labels on their own.
 */
export default function LabelPicker({
  value,
  onChange,
  compact = false,
}: {
  value: string[];
  onChange: (ids: string[]) => void;
  compact?: boolean;
}) {
  const { t } = useTranslation();
  const labels = useQuery({ queryKey: ['labels'], queryFn: () => get<Label[]>('/labels') });

  const toggle = (id: string) =>
    onChange(value.includes(id) ? value.filter((x) => x !== id) : [...value, id]);

  return (
    <div>
      <p className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-ink-600">
        <Tag size={13} aria-hidden />
        {t('labels.field', { defaultValue: 'لیبل‌ها' })}
      </p>
      <div className="flex flex-wrap gap-1.5">
        {(labels.data ?? []).map((label) => {
          const active = value.includes(label.id);
          return (
            <button
              key={label.id}
              type="button"
              onClick={() => toggle(label.id)}
              aria-pressed={active}
              data-testid={`label-${label.id}`}
              className={`rounded-full border px-2 py-0.5 text-[11px] transition ${
                active
                  ? 'border-primary-500 bg-primary-50 text-primary-700 dark:bg-primary-500/15 dark:text-primary-600'
                  : 'border-ink-200 text-ink-600 hover:border-ink-300'
              }`}
              style={label.color && active ? { borderColor: label.color } : undefined}
            >
              {label.name}
            </button>
          );
        })}
        {!labels.data?.length && (
          <span className="text-[11px] text-ink-400">{t('labels.empty', { defaultValue: 'لیبلی ثبت نشده' })}</span>
        )}
      </div>
      {!compact && value.length > 0 && (
        <p className="mt-1 text-[11px] text-ink-400">
          {t('labels.selectedCount', { count: value.length, defaultValue: '{{count}} لیبل انتخاب شده' })}
        </p>
      )}
    </div>
  );
}
