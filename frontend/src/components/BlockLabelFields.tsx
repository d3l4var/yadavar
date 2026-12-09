import { useEffect, useMemo, useRef } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { CalendarClock, Link2Off, Tag } from 'lucide-react';
import { get } from '../lib/api';
import type { Calendar, CalendarEntry, Label } from '../lib/types';

/**
 * Label picker + calendar-block picker shared by the task and note forms.
 *
 * The block is chosen automatically: when the item has a time, the block that
 * covers that time is preselected. The user can override it, or pick
 * «بدون بلوک» to detach the item from any block.
 */
export interface BlockLabelValue {
  labelIds: string[];
  blockId: string | null;
}

const pad = (n: number) => String(n).padStart(2, '0');
const timeOf = (iso: string) => {
  const d = new Date(iso);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

/** The entry whose [start_at, end_at] contains `at`, if any. */
export function coveringBlock(entries: CalendarEntry[], at: string | null | undefined): string | null {
  if (!at) return null;
  const t = new Date(at).getTime();
  if (Number.isNaN(t)) return null;
  const hit = entries.find((entry) => new Date(entry.start_at).getTime() <= t && new Date(entry.end_at).getTime() >= t);
  return hit?.id ?? null;
}

export default function BlockLabelFields({
  at,
  value,
  onChange,
  calendars,
}: {
  /** ISO time of the item — drives the automatic block choice. */
  at?: string | null;
  value: BlockLabelValue;
  onChange: (next: BlockLabelValue) => void;
  calendars?: Calendar[];
}) {
  const { t } = useTranslation();
  const touched = useRef(false);

  const labels = useQuery({ queryKey: ['labels'], queryFn: () => get<Label[]>('/labels') });

  // Blocks around the item's time (falls back to the next two weeks).
  const range = useMemo(() => {
    const base = at ? new Date(at) : new Date();
    const from = new Date(base);
    from.setDate(from.getDate() - 1);
    const to = new Date(base);
    to.setDate(to.getDate() + 14);
    return { from: from.toISOString(), to: to.toISOString() };
  }, [at]);

  const entries = useQuery({
    queryKey: ['blocks', range.from, range.to],
    queryFn: () => get<CalendarEntry[]>(`/calendar/entries?start_date=${range.from}&end_date=${range.to}&limit=100`),
  });

  const blocks = entries.data ?? [];

  // Auto-select the covering block until the user makes an explicit choice.
  useEffect(() => {
    if (touched.current) return;
    const auto = coveringBlock(blocks, at);
    if (auto && auto !== value.blockId) onChange({ ...value, blockId: auto });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [at, blocks.length]);

  const toggleLabel = (id: string) => {
    const next = value.labelIds.includes(id) ? value.labelIds.filter((x) => x !== id) : [...value.labelIds, id];
    onChange({ ...value, labelIds: next });
  };

  const setBlock = (id: string) => {
    touched.current = true;
    onChange({ ...value, blockId: id || null });
  };

  const selectedBlock = blocks.find((b) => b.id === value.blockId);
  const autoDetected = !touched.current && !!value.blockId && value.blockId === coveringBlock(blocks, at);

  return (
    <div className="space-y-3">
      <div>
        <p className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-ink-600">
          <CalendarClock size={13} aria-hidden />
          {t('blocks.field', { defaultValue: 'بلوک تقویم' })}
          {autoDetected && (
            <span className="rounded-full bg-primary-50 px-1.5 py-0.5 text-[10px] text-primary-700 dark:bg-primary-500/15 dark:text-primary-600">
              {t('blocks.auto', { defaultValue: 'خودکار از زمان' })}
            </span>
          )}
        </p>
        <div className="flex gap-2">
          <select
            className="input flex-1"
            value={value.blockId ?? ''}
            onChange={(event) => setBlock(event.target.value)}
            aria-label={t('blocks.field', { defaultValue: 'بلوک تقویم' })}
            data-testid="block-select"
          >
            <option value="">{t('blocks.none', { defaultValue: 'بدون بلوک' })}</option>
            {blocks.map((block) => (
              <option key={block.id} value={block.id}>
                {timeOf(block.start_at)}–{timeOf(block.end_at)} · {block.title}
              </option>
            ))}
          </select>
          {value.blockId && (
            <button
              type="button"
              className="btn-ghost px-2"
              onClick={() => setBlock('')}
              title={t('blocks.detach', { defaultValue: 'خارج کردن از بلوک' })}
              aria-label={t('blocks.detach', { defaultValue: 'خارج کردن از بلوک' })}
              data-testid="block-detach"
            >
              <Link2Off size={15} />
            </button>
          )}
        </div>
        {selectedBlock && (
          <p className="mt-1 text-[11px] text-ink-400">
            {calendars?.find((c) => c.id === selectedBlock.calendar_id)?.name ?? ''} · {timeOf(selectedBlock.start_at)}–
            {timeOf(selectedBlock.end_at)}
          </p>
        )}
      </div>

      <div>
        <p className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-ink-600">
          <Tag size={13} aria-hidden />
          {t('labels.field', { defaultValue: 'لیبل‌ها' })}
        </p>
        <div className="flex flex-wrap gap-1.5">
          {(labels.data ?? []).map((label) => {
            const active = value.labelIds.includes(label.id);
            return (
              <button
                key={label.id}
                type="button"
                onClick={() => toggleLabel(label.id)}
                aria-pressed={active}
                className={`rounded-full border px-2 py-0.5 text-[11px] transition ${
                  active ? 'border-primary-500 bg-primary-50 text-primary-700 dark:bg-primary-500/15 dark:text-primary-600' : 'border-ink-200 text-ink-600 hover:border-ink-300'
                }`}
                style={label.color && active ? { borderColor: label.color, color: label.color } : undefined}
              >
                {label.name}
              </button>
            );
          })}
          {!labels.data?.length && <span className="text-[11px] text-ink-400">{t('labels.empty', { defaultValue: 'لیبلی ثبت نشده' })}</span>}
        </div>
      </div>
    </div>
  );
}
