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
import LabelPicker from '../components/LabelPicker';
import { currentLang } from '../i18n';
import type { Calendar, Event, EventStatus, SuggestedEvent } from '../lib/types';

export default function Events() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const { notify } = useToast();
  const [createOpen, setCreateOpen] = useState(false);
  const [statusFilter, setStatusFilter] = useState('');
  const [form, setForm] = useState({
    title: '',
    event_type: 'MEETING',
    commitment_status: 'TENTATIVE',
    start_at: toLocalInput(new Date()),
    end_at: toLocalInput(new Date(Date.now() + 60 * 60 * 1000)),
    location: '',
    description: '',
    label_ids: [] as string[],
  });
  const [editing, setEditing] = useState<Event | null>(null);
  const [editForm, setEditForm] = useState({
    title: '',
    event_type: 'MEETING',
    commitment_status: 'TENTATIVE',
    start_at: '',
    end_at: '',
    location: '',
    description: '',
    label_ids: [] as string[],
  });
  const [addToCalendar, setAddToCalendar] = useState<Event | null>(null);
  const [calendarId, setCalendarId] = useState('');

  const listSeparator = () => (currentLang() === 'en' ? ', ' : '، ');

  const events = useQuery({
    queryKey: ['events', statusFilter],
    queryFn: () => get<Event[]>(`/events${qs({ status: statusFilter, limit: 100 })}`),
  });
  const suggested = useQuery({ queryKey: ['suggested'], queryFn: () => get<SuggestedEvent[]>('/events/suggested') });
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
  const suggestedList = suggested.data ?? [];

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

      {suggested.isLoading ? (
        <LoadingBlock label={t('events.checking')} />
      ) : suggestedList.length ? (
        <section className="card mb-5 p-5">
          <div className="mb-3 flex items-center gap-2">
            <Sparkles size={17} className="text-primary-600" />
            <h2 className="section-title">{t('events.discovery')}</h2>
            <Badge tone="brand">{t('events.onlyFree')}</Badge>
          </div>
          <div className="grid gap-3 md:grid-cols-2">
            {suggestedList.map((item) => (
              <div key={item.id} className="rounded-xl border border-primary-100 bg-primary-50/50 p-3">
                <div className="flex items-start justify-between gap-2">
                  <p className="text-sm font-medium">{item.title}</p>
                  <Badge tone={item.user_decision === 'ACCEPTED' ? 'green' : item.user_decision === 'REJECTED' ? 'red' : 'ink'}>
                    {decisionLabel(item.user_decision)}
                  </Badge>
                </div>
                <p className="text-[11px] text-ink-500">
                  {item.category} · {fmtDateTime(item.start_at)} · {item.location ?? '—'}
                </p>
                {item.discovery_metadata?.reasons?.length ? (
                  <p className="mt-1 text-[11px] text-ink-400">{t('events.why', { reasons: item.discovery_metadata.reasons.join(listSeparator()) })}</p>
                ) : null}
                {item.user_decision !== 'ACCEPTED' && item.user_decision !== 'REJECTED' && (
                  <div className="mt-2 flex flex-wrap gap-2">
                    <button className="btn-primary px-2 py-1 text-xs" onClick={() => decide.mutate({ id: item.id, action: 'accept' })} type="button">
                      <Check size={13} /> {t('events.going')}
                    </button>
                    <button className="btn-ghost px-2 py-1 text-xs" onClick={() => decide.mutate({ id: item.id, action: 'save-for-later' })} type="button">
                      {t('events.later')}
                    </button>
                    <button className="btn-ghost px-2 py-1 text-xs" onClick={() => decide.mutate({ id: item.id, action: 'reject' })} type="button">
                      <X size={13} /> {t('events.no')}
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        </section>
      ) : null}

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
            <li key={event.id} className="card flex flex-wrap items-center gap-3 p-3">
              <div className="min-w-0 flex-1">
                <button
                  type="button"
                  onClick={() => openEdit(event)}
                  className="block max-w-full truncate text-right text-sm font-medium hover:text-primary-700"
                  title={t('events.edit', { defaultValue: 'ویرایش رویداد' })}
                  data-testid={`event-edit-${event.id}`}
                >
                  {event.title}
                </button>
                <p className="text-[11px] text-ink-400">
                  {fmtDateTime(event.start_at)} · {event.event_type} · {event.location ?? '—'}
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
        <div className="space-y-3">
          <Field label={t('common.title')}>
            <input className="input" data-autofocus value={form.title} onChange={(event) => setForm({ ...form, title: event.target.value })} />
          </Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={t('events.type')}>
              <select className="input" value={form.event_type} onChange={(event) => setForm({ ...form, event_type: event.target.value })}>
                {['MEETING', 'CLASS', 'SOCIAL', 'APPOINTMENT', 'OTHER'].map((type) => (
                  <option key={type} value={type}>
                    {type}
                  </option>
                ))}
              </select>
            </Field>
            <Field label={t('events.commitmentStatus')}>
              <select
                className="input"
                value={form.commitment_status}
                onChange={(event) => setForm({ ...form, commitment_status: event.target.value })}
              >
                <option value="TENTATIVE">{t('events.tentative')}</option>
                <option value="CONFIRMED">{t('events.confirmed')}</option>
              </select>
            </Field>
            <Field label={t('common.start')}>
              <input type="datetime-local" className="input" value={form.start_at} onChange={(event) => setForm({ ...form, start_at: event.target.value })} />
            </Field>
            <Field label={t('common.end')}>
              <input type="datetime-local" className="input" value={form.end_at} onChange={(event) => setForm({ ...form, end_at: event.target.value })} />
            </Field>
          </div>
          <Field label={t('events.location')}>
            <input className="input" value={form.location} onChange={(event) => setForm({ ...form, location: event.target.value })} />
          </Field>
          <Field label={t('events.description')}>
            <textarea
              className="input min-h-[70px]"
              value={form.description}
              onChange={(event) => setForm({ ...form, description: event.target.value })}
            />
          </Field>
          <LabelPicker value={form.label_ids} onChange={(ids) => setForm({ ...form, label_ids: ids })} />
          <p className="flex items-center gap-1 text-[11px] text-ink-400">
            <CalendarPlus size={13} /> {t('events.eventHint')}
          </p>
        </div>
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
        <div className="space-y-3">
          <Field label={t('common.title')}>
            <input
              className="input"
              data-autofocus
              value={editForm.title}
              onChange={(event) => setEditForm({ ...editForm, title: event.target.value })}
            />
          </Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={t('events.type')}>
              <select
                className="input"
                value={editForm.event_type}
                onChange={(event) => setEditForm({ ...editForm, event_type: event.target.value })}
              >
                {['MEETING', 'CLASS', 'SOCIAL', 'APPOINTMENT', 'OTHER'].map((type) => (
                  <option key={type} value={type}>
                    {type}
                  </option>
                ))}
              </select>
            </Field>
            <Field label={t('events.commitmentStatus')}>
              <select
                className="input"
                value={editForm.commitment_status}
                onChange={(event) => setEditForm({ ...editForm, commitment_status: event.target.value })}
              >
                <option value="TENTATIVE">{t('events.tentative')}</option>
                <option value="CONFIRMED">{t('events.confirmed')}</option>
              </select>
            </Field>
            <Field label={t('common.start')}>
              <input
                type="datetime-local"
                className="input"
                value={editForm.start_at}
                onChange={(event) => setEditForm({ ...editForm, start_at: event.target.value })}
              />
            </Field>
            <Field label={t('common.end')}>
              <input
                type="datetime-local"
                className="input"
                value={editForm.end_at}
                onChange={(event) => setEditForm({ ...editForm, end_at: event.target.value })}
              />
            </Field>
          </div>
          <Field label={t('events.location')}>
            <input
              className="input"
              value={editForm.location}
              onChange={(event) => setEditForm({ ...editForm, location: event.target.value })}
            />
          </Field>
          <Field label={t('events.description')}>
            <textarea
              className="input min-h-[70px]"
              value={editForm.description}
              onChange={(event) => setEditForm({ ...editForm, description: event.target.value })}
            />
          </Field>
          <LabelPicker value={editForm.label_ids} onChange={(ids) => setEditForm({ ...editForm, label_ids: ids })} />
        </div>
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
    </div>
  );
}
