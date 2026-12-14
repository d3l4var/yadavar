import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { History } from 'lucide-react';
import { get } from '../lib/api';

/**
 * What happened to this event.
 *
 * `schedule_history` records every change with its previous and new state, the origin
 * (user, planner, agent) and the change set that caused it — and nothing showed it. When
 * an event moves and the user did not move it, this is the only place the answer exists.
 *
 * Previous and new state are shown as the two facts that matter — when it was and what it
 * was called — rather than as raw JSON. The rest of the payload is available in the API
 * for anyone who needs it; a wall of JSON in a side panel is not an explanation.
 */

interface HistoryRow {
  id: string;
  action: string;
  origin: string;
  created_at: string;
  previous_state: { title?: string; start_at?: string } | null;
  new_state: { title?: string; start_at?: string } | null;
}

const fmt = (value?: string) => {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? '—'
    : date.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
};

export function EventHistory({ entryId }: { entryId: string }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);

  const history = useQuery({
    queryKey: ['entry-history', entryId],
    enabled: open,
    queryFn: () => get<HistoryRow[]>(`/calendar/entries/${entryId}/history`),
  });

  const rows = history.data ?? [];

  return (
    <div className="border-t border-ink-100 pt-3" data-testid="event-history">
      <button
        type="button"
        className="flex items-center gap-1.5 text-[11px] text-ink-500 hover:text-ink-700"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        data-testid="event-history-toggle"
      >
        <History size={12} aria-hidden />
        {open ? t('entryDetail.historyHide') : t('entryDetail.historyShow')}
      </button>

      {open && (
        <div className="mt-2">
          {history.isLoading ? (
            <p className="text-[11px] text-ink-400">{t('common.loading')}</p>
          ) : rows.length === 0 ? (
            <p className="text-[11px] text-ink-400" data-testid="event-history-empty">
              {t('entryDetail.historyEmpty')}
            </p>
          ) : (
            <ul className="space-y-1.5">
              {rows.map((row) => (
                <li key={row.id} className="rounded-lg bg-ink-50 p-2 text-[10px]" data-testid="event-history-row">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-ink-700">{t(`entryDetail.action.${row.action}`, row.action)}</span>
                    <span className="text-ink-400" dir="ltr">
                      {fmt(row.created_at)}
                    </span>
                  </div>
                  <p className="mt-0.5 text-ink-500">
                    {t('entryDetail.historyBy', { origin: t(`entryDetail.origin.${row.origin}`, row.origin) })}
                  </p>
                  {row.previous_state?.start_at || row.new_state?.start_at ? (
                    <p className="mt-0.5 text-ink-600" dir="ltr">
                      {fmt(row.previous_state?.start_at)} → {fmt(row.new_state?.start_at)}
                    </p>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
