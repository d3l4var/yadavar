import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { CalendarPlus, Check, Clock, MapPin, Plus, Repeat, Search, Sparkles, X } from 'lucide-react';
import clsx from 'clsx';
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
import { eventStatusLabel, fmtDate, fmtTime, originLabel, toLocalInput } from '../lib/format';
import EventFields, { EVENT_TYPES, type EventDraft } from '../components/EventFields';
import EventDetailPanel from '../components/EventDetailPanel';
import { UNLABELED_EVENT_COLOR } from '../lib/palette';
import { edgeTint, labelColor } from '../lib/color';
import { SuggestionList } from '../components/discovery/SuggestionList';
import type { Calendar, Event, EventStatus } from '../lib/types';

type GroupKey = 'today' | 'tomorrow' | 'thisWeek' | 'later' | 'past';
const GROUP_ORDER: GroupKey[] = ['today', 'tomorrow', 'thisWeek', 'later', 'past'];
const GROUP_LABEL_KEY: Record<GroupKey, string> = {
  today: 'events.groupToday',
  tomorrow: 'events.groupTomorrow',
  thisWeek: 'events.groupThisWeek',
  later: 'events.groupLater',
  past: 'events.groupPast',
};

const startOfDay = (date: Date): number => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();

const groupOf = (event: Event, now: Date): GroupKey => {
  if (!event.start_at) return 'later';
  const start = new Date(event.start_at);
  const diff = Math.round((startOfDay(start) - startOfDay(now)) / 86_400_000);
  if (diff < 0) return 'past';
  if (diff === 0) return 'today';
  if (diff === 1) return 'tomorrow';
  if (diff <= 7) return 'thisWeek';
  return 'later';
};

const durationText = (event: Event, t: TFunction): string => {
  if (event.all_day) return t('events.allDay');
  if (!event.start_at || !event.end_at) return '';
  const minutes = Math.round((new Date(event.end_at).getTime() - new Date(event.start_at).getTime()) / 60_000);
  if (minutes <= 0) return '';
  if (minutes < 60) return t('events.durationMinutes', { n: minutes });
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest === 0 ? t('events.durationHours', { n: hours }) : t('events.durationHoursMinutes', { h: hours, m: rest });
};

const emptyDraft = (): EventDraft => ({
  title: '',
  event_type: 'MEETING',
  commitment_status: 'TENTATIVE',
  start_at: toLocalInput(new Date()),
  end_at: toLocalInput(new Date(Date.now() + 60 * 60 * 1000)),
  all_day: false,
  location: '',
  description: '',
  label_ids: [],
});

const draftFromEvent = (event: Event): EventDraft => ({
  title: event.title,
  event_type: event.event_type ?? 'MEETING',
  commitment_status: event.commitment_status ?? 'TENTATIVE',
  start_at: event.start_at ? toLocalInput(new Date(event.start_at)) : '',
  end_at: event.end_at ? toLocalInput(new Date(event.end_at)) : '',
  all_day: event.all_day ?? false,
  location: event.location ?? '',
  description: event.description ?? '',
  label_ids: (event.labels ?? []).map((label) => label.id),
});

/**
 * Events — commitments and happenings, grouped the way a week is read.
 *
 * The list was one flat pile with a single status filter. It is now a board:
 * four stat cards, a toolbar (search, type, commitment, status, time scope),
 * a time-ordered grouping (today, tomorrow, this week, later, past), and one
 * rich row per event: time/duration column, colour from its label, type,
 * location, origin, description, label chips and the actions that match its
 * state. A cancelled event is muted, struck through and offers no actions —
 * the drawer still carries Edit and Delete.
 */
export default function Events() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const { notify } = useToast();
  const [createOpen, setCreateOpen] = useState(false);
  const [statusFilter, setStatusFilter] = useState('');
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const [commitmentFilter, setCommitmentFilter] = useState('');
  const [scope, setScope] = useState<'all' | 'upcoming' | 'past'>('all');
  const [form, setForm] = useState<EventDraft>(emptyDraft());
  const [editing, setEditing] = useState<Event | null>(null);
  const [editForm, setEditForm] = useState<EventDraft>(emptyDraft());
  const [addToCalendar, setAddToCalendar] = useState<Event | null>(null);
  // The event drawer: the list stays behind it.
  const [detailId, setDetailId] = useState<string | null>(null);
  const [calendarId, setCalendarId] = useState('');

  // One `limit=100` ascending query meant that after a hundred events only the
  // oldest ones ever loaded and today/tomorrow went empty. Read three windows
  // instead: upcoming (soonest first), recent past (newest first) and undated.
  const dayStartIso = new Date(startOfDay(new Date())).toISOString();
  const events = useQuery({
    queryKey: ['events', statusFilter, dayStartIso],
    queryFn: async () => {
      const base = { status: statusFilter, limit: 100 };
      const [upcoming, past, undated] = await Promise.all([
        get<Event[]>(`/events${qs({ ...base, start_date: dayStartIso })}`),
        get<Event[]>(`/events${qs({ ...base, end_date: dayStartIso, sort: 'desc' })}`),
        get<Event[]>(`/events${qs({ ...base, timeless: 'true' })}`),
      ]);
      // An event sitting exactly on midnight matches both ranges; keep one.
      const merged = new Map<string, Event>();
      for (const event of [...upcoming, ...past, ...undated]) merged.set(event.id, event);
      return [...merged.values()];
    },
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
        all_day: form.all_day,
        location: form.location.trim() || undefined,
        description: form.description.trim() || undefined,
        label_ids: form.label_ids.length ? form.label_ids : undefined,
      }),
    onSuccess: () => {
      void invalidate();
      setCreateOpen(false);
      setForm({ ...emptyDraft(), start_at: form.start_at, end_at: form.end_at, event_type: form.event_type });
      notify(t('events.createdToast'), 'success');
    },
    onError: (error) => notify(errorMessage(error), 'error'),
  });

  const openEdit = (event: Event) => {
    setEditing(event);
    setEditForm(draftFromEvent(event));
  };

  const update = useMutation({
    mutationFn: () =>
      patch<Event>(`/events/${editing?.id}`, {
        title: editForm.title,
        event_type: editForm.event_type,
        commitment_status: editForm.commitment_status,
        // null clears both ends (timeless event, block released); undefined kept them.
        start_at: editForm.start_at ? new Date(editForm.start_at).toISOString() : null,
        end_at: editForm.end_at ? new Date(editForm.end_at).toISOString() : null,
        all_day: editForm.all_day,
        // null clears the field; `undefined` means "not sent" and the old value stayed.
        location: editForm.location.trim() ? editForm.location.trim() : null,
        description: editForm.description.trim() ? editForm.description : null,
        label_ids: editForm.label_ids,
        // The user edited the event explicitly, so the confirmed→tentative guard
        // may proceed.
        requires_confirmation: true,
      }),
    onSuccess: () => {
      void invalidate();
      setEditing(null);
      notify(t('events.savedToast'), 'success');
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

  const openAddToCalendar = (event: Event) => {
    setCalendarId(calendars.data?.[0]?.id ?? '');
    setAddToCalendar(event);
  };

  const eventList = useMemo(() => events.data ?? [], [events.data]);
  const now = new Date();

  const stats = useMemo(() => {
    const upcoming = eventList.filter(
      (event) => event.status !== 'CANCELED' && event.start_at && new Date(event.start_at) >= now,
    ).length;
    const weekEnd = now.getTime() + 7 * 86_400_000;
    const thisWeek = eventList.filter((event) => {
      if (event.status === 'CANCELED' || !event.start_at) return false;
      const time = new Date(event.start_at).getTime();
      return time >= now.getTime() && time <= weekEnd;
    }).length;
    const confirmed = eventList.filter(
      (event) => event.status !== 'CANCELED' && event.commitment_status === 'CONFIRMED',
    ).length;
    const tentative = eventList.filter(
      (event) => event.status !== 'CANCELED' && event.commitment_status === 'TENTATIVE',
    ).length;
    return { upcoming, thisWeek, confirmed, tentative };
  }, [eventList]);

  const filtersActive = !!search.trim() || !!typeFilter || !!commitmentFilter || !!statusFilter || scope !== 'all';

  const filtered = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return eventList.filter((event) => {
      if (typeFilter && event.event_type !== typeFilter) return false;
      if (commitmentFilter && event.commitment_status !== commitmentFilter) return false;
      if (needle) {
        const haystack = `${event.title} ${event.location ?? ''} ${event.description ?? ''}`.toLowerCase();
        if (!haystack.includes(needle)) return false;
      }
      if (scope !== 'all') {
        const start = event.start_at ? new Date(event.start_at) : null;
        const past = !start || start.getTime() < startOfDay(now);
        if (scope === 'past' && !past) return false;
        if (scope === 'upcoming' && past) return false;
      }
      return true;
    });
  }, [eventList, search, typeFilter, commitmentFilter, scope]);

  const grouped = useMemo(() => {
    const buckets = new Map<GroupKey, Event[]>();
    for (const event of filtered) {
      const key = groupOf(event, now);
      const list = buckets.get(key) ?? [];
      list.push(event);
      buckets.set(key, list);
    }
    return GROUP_ORDER.filter((key) => (buckets.get(key) ?? []).length > 0).map((key) => {
      const list = [...(buckets.get(key) ?? [])];
      if (key === 'past') {
        list.sort((a, b) => (b.start_at ?? '').localeCompare(a.start_at ?? ''));
      } else {
        list.sort((a, b) => (a.start_at ?? '').localeCompare(b.start_at ?? ''));
      }
      return [key, list] as [GroupKey, Event[]];
    });
  }, [filtered]);

  const clearFilters = () => {
    setSearch('');
    setTypeFilter('');
    setCommitmentFilter('');
    setStatusFilter('');
    setScope('all');
  };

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

      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4" data-testid="events-stats">
        {[
          { key: 'upcoming', label: t('events.statUpcoming'), value: stats.upcoming },
          { key: 'thisWeek', label: t('events.statThisWeek'), value: stats.thisWeek },
          { key: 'confirmed', label: t('events.statConfirmed'), value: stats.confirmed },
          { key: 'tentative', label: t('events.statTentative'), value: stats.tentative },
        ].map(({ key, label, value }) => (
          <div key={key} className="card px-4 py-3" data-testid={`events-stat-${key}`}>
            <p className="text-[10px] text-ink-500">{label}</p>
            <p className="mt-0.5 text-xl font-semibold text-ink-800">{value.toLocaleString('fa-IR')}</p>
          </div>
        ))}
      </div>

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <div className="relative min-w-[200px] flex-1">
          <Search size={14} className="pointer-events-none absolute top-1/2 start-3 -translate-y-1/2 text-ink-400" aria-hidden />
          <input
            className="input ps-8"
            data-testid="events-search"
            placeholder={t('events.searchPlaceholder')}
            aria-label={t('events.searchPlaceholder')}
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </div>
        <select
          className="input w-auto max-w-[160px]"
          data-testid="events-filter-type"
          aria-label={t('events.filterType')}
          value={typeFilter}
          onChange={(event) => setTypeFilter(event.target.value)}
        >
          <option value="">{t('events.allTypes')}</option>
          {EVENT_TYPES.map((type) => (
            <option key={type} value={type}>
              {t(`events.types.${type}`, { defaultValue: type })}
            </option>
          ))}
        </select>
        <select
          className="input w-auto max-w-[160px]"
          data-testid="events-filter-commitment"
          aria-label={t('events.filterCommitment')}
          value={commitmentFilter}
          onChange={(event) => setCommitmentFilter(event.target.value)}
        >
          <option value="">{t('events.allCommitments')}</option>
          <option value="CONFIRMED">{t('events.confirmed')}</option>
          <option value="TENTATIVE">{t('events.tentative')}</option>
        </select>
        <select
          className="input w-auto max-w-[180px]"
          data-testid="events-filter-status"
          value={statusFilter}
          onChange={(event) => setStatusFilter(event.target.value)}
          aria-label={t('events.filterStatus')}
        >
          <option value="">{t('events.allStatuses')}</option>
          {(['TENTATIVE', 'CONFIRMED', 'CANCELED', 'COMPLETED'] as EventStatus[]).map((value) => (
            <option key={value} value={value}>
              {eventStatusLabel(value)}
            </option>
          ))}
        </select>
        <div className="flex gap-1" role="group" aria-label={t('events.scopeAria')}>
          {(
            [
              ['all', 'events.scopeAll'],
              ['upcoming', 'events.scopeUpcoming'],
              ['past', 'events.scopePast'],
            ] as const
          ).map(([value, labelKey]) => (
            <button
              key={value}
              type="button"
              className={clsx(
                'rounded-full px-3 py-1 text-[11px] transition',
                scope === value ? 'bg-primary-600 text-white' : 'bg-ink-50 text-ink-600 hover:bg-ink-100',
              )}
              data-testid={`events-scope-${value}`}
              aria-pressed={scope === value}
              onClick={() => setScope(value)}
            >
              {t(labelKey)}
            </button>
          ))}
        </div>
      </div>

      {events.isLoading ? (
        <LoadingBlock />
      ) : events.isError ? (
        <ErrorState message={errorMessage(events.error)} onRetry={() => void events.refetch()} />
      ) : !eventList.length ? (
        <EmptyState title={t('events.noEvents')} hint={t('events.noEventsHint')} />
      ) : !filtered.length ? (
        <div data-testid="events-empty-filter">
          <EmptyState
            title={t('events.noMatch')}
            hint={t('events.noMatchHint')}
            action={
              filtersActive ? (
                <button className="btn-soft px-3 py-1 text-xs" onClick={clearFilters} type="button" data-testid="events-clear-filters">
                  {t('events.clearFilters')}
                </button>
              ) : undefined
            }
          />
        </div>
      ) : (
        <div className="space-y-5" data-testid="events-board">
          {grouped.map(([groupKey, list]) => (
            <section key={groupKey} data-testid={`event-group-${groupKey}`} aria-label={t(GROUP_LABEL_KEY[groupKey])}>
              <h2 className="mb-2 flex items-center gap-2 text-xs font-semibold text-ink-600">
                {t(GROUP_LABEL_KEY[groupKey])}
                <span className="rounded-full bg-ink-50 px-2 py-0.5 text-[10px] font-normal text-ink-500">
                  {list.length.toLocaleString('fa-IR')}
                </span>
              </h2>
              <ul className="space-y-2">
                {list.map((event) => {
                  const isCanceled = event.status === 'CANCELED';
                  const colour = labelColor(event.labels) ?? UNLABELED_EVENT_COLOR;
                  const showDate = groupKey !== 'today';
                  return (
                    <li
                      key={event.id}
                      className={clsx('card overflow-hidden', isCanceled && 'opacity-70')}
                      style={edgeTint(colour)}
                      data-testid={`event-card-${event.id}`}
                    >
                      <div className="flex items-stretch">
                        <div className="flex w-[68px] shrink-0 flex-col items-center justify-center gap-0.5 border-e border-ink-100 px-1 py-2 text-center dark:border-white/10">
                          <span className="text-[13px] font-semibold text-ink-800" dir="ltr">
                            {event.all_day ? (
                              <span className="text-[11px]">{t('events.allDay')}</span>
                            ) : event.start_at ? (
                              fmtTime(event.start_at)
                            ) : (
                              '—'
                            )}
                          </span>
                          <span className="text-[9px] text-ink-400">{durationText(event, t)}</span>
                        </div>
                        <div className="min-w-0 flex-1 p-3">
                          <div className="flex flex-wrap items-start gap-1.5">
                            <button
                              type="button"
                              onClick={() => setDetailId(event.id)}
                              className={clsx(
                                'min-w-0 flex-1 truncate text-start text-sm font-medium hover:text-primary-700',
                                isCanceled && 'line-through text-ink-400',
                              )}
                              title={t('eventDetail.open')}
                              data-testid={`event-open-${event.id}`}
                            >
                              {event.title}
                            </button>
                            <Badge tone={event.commitment_status === 'CONFIRMED' ? 'green' : 'amber'}>
                              {event.commitment_status === 'CONFIRMED' ? t('events.confirmed') : t('events.tentative')}
                            </Badge>
                            <Badge tone={isCanceled ? 'red' : 'brand'}>{eventStatusLabel(event.status) || event.status}</Badge>
                          </div>
                          <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-ink-500">
                            <span>{t(`events.types.${event.event_type}`, { defaultValue: event.event_type })}</span>
                            {showDate && event.start_at && (
                              <span className="inline-flex items-center gap-0.5">
                                <Clock size={11} aria-hidden /> {fmtDate(event.start_at)}
                              </span>
                            )}
                            {event.location && (
                              <span className="inline-flex items-center gap-0.5">
                                <MapPin size={11} aria-hidden /> {event.location}
                              </span>
                            )}
                            <span>{originLabel(event.origin) || event.origin}</span>
                            {event.is_recurring && (
                              <span className="inline-flex items-center gap-0.5">
                                <Repeat size={11} aria-hidden /> {t('events.recurring')}
                              </span>
                            )}
                          </p>
                          {event.description && (
                            <p className="mt-1 line-clamp-1 text-[11px] text-ink-400">{event.description}</p>
                          )}
                          {!!event.labels?.length && (
                            <p className="mt-1.5 flex flex-wrap gap-1">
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
                          {!isCanceled && (
                            <div className="mt-2 flex flex-wrap gap-1">
                              {event.commitment_status !== 'CONFIRMED' && (
                                <button
                                  className="btn-soft px-2 py-1 text-xs"
                                  onClick={() => confirm.mutate(event.id)}
                                  type="button"
                                  data-testid={`event-confirm-${event.id}`}
                                >
                                  <Check size={12} /> {t('events.approve')}
                                </button>
                              )}
                              {!event.calendar_entry_id && event.start_at && event.end_at && (
                                <button
                                  className="btn-soft px-2 py-1 text-xs"
                                  onClick={() => openAddToCalendar(event)}
                                  type="button"
                                  data-testid={`event-calendar-${event.id}`}
                                >
                                  <CalendarPlus size={12} /> {t('events.calendarBtn')}
                                </button>
                              )}
                              <button
                                className="btn-ghost px-2 py-1 text-xs"
                                onClick={() => openEdit(event)}
                                type="button"
                                data-testid={`event-edit-${event.id}`}
                              >
                                {t('common.edit')}
                              </button>
                              <button
                                className="btn-ghost px-2 py-1 text-xs"
                                onClick={() => cancel.mutate(event.id)}
                                type="button"
                                data-testid={`event-cancel-${event.id}`}
                              >
                                <X size={12} /> {t('events.cancelBtn')}
                              </button>
                            </div>
                          )}
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
        </div>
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
        <EventFields value={form} autoFocus onChange={setForm} hint={t('events.eventHint')} />
      </Modal>

      <Modal
        open={!!editing}
        onClose={() => setEditing(null)}
        title={t('events.editTitle')}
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
            {addToCalendar.title} · {addToCalendar.all_day ? t('events.allDay') : fmtDate(addToCalendar.start_at)}
          </p>
        )}
      </Modal>

      {detailId && <EventDetailPanel id={detailId} onClose={() => setDetailId(null)} />}
    </div>
  );
}
