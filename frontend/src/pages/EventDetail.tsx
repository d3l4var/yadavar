import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { ArrowRight, Check, Clock, MapPin, Pencil, Trash2, Users, X } from 'lucide-react';
import { del, errorMessage, get, patch, post } from '../lib/api';
import {
  Badge,
  EmptyState,
  ErrorState,
  LoadingBlock,
  Modal,
  PageHeader,
  useToast,
} from '../components/ui';
import EventFields, { type EventDraft } from '../components/EventFields';
import { labelColor, solid } from '../lib/color';
import { eventStatusLabel, fmtDate, fmtDateTime, fmtTime, toLocalInput } from '../lib/format';
import type { Event } from '../lib/types';

/**
 * An event's own page — the same shape as a block's page: read first, then edit.
 *
 * It also shows what the list cannot: attendees, and the preparation/follow-up
 * templates the event carries.
 */
export default function EventDetailPage() {
  const { id = '' } = useParams();
  const { t } = useTranslation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { notify } = useToast();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<EventDraft | null>(null);
  const [error, setError] = useState<string | null>(null);

  const event = useQuery({
    queryKey: ['event', id],
    queryFn: () => get<Event>(`/events/${id}`),
    enabled: !!id,
  });

  const openEdit = () => {
    const data = event.data;
    if (!data) return;
    setError(null);
    setDraft({
      title: data.title,
      event_type: data.event_type ?? 'MEETING',
      commitment_status: data.commitment_status ?? 'TENTATIVE',
      start_at: data.start_at ? toLocalInput(new Date(data.start_at)) : '',
      end_at: data.end_at ? toLocalInput(new Date(data.end_at)) : '',
      location: data.location ?? '',
      description: data.description ?? '',
      label_ids: (data.labels ?? []).map((label) => label.id),
    });
    setEditing(true);
  };

  const update = useMutation({
    mutationFn: () =>
      patch<Event>(`/events/${id}`, {
        title: draft?.title,
        event_type: draft?.event_type,
        commitment_status: draft?.commitment_status,
        ...(draft?.start_at ? { start_at: new Date(draft.start_at).toISOString() } : {}),
        ...(draft?.end_at ? { end_at: new Date(draft.end_at).toISOString() } : {}),
        location: draft?.location || undefined,
        description: draft?.description || undefined,
        label_ids: draft?.label_ids ?? [],
        // An explicit edit is allowed to move a confirmed event back to tentative.
        requires_confirmation: true,
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries();
      setEditing(false);
      notify(t('events.savedToast', { defaultValue: 'رویداد ویرایش شد.' }), 'success');
    },
    onError: (err) => setError(errorMessage(err)),
  });

  const remove = useMutation({
    mutationFn: () => del(`/events/${id}`),
    onSuccess: () => {
      void queryClient.invalidateQueries();
      notify(t('events.deletedToast', { defaultValue: 'رویداد حذف شد.' }), 'info');
      navigate('/events');
    },
    onError: (err) => notify(errorMessage(err), 'error'),
  });

  const confirm = useMutation({
    mutationFn: () => post<Event>(`/events/${id}/confirm`, {}),
    onSuccess: () => {
      void queryClient.invalidateQueries();
      notify(t('events.confirmedToast'), 'success');
    },
    onError: (err) => notify(errorMessage(err), 'error'),
  });

  const cancel = useMutation({
    mutationFn: () => post<Event>(`/events/${id}/cancel`, {}),
    onSuccess: () => {
      void queryClient.invalidateQueries();
      notify(t('events.canceledToast'), 'info');
    },
    onError: (err) => notify(errorMessage(err), 'error'),
  });

  const back = (
    <button className="btn-ghost text-xs" onClick={() => navigate('/events')} type="button" data-testid="event-back">
      <ArrowRight size={15} /> {t('eventDetail.back')}
    </button>
  );

  if (event.isLoading) return <LoadingBlock />;
  if (event.isError) {
    return (
      <div>
        <div className="mb-3">{back}</div>
        <ErrorState message={errorMessage(event.error)} onRetry={() => void event.refetch()} />
      </div>
    );
  }
  const data = event.data;
  if (!data) return <EmptyState title={t('eventDetail.notFound')} />;

  const colour = labelColor(data.labels);
  const preparations = data.event_preparations ?? [];
  const followups = data.event_followups ?? [];
  const attendees = data.event_attendees ?? [];
  const isCanceled = data.status === 'CANCELED';

  return (
    <div data-testid="event-detail">
      <div className="mb-3">{back}</div>
      <PageHeader
        title={data.title}
        subtitle={data.start_at ? fmtDateTime(data.start_at) : '—'}
        actions={
          <div className="flex flex-wrap gap-2">
            {!isCanceled && data.commitment_status !== 'CONFIRMED' && (
              <button className="btn-soft" onClick={() => confirm.mutate()} type="button" data-testid="event-confirm">
                <Check size={15} /> {t('events.approve')}
              </button>
            )}
            {!isCanceled && (
              <button className="btn-ghost" onClick={() => cancel.mutate()} type="button" data-testid="event-cancel">
                <X size={15} /> {t('events.cancelBtn')}
              </button>
            )}
            <button className="btn-soft" onClick={openEdit} type="button" data-testid="event-edit-page">
              <Pencil size={15} /> {t('entryDetail.edit')}
            </button>
            <button
              className="btn-danger"
              onClick={() => {
                if (window.confirm(t('events.deleteConfirm', { defaultValue: 'این رویداد حذف شود؟' }))) remove.mutate();
              }}
              disabled={remove.isPending}
              type="button"
              data-testid="event-delete"
            >
              <Trash2 size={15} /> {t('common.delete')}
            </button>
          </div>
        }
      />

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
        <section className="card space-y-4 p-5">
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone="ink">{data.event_type}</Badge>
            <Badge tone={data.commitment_status === 'CONFIRMED' ? 'green' : 'amber'}>
              {data.commitment_status === 'CONFIRMED' ? t('events.confirmed') : t('events.tentative')}
            </Badge>
            <Badge tone={isCanceled ? 'red' : 'brand'}>{eventStatusLabel(data.status) || data.status}</Badge>
          </div>

          <dl className="grid gap-3 sm:grid-cols-2">
            <div>
              <dt className="text-[11px] font-medium text-ink-500">{t('entryDetail.time')}</dt>
              <dd className="mt-0.5 flex items-center gap-1.5 text-sm text-ink-800" dir="ltr">
                <Clock size={14} className="text-ink-400" aria-hidden />
                {data.start_at ? `${fmtDate(data.start_at)} · ${fmtTime(data.start_at)}` : '—'}
                {data.end_at ? `–${fmtTime(data.end_at)}` : ''}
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
            <p className="mt-1 whitespace-pre-wrap text-sm leading-6 text-ink-700">{data.description || '—'}</p>
          </div>

          <div>
            <h2 className="text-[11px] font-medium text-ink-500">{t('entryDetail.labels')}</h2>
            <div className="mt-1 flex flex-wrap gap-1.5" data-testid="event-labels">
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
            data-testid="event-people"
          >
            <h2 className="section-title mb-2 flex items-center gap-1.5">
              <Users size={15} aria-hidden /> {t('eventDetail.attendees')}
              <span className="text-ink-400">({attendees.length})</span>
            </h2>
            {attendees.length ? (
              <ul className="space-y-1 text-sm text-ink-800">
                {attendees.map((attendee, index) => (
                  <li key={attendee.id ?? `${attendee.name}-${index}`} className="flex items-baseline justify-between gap-2">
                    <span className="min-w-0 truncate">{attendee.name}</span>
                    <span className="shrink-0 text-[10px] text-ink-400">{attendee.status ?? '—'}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-xs text-ink-400">{t('eventDetail.noAttendees')}</p>
            )}

            {(preparations.length > 0 || followups.length > 0) && (
              <div className="mt-4 space-y-2 border-t border-ink-100 pt-3">
                {preparations.length > 0 && (
                  <p className="text-[11px] text-ink-500">
                    {t('eventDetail.preparations')}: {preparations.map((item) => item.template_type).join(' · ')}
                  </p>
                )}
                {followups.length > 0 && (
                  <p className="text-[11px] text-ink-500">
                    {t('eventDetail.followups')}: {followups.map((item) => item.template_type).join(' · ')}
                  </p>
                )}
              </div>
            )}
          </section>
        </aside>
      </div>

      <Modal
        open={editing}
        onClose={() => setEditing(false)}
        title={t('events.editTitle', { defaultValue: 'ویرایش رویداد' })}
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
              data-testid="event-save"
            >
              {t('common.save')}
            </button>
          </>
        }
      >
        {draft && (
          <div className="space-y-3">
            <EventFields value={draft} autoFocus onChange={setDraft} />
            {error && <p className="text-xs text-red-600" role="alert">{error}</p>}
          </div>
        )}
      </Modal>
    </div>
  );
}