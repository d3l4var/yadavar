import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { CalendarPlus, Check, Plus, Sparkles, X } from 'lucide-react';
import { errorMessage, get, patch, post, qs } from '../lib/api';
import {
  Badge,
  EmptyState,
  ErrorState,
  Field,
  LoadingBlock,
  Modal,
  PageHeader,
  useToast,
} from '../components/ui';
import { decisionLabel, eventStatusLabel, fmtDateTime, originLabel, toLocalInput } from '../lib/format';
import EventFields, { type EventDraft } from '../components/EventFields';
import EventDetailPanel from '../components/EventDetailPanel';
import { UNLABELED_EVENT_COLOR } from '../lib/palette';
import { edgeTint, labelColor } from '../lib/color';
import { SuggestionList } from '../components/discovery/SuggestionList';
import { currentLang } from '../i18n';
import type { Calendar, Event, EventStatus, SuggestedEvent } from '../lib/types';

export default function Events() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const { notify } = useToast();
  const [createOpen, setCreateOpen] = useState(false);
  const [statusFilter, setStatusFilter] = useState('');
  const [form, setForm] = useState<EventDraft>({
    title: '',
    event_type: 'MEETING',
    commitment_status: 'TENTATIVE',
    start_at: toLocalInput(new Date()),
    end_at: toLocalInput(new Date(Date.now() + 60 * 60 * 1000)),
    location: '',
    description: '',
    label_ids: [],
  });
  const [editing, setEditing] = useState<Event | null>(null);
  const [editForm, setEditForm] = useState<EventDraft>({
    title: '',
    event_type: 'MEETING',
    commitment_status: 'TENTATIVE',
    start_at: '',
    end_at: '',
    location: '',
    description: '',
    label_ids: [],
  });
  const [addToCalendar, setAddToCalendar] = useState<Event | null>(null);
  // The event drawer: the list stays behind it.
  const [detailId, setDetailId] = useState<string | null>(null);
  const [calendarId, setCalendarId] = useState('');

  const listSeparator = () => (currentLang() === 'en' ? ', ' : '، ');

  const events = useQuery({
    queryKey: ['events', statusFilter],
    queryFn: () => get<Event[]>(`/events${qs({ status: statusFilter, limit: 100 })}`),
  });
  const calendars = useQuery({ queryKey: ['calendars'], queryFn: () => get<Calendar[]>('/calendar/calendars') });

  const invalidate = () => queryClient.invalidateQueries();

  const create = useMutation({
    mutationFn: () =>
      post<Event>('/events', {
        title: form.title,
        event_type: form.event_type,
        origin: 'PERSONAL',
        commitment_status: form.commitment_status,
        start_at: new Date(form.start_at).toISOString(),
        end_at: new Date(form.end_at).toISOString(),
        location: form.location || undefined,
        description: form.description || undefined,
        label_ids: form.label_ids.length ? form.label_ids : undefined,
      }),
    onSuccess: () => {
      void invalidate();
      setCreateOpen(false);
      setForm({ ...form, title: '', location: '', description: '', label_ids: [] });
      notify(t('events.createdToast'), 'success');
    },
    onError: (error) => notify(errorMessage(error), 'error'),
  });

  const openEdit = (event: Event) => {
    setEditing(event);
    setEditForm({
      title: event.title,
      event_type: event.event_type ?? 'MEETING',
      commitment_status: event.commitment_status ?? 'TENTATIVE',
      start_at: event.start_at ? toLocalInput(new Date(event.start_at)) : '',
      end_at: event.end_at ? toLocalInput(new Date(event.end_at)) : '',
      location: event.location ?? '',
      description: event.description ?? '',
      label_ids: (event.labels ?? []).map((label) => label.id),
    });
  };

  const update = useMutation({
    mutationFn: () =>
      patch<Event>(`/events/${editing?.id}`, {
        title: editForm.title,
        event_type: editForm.event_type,
        commitment_status: editForm.commitment_status,
        ...(editForm.start_at ? { start_at: new Date(editForm.start_at).toISOString() } : {}),
        ...(editForm.end_at ? { end_at: new Date(editForm.end_at).toISOString() } : {}),
        location: editForm.location || undefined,
        description: editForm.description || undefined,
        label_ids: editForm.label_ids,
        // The user edited the event explicitly, so the confirmed→tentative guard
        // may proceed.
        requires_confirmation: true,
      }),
    onSuccess: () => {
      void invalidate();
      setEditing(null);
      notify(t('events.savedToast', { defaultValue: 'رویداد ویرایش شد.' }), 'success');
    },
    onError: (error) => notify(errorMessage(error), 'error'),
  });

  const confirm = useMutation({
    mutationFn: (id: string) => post<Event>(`/events/${id}/confirm`, {}),
    onSuccess: () => {
      void invalidate();
      notify(t('events.confirmedToast'), 'success');
    },
    onError: (error) => notify(errorMessage(error), 'error'),
  });

  const cancel = useMutation({
    mutationFn: (id: string) => post<Event>(`/events/${id}/cancel`, {}),
    onSuccess: () => {
      void invalidate();
      notify(t('events.canceledToast'), 'info');
    },
    onError: (error) => notify(errorMessage(error), 'error'),
  });

  const add = useMutation({
    mutationFn: () => post(`/events/${addToCalendar?.id}/add-to-calendar`, { calendar_id: calendarId }),
    onSuccess: () => {
      void invalidate();
      setAddToCalendar(null);
      notify(t('events.addedToCalendarToast'), 'success');
    },
    onError: (error) => notify(errorMessage(error), 'error'),
  });

  const decide = useMutation({
    mutationFn: ({ id, action }: { id: string; action: 'accept' | 'reject' | 'save-for-later' }) =>
      post(`/events/suggested/${id}/${action}`, {}),
    onSuccess: () => {
      void invalidate();
      notify(t('events.decidedToast'), 'success');
    },
    onError: (error) => notify(errorMessage(error), 'error'),
  });

  const openAddToCalendar = (event: Event) => {
    setCalendarId(calendars.data?.[0]?.id ?? '');
    setAddToCalendar(event);
  };

  const eventList = events.data ?? [];

  return (
    <div>
      <PageHeader
        title={t('events.title')}
        subtitle={t('events.subtitle')}
        actions={
          <button className="btn-primary" onClick={() => setCreateOpen(true)} type="button">
            <Plus size={16} /> {t('events.newEvent')}
          </button>
        }
      />

      <section className="card mb-5 p-5">
        <div className="mb-3 flex items-center gap-2">
          <Sparkles size={17} className="text-primary-600" />
          <h2 className="section-title">{t('events.discovery')}</h2>
          <Badge tone="brand">{t('events.onlyFree')}</Badge>
        </div>
        <SuggestionList />
      </section>

      <div className="mb-4 flex flex-wrap gap-2">
        <select className="input max-w-[200px]" value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)} aria-label={t('events.filterStatus')}>
          <option value="">{t('events.allStatuses')}</option>
          {(['TENTATIVE', 'CONFIRMED', 'CANCELED', 'COMPLETED'] as EventStatus[]).map((value) => (
            <option key={value} value={value}>
              {eventStatusLabel(value)}
            </option>
          ))}
        </select>
      </div>

      {events.isLoading ? (
        <LoadingBlock />
      ) : events.isError ? (
        <ErrorState message={errorMessage(events.error)} onRetry={() => void events.refetch()} />
      ) : eventList.length ? (
        <ul className="space-y-2">
          {eventList.map((event) => (
            <li
              key={event.id}
              className="card flex flex-wrap items-center gap-3 p-3"
              // The event's own colour marks the row, the same way a block's
              // label colour marks its chip.
              style={edgeTint(labelColor(event.labels) ?? UNLABELED_EVENT_COLOR)}
            >
              <div className="min-w-0 flex-1">
                <button
                  type="button"
                  onClick={() => setDetailId(event.id)}
                  className="block max-w-full truncate text-end text-sm font-medium hover:text-primary-700"
                  title={t('eventDetail.open', { defaultValue: 'باز کردن رویداد' })}
                  data-testid={`event-open-${event.id}`}
                >
                  {event.title}
                </button>
                <p className="text-[11px] text-ink-400">
                  {fmtDateTime(event.start_at)} · {t(`events.types.${event.event_type}`, { defaultValue: event.event_type })} ·{' '}
                  {event.location ?? '—'}
                </p>
                {!!event.labels?.length && (
                  <p className="mt-1 flex flex-wrap gap-1">
                    {event.labels.map((label) => (
                      <span
                        key={label.id}
                        className="inline-flex items-center gap-1 rounded-full border border-ink-200 px-1.5 text-[10px] text-ink-600 dark:border-white/20 dark:text-ink-600"
                      >
                        {label.color && (
                          <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: label.color }} aria-hidden />
                        )}
                        {label.name}
                      </span>
                    ))}
                  </p>
                )}
              </div>
              <Badge tone={event.commitment_status === 'CONFIRMED' ? 'green' : 'amber'}>
                {event.commitment_status === 'CONFIRMED' ? t('events.confirmed') : t('events.tentative')}
              </Badge>
              <Badge tone="ink">{originLabel(event.origin) || event.origin}</Badge>
              <Badge tone={event.status === 'CANCELED' ? 'red' : 'brand'}>{eventStatusLabel(event.status) || event.status}</Badge>
              {event.status !== 'CANCELED' && (
                <div className="flex flex-wrap gap-1">
                  {event.commitment_status !== 'CONFIRMED' && (
                    <button className="btn-soft px-2 py-1 text-xs" onClick={() => confirm.mutate(event.id)} type="button">
                      {t('events.approve')}
                    </button>
                  )}
                  {!event.calendar_entry_id && event.start_at && (
                    <button className="btn-soft px-2 py-1 text-xs" onClick={() => openAddToCalendar(event)} type="button">
                      <CalendarPlus size={13} /> {t('events.calendarBtn')}
                    </button>
                  )}
                  <button className="btn-ghost px-2 py-1 text-xs" onClick={() => openEdit(event)} type="button">
                    {t('common.edit', { defaultValue: 'ویرایش' })}
                  </button>
                  <button className="btn-ghost px-2 py-1 text-xs" onClick={() => cancel.mutate(event.id)} type="button">
                    {t('events.cancelBtn')}
                  </button>
                </div>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <EmptyState title={t('events.noEvents')} hint={t('events.noEventsHint')} />
      )}

      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title={t('events.newEventTitle')}
        footer={
          <>
            <button className="btn-ghost" onClick={() => setCreateOpen(false)} type="button">
              {t('common.cancel')}
            </button>
            <button className="btn-primary" onClick={() => create.mutate()} disabled={!form.title || create.isPending} type="button">
              {t('common.submit')}
            </button>
          </>
        }
      >
        <EventFields
          value={form}
          autoFocus
          onChange={setForm}
          hint={t('events.eventHint')}
        />
      </Modal>

      <Modal
        open={!!editing}
        onClose={() => setEditing(null)}
        title={t('events.editTitle', { defaultValue: 'ویرایش رویداد' })}
        footer={
          <>
            <button className="btn-ghost" onClick={() => setEditing(null)} type="button">
              {t('common.cancel')}
            </button>
            <button
              className="btn-primary"
              onClick={() => update.mutate()}
              disabled={!editForm.title || update.isPending}
              type="button"
            >
              {t('common.save')}
            </button>
          </>
        }
      >
        <EventFields value={editForm} autoFocus onChange={setEditForm} />
      </Modal>

      <Modal
        open={!!addToCalendar}
        onClose={() => setAddToCalendar(null)}
        title={t('events.addToCalendar')}
        footer={
          <>
            <button className="btn-ghost" onClick={() => setAddToCalendar(null)} type="button">
              {t('common.cancel')}
            </button>
            <button className="btn-primary" onClick={() => add.mutate()} disabled={!calendarId || add.isPending} type="button">
              {t('common.add')}
            </button>
          </>
        }
      >
        <Field label={t('common.calendar')}>
          <select className="input" data-autofocus value={calendarId} onChange={(event) => setCalendarId(event.target.value)}>
            {(calendars.data ?? []).map((calendar) => (
              <option key={calendar.id} value={calendar.id}>
                {calendar.name}
              </option>
            ))}
          </select>
        </Field>
        {addToCalendar && (
          <p className="mt-2 text-xs text-ink-500">
            {addToCalendar.title} · {fmtDateTime(addToCalendar.start_at)}
          </p>
        )}
      </Modal>

      {detailId && <EventDetailPanel id={detailId} onClose={() => setDetailId(null)} />}
    </div>
  );
}