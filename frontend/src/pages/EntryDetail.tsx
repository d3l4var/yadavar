import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { ArrowRight, Clock, MapPin, Pencil, StickyNote, ListTodo, Trash2 } from 'lucide-react';
import { del, errorMessage, get, patch } from '../lib/api';
import {
  Badge,
  EmptyState,
  ErrorState,
  LoadingBlock,
  Modal,
  PageHeader,
  useToast,
} from '../components/ui';
import EntryFields, { type EntryDraft } from '../components/EntryFields';
import { labelColor, solid } from '../lib/color';
import { ENTRY_TONES, entryLabel, fmtDate, fmtDateTime, fmtTime, minutesLabel, toLocalInput } from '../lib/format';
import type { BlockItems, CalendarEntry } from '../lib/types';

/**
 * A block's own page — the place to *read* it.
 *
 * The calendar chip used to open the edit form directly, which made reading a
 * block impossible: every glance started in a form. This page shows what the
 * block is, what sits inside it (tasks and notes attached by time or by hand),
 * and offers editing as an explicit action.
 */
export default function EntryDetailPage() {
  const { id = '' } = useParams();
  const { t } = useTranslation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { notify } = useToast();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<EntryDraft | null>(null);
  const [error, setError] = useState<string | null>(null);

  const entry = useQuery({
    queryKey: ['entry', id],
    queryFn: () => get<CalendarEntry>(`/calendar/entries/${id}`),
    enabled: !!id,
  });
  const items = useQuery({
    queryKey: ['entry-items', id],
    queryFn: () => get<BlockItems>(`/calendar/entries/${id}/items`),
    enabled: !!id,
  });

  const openEdit = () => {
    const data = entry.data;
    if (!data) return;
    setError(null);
    setDraft({
      entry_type: data.entry_type,
      title: data.title,
      description: data.description ?? '',
      start_at: toLocalInput(new Date(data.start_at)),
      end_at: toLocalInput(new Date(data.end_at)),
      all_day: data.all_day,
      location: data.location ?? '',
      label_ids: (data.labels ?? []).map((label) => label.id),
    });
    setEditing(true);
  };

  const update = useMutation({
    mutationFn: () =>
      patch<CalendarEntry>(`/calendar/entries/${id}`, {
        entry_type: draft?.entry_type,
        title: draft?.title,
        description: draft?.description || undefined,
        start_at: draft ? new Date(draft.start_at).toISOString() : undefined,
        end_at: draft ? new Date(draft.end_at).toISOString() : undefined,
        location: draft?.location || undefined,
        label_ids: draft?.label_ids ?? [],
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries();
      setEditing(false);
      notify(t('calendar.savedToast'), 'success');
    },
    onError: (err) => setError(errorMessage(err)),
  });

  const remove = useMutation({
    mutationFn: () => del(`/calendar/entries/${id}`),
    onSuccess: () => {
      void queryClient.invalidateQueries();
      notify(t('calendar.deletedToast'), 'info');
      navigate('/calendar');
    },
    onError: (err) => notify(errorMessage(err), 'error'),
  });

  const back = (
    <button className="btn-ghost text-xs" onClick={() => navigate('/calendar')} type="button" data-testid="entry-back">
      <ArrowRight size={15} /> {t('entryDetail.back')}
    </button>
  );

  if (entry.isLoading) return <LoadingBlock />;
  if (entry.isError) {
    return (
      <div>
        <div className="mb-3">{back}</div>
        <ErrorState message={errorMessage(entry.error)} onRetry={() => void entry.refetch()} />
      </div>
    );
  }
  const data = entry.data;
  if (!data) return <EmptyState title={t('entryDetail.notFound')} />;

  const colour = labelColor(data.labels);
  const tasks = items.data?.tasks ?? [];
  const notes = items.data?.notes ?? [];

  return (
    <div data-testid="entry-detail">
      <div className="mb-3">{back}</div>
      <PageHeader
        title={data.title}
        subtitle={fmtDateTime(data.start_at)}
        actions={
          <div className="flex flex-wrap gap-2">
            <button className="btn-soft" onClick={openEdit} type="button" data-testid="entry-edit">
              <Pencil size={15} /> {t('entryDetail.edit')}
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
        }
      />

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
        <section className="card space-y-4 p-5">
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={ENTRY_TONES[data.entry_type]}>{entryLabel(data.entry_type)}</Badge>
            <Badge tone="ink">{data.origin === 'user' ? t('calendar.manual') : t('calendar.planner')}</Badge>
            {data.all_day && <Badge tone="amber">{t('calendar.allDay')}</Badge>}
            {data.source_entity_type && (
              <Badge tone="violet">{t('calendar.fromSource', { source: data.source_entity_type })}</Badge>
            )}
          </div>

          <dl className="grid gap-3 sm:grid-cols-2">
            <div>
              <dt className="text-[11px] font-medium text-ink-500">{t('entryDetail.time')}</dt>
              <dd className="mt-0.5 flex items-center gap-1.5 text-sm text-ink-800" dir="ltr">
                <Clock size={14} className="text-ink-400" aria-hidden />
                {fmtDate(data.start_at)} · {fmtTime(data.start_at)}–{fmtTime(data.end_at)}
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
            <h2 className="text-[11px] font-medium text-ink-500">{t('entryDetail.description')}</h2>
            <p className="mt-1 whitespace-pre-wrap text-sm leading-6 text-ink-700">
              {data.description || '—'}
            </p>
          </div>

          <div>
            <h2 className="text-[11px] font-medium text-ink-500">{t('entryDetail.labels')}</h2>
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
        </section>

        <aside className="space-y-4">
          <section
            className="card p-5"
            style={
              colour
                ? { borderInlineStartWidth: 3, borderInlineStartStyle: 'solid', borderInlineStartColor: solid(colour) ?? undefined }
                : undefined
            }
            data-testid="entry-attached"
          >
            <h2 className="section-title mb-3">{t('entryDetail.attached')}</h2>

            <h3 className="mb-1 flex items-center gap-1.5 text-xs font-semibold text-ink-600">
              <ListTodo size={14} aria-hidden /> {t('entryDetail.tasks')}
              <span className="text-ink-400">({tasks.length})</span>
            </h3>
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

            <h3 className="mb-1 mt-4 flex items-center gap-1.5 text-xs font-semibold text-ink-600">
              <StickyNote size={14} aria-hidden /> {t('entryDetail.notes')}
              <span className="text-ink-400">({notes.length})</span>
            </h3>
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
              <p className="mt-3 text-[11px] leading-5 text-ink-400">{t('entryDetail.noItemsHint')}</p>
            )}
          </section>
        </aside>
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
              disabled={!draft?.title || update.isPending}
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
            <EntryFields value={draft} autoFocus onChange={setDraft} />
            <p className="rounded-xl bg-amber-50 p-3 text-[11px] leading-5 text-amber-800 dark:bg-amber-500/10 dark:text-amber-200">
              {t('calendar.moveHint')}
            </p>
            {error && <p className="text-xs text-red-600" role="alert">{error}</p>}
          </div>
        )}
      </Modal>
    </div>
  );
}
