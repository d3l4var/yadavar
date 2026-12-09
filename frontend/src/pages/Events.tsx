import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarPlus, Check, Plus, Sparkles, X } from 'lucide-react';
import { errorMessage, get, post, qs } from '../lib/api';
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
import { EVENT_STATUS_LABELS, fmtDateTime, toLocalInput } from '../lib/format';
import type { Calendar, Event, EventStatus, SuggestedEvent } from '../lib/types';

const ORIGIN_LABELS: Record<string, string> = { PERSONAL: 'شخصی', EXTERNAL: 'بیرونی', SUGGESTED: 'پیشنهادی' };
const DECISION_LABELS: Record<string, string> = {
  PENDING: 'در انتظار تصمیم',
  ACCEPTED: 'پذیرفته‌شده',
  REJECTED: 'ردشده',
  SAVED_FOR_LATER: 'برای بعد',
};

export default function Events() {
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
  });
  const [addToCalendar, setAddToCalendar] = useState<Event | null>(null);
  const [calendarId, setCalendarId] = useState('');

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
      }),
    onSuccess: () => {
      void invalidate();
      setCreateOpen(false);
      setForm({ ...form, title: '', location: '', description: '' });
      notify('رویداد ثبت شد.', 'success');
    },
    onError: (error) => notify(errorMessage(error), 'error'),
  });

  const confirm = useMutation({
    mutationFn: (id: string) => post<Event>(`/events/${id}/confirm`, {}),
    onSuccess: () => {
      void invalidate();
      notify('رویداد قطعی شد.', 'success');
    },
    onError: (error) => notify(errorMessage(error), 'error'),
  });

  const cancel = useMutation({
    mutationFn: (id: string) => post<Event>(`/events/${id}/cancel`, {}),
    onSuccess: () => {
      void invalidate();
      notify('رویداد لغو شد.', 'info');
    },
    onError: (error) => notify(errorMessage(error), 'error'),
  });

  const add = useMutation({
    mutationFn: () => post(`/events/${addToCalendar?.id}/add-to-calendar`, { calendar_id: calendarId }),
    onSuccess: () => {
      void invalidate();
      setAddToCalendar(null);
      notify('به تقویم اضافه شد.', 'success');
    },
    onError: (error) => notify(errorMessage(error), 'error'),
  });

  const decide = useMutation({
    mutationFn: ({ id, action }: { id: string; action: 'accept' | 'reject' | 'save-for-later' }) =>
      post(`/events/suggested/${id}/${action}`, {}),
    onSuccess: () => {
      void invalidate();
      notify('تصمیم ثبت شد.', 'success');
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
        title="رویدادها"
        subtitle="تعهدات و اتفاقات — جدا از تقویم، اما متصل به آن"
        actions={
          <button className="btn-primary" onClick={() => setCreateOpen(true)} type="button">
            <Plus size={16} /> رویداد
          </button>
        }
      />

      {suggested.isLoading ? (
        <LoadingBlock label="در حال بررسی فرصت‌ها…" />
      ) : suggestedList.length ? (
        <section className="card mb-5 p-5">
          <div className="mb-3 flex items-center gap-2">
            <Sparkles size={17} className="text-primary-600" />
            <h2 className="section-title">کشف فرصت‌ها</h2>
            <Badge tone="brand">فقط در زمان آزاد</Badge>
          </div>
          <div className="grid gap-3 md:grid-cols-2">
            {suggestedList.map((item) => (
              <div key={item.id} className="rounded-xl border border-primary-100 bg-primary-50/50 p-3">
                <div className="flex items-start justify-between gap-2">
                  <p className="text-sm font-medium">{item.title}</p>
                  <Badge tone={item.user_decision === 'ACCEPTED' ? 'green' : item.user_decision === 'REJECTED' ? 'red' : 'ink'}>
                    {DECISION_LABELS[item.user_decision]}
                  </Badge>
                </div>
                <p className="text-[11px] text-ink-500">
                  {item.category} · {fmtDateTime(item.start_at)} · {item.location ?? '—'}
                </p>
                {item.discovery_metadata?.reasons?.length ? (
                  <p className="mt-1 text-[11px] text-ink-400">چرا؟ {item.discovery_metadata.reasons.join('، ')}</p>
                ) : null}
                {item.user_decision !== 'ACCEPTED' && item.user_decision !== 'REJECTED' && (
                  <div className="mt-2 flex flex-wrap gap-2">
                    <button className="btn-primary px-2 py-1 text-xs" onClick={() => decide.mutate({ id: item.id, action: 'accept' })} type="button">
                      <Check size={13} /> می‌روم
                    </button>
                    <button className="btn-ghost px-2 py-1 text-xs" onClick={() => decide.mutate({ id: item.id, action: 'save-for-later' })} type="button">
                      بعداً
                    </button>
                    <button className="btn-ghost px-2 py-1 text-xs" onClick={() => decide.mutate({ id: item.id, action: 'reject' })} type="button">
                      <X size={13} /> نه
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        </section>
      ) : null}

      <div className="mb-4 flex flex-wrap gap-2">
        <select className="input max-w-[200px]" value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)} aria-label="فیلتر وضعیت رویداد">
          <option value="">همه وضعیت‌ها</option>
          {(['TENTATIVE', 'CONFIRMED', 'CANCELED', 'COMPLETED'] as EventStatus[]).map((value) => (
            <option key={value} value={value}>
              {EVENT_STATUS_LABELS[value]}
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
                <p className="truncate text-sm font-medium">{event.title}</p>
                <p className="text-[11px] text-ink-400">
                  {fmtDateTime(event.start_at)} · {event.event_type} · {event.location ?? '—'}
                </p>
              </div>
              <Badge tone={event.commitment_status === 'CONFIRMED' ? 'green' : 'amber'}>
                {event.commitment_status === 'CONFIRMED' ? 'قطعی' : 'احتمالی'}
              </Badge>
              <Badge tone="ink">{ORIGIN_LABELS[event.origin] ?? event.origin}</Badge>
              <Badge tone={event.status === 'CANCELED' ? 'red' : 'brand'}>{EVENT_STATUS_LABELS[event.status] ?? event.status}</Badge>
              {event.status !== 'CANCELED' && (
                <div className="flex flex-wrap gap-1">
                  {event.commitment_status !== 'CONFIRMED' && (
                    <button className="btn-soft px-2 py-1 text-xs" onClick={() => confirm.mutate(event.id)} type="button">
                      تأیید
                    </button>
                  )}
                  {!event.calendar_entry_id && event.start_at && (
                    <button className="btn-soft px-2 py-1 text-xs" onClick={() => openAddToCalendar(event)} type="button">
                      <CalendarPlus size={13} /> تقویم
                    </button>
                  )}
                  <button className="btn-ghost px-2 py-1 text-xs" onClick={() => cancel.mutate(event.id)} type="button">
                    لغو
                  </button>
                </div>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <EmptyState title="رویدادی نیست" hint="یک قرار یا جلسه ثبت کن." />
      )}

      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="رویداد جدید"
        footer={
          <>
            <button className="btn-ghost" onClick={() => setCreateOpen(false)} type="button">
              انصراف
            </button>
            <button className="btn-primary" onClick={() => create.mutate()} disabled={!form.title || create.isPending} type="button">
              ثبت
            </button>
          </>
        }
      >
        <div className="space-y-3">
          <Field label="عنوان">
            <input className="input" data-autofocus value={form.title} onChange={(event) => setForm({ ...form, title: event.target.value })} />
          </Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="نوع">
              <select className="input" value={form.event_type} onChange={(event) => setForm({ ...form, event_type: event.target.value })}>
                {['MEETING', 'CLASS', 'SOCIAL', 'APPOINTMENT', 'OTHER'].map((type) => (
                  <option key={type} value={type}>
                    {type}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="وضعیت تعهد">
              <select
                className="input"
                value={form.commitment_status}
                onChange={(event) => setForm({ ...form, commitment_status: event.target.value })}
              >
                <option value="TENTATIVE">احتمالی</option>
                <option value="CONFIRMED">قطعی</option>
              </select>
            </Field>
            <Field label="شروع">
              <input type="datetime-local" className="input" value={form.start_at} onChange={(event) => setForm({ ...form, start_at: event.target.value })} />
            </Field>
            <Field label="پایان">
              <input type="datetime-local" className="input" value={form.end_at} onChange={(event) => setForm({ ...form, end_at: event.target.value })} />
            </Field>
          </div>
          <Field label="مکان">
            <input className="input" value={form.location} onChange={(event) => setForm({ ...form, location: event.target.value })} />
          </Field>
          <Field label="توضیح">
            <textarea
              className="input min-h-[70px]"
              value={form.description}
              onChange={(event) => setForm({ ...form, description: event.target.value })}
            />
          </Field>
          <p className="flex items-center gap-1 text-[11px] text-ink-400">
            <CalendarPlus size={13} /> رویداد زمان‌دار را می‌توانی بعداً با یک کلیک به تقویم اضافه کنی.
          </p>
        </div>
      </Modal>

      <Modal
        open={!!addToCalendar}
        onClose={() => setAddToCalendar(null)}
        title="افزودن به تقویم"
        footer={
          <>
            <button className="btn-ghost" onClick={() => setAddToCalendar(null)} type="button">
              انصراف
            </button>
            <button className="btn-primary" onClick={() => add.mutate()} disabled={!calendarId || add.isPending} type="button">
              افزودن
            </button>
          </>
        }
      >
        <Field label="تقویم">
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
