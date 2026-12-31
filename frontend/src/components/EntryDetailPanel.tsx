import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Clock, ListTodo, MapPin, Pencil, RotateCcw, StickyNote, Trash2 } from 'lucide-react';
import { del, errorMessage, get, patch, post } from '../lib/api';
import { Badge, Drawer, ErrorState, LoadingBlock, Modal, useToast } from './ui';
import EntryFields, { type EntryDraft } from './EntryFields';
import { EventHistory } from './EventHistory';
import { labelColor, solid } from '../lib/color';
import { UNLABELED_COLOR } from '../lib/palette';
import { ENTRY_TONES, entryLabel, fmtDate, fmtDateTime, fmtTime, minutesLabel, toLocalInput } from '../lib/format';
import type { BlockItems, Calendar, CalendarEntry } from '../lib/types';
import { allDayDatesToUtc, allDayUtcToDates } from '../lib/calendar-date';
import { intlLocale } from '../i18n';

/**
 * A block, read in place.
 *
 * This used to be a route (`/calendar/entries/:id`), which meant a click on a
 * chip threw the calendar away and re-fetched the week when you came back. It is
 * a drawer now: the week stays behind it, the block is still one click away, and
 * editing is an explicit action inside the drawer.
 */
export default function EntryDetailPanel({ id, onClose }: { id: string; onClose: () => void }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const { notify } = useToast();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<EntryDraft | null>(null);
  const [error, setError] = useState<string | null>(null);

  const calendars = useQuery({ queryKey: ['calendars'], queryFn: () => get<Calendar[]>('/calendar/calendars') });
  const entry = useQuery({
    queryKey: ['entry', id],
    queryFn: () => get<CalendarEntry>(`/calendar/entries/${id}`),
    enabled: !!id,
  });
  const timeZone = calendars.data?.find((calendar) => calendar.id === entry.data?.calendar_id)?.timezone;
  const displayTimeZone = timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  const items = useQuery({
    queryKey: ['entry-items', id],
    queryFn: () => get<BlockItems>(`/calendar/entries/${id}/items`),
    enabled: !!id,
  });

  const openEdit = () => {
    const data = entry.data;
    if (!data || (data.all_day && !timeZone)) return;
    setError(null);
    const goalDates = data.all_day ? allDayUtcToDates(data.start_at, data.end_at, timeZone!) : null;
    setDraft({
      entry_type: data.entry_type,
      title: data.title,
      description: data.description ?? '',
      start_at: goalDates?.startDate ?? toLocalInput(new Date(data.start_at)),
      end_at: goalDates?.endDate ?? toLocalInput(new Date(data.end_at)),
      all_day: data.all_day,
      location: data.location ?? '',
      label_ids: (data.labels ?? []).map((label) => label.id),
    });
    setEditing(true);
  };

  const update = useMutation({
    mutationFn: () => {
      if (draft?.all_day && !timeZone) throw new Error('The selected calendar timezone is not available yet. Please wait for the calendar to load and try again.');
      const interval = draft
        ? draft.all_day
          ? allDayDatesToUtc(draft.start_at, draft.end_at, timeZone!)
          : { start_at: new Date(draft.start_at).toISOString(), end_at: new Date(draft.end_at).toISOString() }
        : undefined;
      return patch<CalendarEntry>(`/calendar/entries/${id}`, {
        entry_type: draft?.entry_type,
        title: draft?.title,
        // null clears the field; undefined ("not sent") kept the old description
        // and location forever, and all_day was silently dropped on every edit.
        description: draft?.description.trim() ? draft!.description : null,
        start_at: interval?.start_at,
        end_at: interval?.end_at,
        all_day: draft?.all_day ?? false,
        location: draft?.location.trim() ? draft!.location.trim() : null,
        label_ids: draft?.label_ids ?? [],
      });
    },
    onSuccess: () => {
      void queryClient.invalidateQueries();
      setEditing(false);
      notify(t('calendar.savedToast'), 'success');
    },
    onError: (err) => setError(errorMessage(err)),
  });

  // C-010 — undo the last change to this block (the server restores the
  // previous state from schedule_history and records the undo itself).
  const undo = useMutation({
    mutationFn: () => post<CalendarEntry>(`/calendar/entries/${id}/undo`, {}),
    onSuccess: () => {
      void queryClient.invalidateQueries();
      notify(t('calendar.undoToast'), 'success');
    },
    onError: (err) => notify(errorMessage(err), 'error'),
  });

  const remove = useMutation({
    mutationFn: () => del(`/calendar/entries/${id}`),
    onSuccess: () => {
      void queryClient.invalidateQueries();
      notify(t('calendar.deletedToast'), 'info');
      onClose();
    },
    onError: (err) => notify(errorMessage(err), 'error'),
  });

  const data = entry.data;
  const colour = labelColor(data?.labels) ?? UNLABELED_COLOR;
  const tasks = items.data?.tasks ?? [];
  const notes = items.data?.notes ?? [];

  return (
    <Drawer open onClose={onClose} title={data?.title ?? t('calendar.editBlock')}>
      <div data-testid="entry-detail" className="space-y-4">
        {entry.isLoading ? (
          <LoadingBlock />
        ) : entry.isError ? (
          <ErrorState message={errorMessage(entry.error)} onRetry={() => void entry.refetch()} />
        ) : data ? (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone={ENTRY_TONES[data.entry_type]}>{entryLabel(data.entry_type)}</Badge>
              <Badge tone="ink">{data.origin === 'user' ? t('calendar.manual') : t('calendar.planner')}</Badge>
              {data.all_day && <Badge tone="amber">{t('common.goal')}</Badge>}
              {data.source_entity_type && (
                <Badge tone="violet">{t('calendar.fromSource', { source: data.source_entity_type })}</Badge>
              )}
            </div>

            <div className="flex flex-wrap gap-2">
              <button className="btn-soft" onClick={openEdit} disabled={data.all_day && !timeZone} type="button" data-testid="entry-edit">
                <Pencil size={15} /> {t('entryDetail.edit')}
              </button>
              <button
                className="btn-ghost"
                onClick={() => undo.mutate()}
                disabled={undo.isPending}
                type="button"
                data-testid="entry-undo"
              >
                <RotateCcw size={15} /> {t('entryDetail.undo')}
              </button>
              <button
                className="btn-danger"
                onClick={() => {
                  if (window.confirm(t('calendar.deleteConfirm'))) remove.mutate();
                }}
                disabled={remove.isPending}
                type="button"
                data-testid="entry-delete"
              >
                <Trash2 size={15} /> {t('common.delete')}
              </button>
            </div>

            <dl className="grid gap-3 sm:grid-cols-2">
              <div>
                <dt className="text-[11px] font-medium text-ink-500">{t('entryDetail.time')}</dt>
                <dd className="mt-0.5 flex items-center gap-1.5 text-sm text-ink-800" dir="ltr">
                  <Clock size={14} className="text-ink-400" aria-hidden />
                  {/* A block that spans days must say so: "11:30–12:30" on a
                      9→15 December block hides the week it covers. */}
                  {data.all_day
                    ? `${new Intl.DateTimeFormat(intlLocale(), { timeZone: displayTimeZone, dateStyle: 'medium' }).format(new Date(data.start_at))} → ${new Intl.DateTimeFormat(intlLocale(), { timeZone, dateStyle: 'medium' }).format(new Date(new Date(data.end_at).getTime() - 1))}`
                    : new Date(data.start_at).toDateString() === new Date(data.end_at).toDateString()
                      ? `${fmtDate(data.start_at)} · ${fmtTime(data.start_at)}–${fmtTime(data.end_at)}`
                      : `${fmtDateTime(data.start_at)} → ${fmtDateTime(data.end_at)}`}
                </dd>
              </div>
              <div>
                <dt className="text-[11px] font-medium text-ink-500">{t('entryDetail.location')}</dt>
                <dd className="mt-0.5 flex items-center gap-1.5 text-sm text-ink-800">
                  <MapPin size={14} className="text-ink-400" aria-hidden />
                  {data.location || '—'}
                </dd>
              </div>
            </dl>

            <div>
              <h3 className="text-[11px] font-medium text-ink-500">{t('entryDetail.description')}</h3>
              <p className="mt-1 whitespace-pre-wrap text-sm leading-6 text-ink-700">{data.description || '—'}</p>
            </div>

            <EventHistory entryId={data.id} />

            <div>
              <h3 className="text-[11px] font-medium text-ink-500">{t('entryDetail.labels')}</h3>
              <div className="mt-1 flex flex-wrap gap-1.5" data-testid="entry-labels">
                {(data.labels ?? []).length ? (
                  data.labels.map((label) => (
                    <span
                      key={label.id}
                      className="inline-flex items-center gap-1 rounded-full border border-ink-200 px-2 py-0.5 text-[11px] text-ink-600 dark:border-white/20 dark:text-ink-600"
                    >
                      {label.color && (
                        <span
                          className="h-2 w-2 rounded-full"
                          style={{ backgroundColor: solid(label.color) ?? undefined }}
                          aria-hidden
                        />
                      )}
                      {label.name}
                    </span>
                  ))
                ) : (
                  <span className="text-xs text-ink-400">{t('entryDetail.noLabels')}</span>
                )}
              </div>
            </div>

            <section
              className="rounded-xl border border-ink-100 p-3"
              style={{ borderInlineStartWidth: 3, borderInlineStartStyle: 'solid', borderInlineStartColor: solid(colour) ?? undefined }}
              data-testid="entry-attached"
            >
              <h3 className="mb-2 text-xs font-semibold text-ink-600">{t('entryDetail.attached')}</h3>

              <h4 className="mb-1 flex items-center gap-1.5 text-xs font-medium text-ink-600">
                <ListTodo size={14} aria-hidden /> {t('entryDetail.tasks')}
                <span className="text-ink-400">({tasks.length})</span>
              </h4>
              {items.isLoading ? (
                <p className="text-xs text-ink-400">…</p>
              ) : tasks.length ? (
                <ul className="space-y-1" data-testid="entry-attached-tasks">
                  {tasks.map((task) => (
                    <li key={task.id} className="flex items-baseline justify-between gap-2 text-sm">
                      <span className="min-w-0 truncate text-ink-800">{task.title}</span>
                      <span className="shrink-0 text-[10px] text-ink-400">
                        {task.estimated_duration_minutes ? minutesLabel(task.estimated_duration_minutes) : task.status}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-xs text-ink-400">{t('entryDetail.noTasks')}</p>
              )}

              <h4 className="mb-1 mt-3 flex items-center gap-1.5 text-xs font-medium text-ink-600">
                <StickyNote size={14} aria-hidden /> {t('entryDetail.notes')}
                <span className="text-ink-400">({notes.length})</span>
              </h4>
              {items.isLoading ? (
                <p className="text-xs text-ink-400">…</p>
              ) : notes.length ? (
                <ul className="space-y-1" data-testid="entry-attached-notes">
                  {notes.map((note) => (
                    <li key={note.id} className="text-sm text-ink-800">
                      <span className="line-clamp-2">{note.title || t('notes.noTitle')}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-xs text-ink-400">{t('entryDetail.noNotes')}</p>
              )}

              {!tasks.length && !notes.length && !items.isLoading && (
                <p className="mt-2 text-[11px] leading-5 text-ink-400">{t('entryDetail.noItemsHint')}</p>
              )}
            </section>
          </>
        ) : null}
      </div>

      <Modal
        open={editing}
        onClose={() => setEditing(false)}
        title={t('calendar.editBlock')}
        footer={
          <>
            <button className="btn-ghost" onClick={() => setEditing(false)} type="button">
              {t('common.cancel')}
            </button>
            <button
              className="btn-primary"
              onClick={() => update.mutate()}
              disabled={!draft?.title || update.isPending || (draft.all_day && !timeZone)}
              type="button"
              data-testid="entry-save"
            >
              {t('common.save')}
            </button>
          </>
        }
      >
        {draft && (
          <div className="space-y-3">
            <EntryFields value={draft} autoFocus showAllDay timeZone={timeZone} onChange={setDraft} />
            <p className="rounded-xl bg-amber-50 p-3 text-[11px] leading-5 text-amber-800 dark:bg-amber-500/10 dark:text-amber-200">
              {t('calendar.moveHint')}
            </p>
            {error && <p className="text-xs text-red-600" role="alert">{error}</p>}
          </div>
        )}
      </Modal>
    </Drawer>
  );
}