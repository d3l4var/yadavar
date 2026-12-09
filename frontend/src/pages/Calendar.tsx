import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, LayoutGrid, List, Plus, Trash2 } from 'lucide-react';
import clsx from 'clsx';
import { del, errorMessage, get, patch, post, qs } from '../lib/api';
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
import {
  ENTRY_LABELS,
  ENTRY_TONES,
  addDays,
  endOfDay,
  fmtDayNumber,
  fmtLongDate,
  fmtMonthYear,
  fmtTime,
  fmtWeekday,
  sameDay,
  startOfDay,
  startOfWeek,
  toLocalInput,
} from '../lib/format';
import type { Calendar, CalendarEntry, EntryType } from '../lib/types';
import { MonthView, SeasonView, YearView, type CalendarSummary } from '../components/CalendarViews';

type ViewMode = 'week' | 'day' | 'month' | 'season' | 'year';

interface EntryForm {
  calendar_id: string;
  entry_type: EntryType;
  title: string;
  description: string;
  start_at: string;
  end_at: string;
  all_day: boolean;
  location: string;
}

const defaultStart = (): Date => {
  const date = new Date();
  date.setMinutes(0, 0, 0);
  date.setHours(date.getHours() + 1);
  return date;
};

const emptyForm = (calendarId: string, start = defaultStart()): EntryForm => ({
  calendar_id: calendarId,
  entry_type: 'FLEXIBLE_ACTIVITY',
  title: '',
  description: '',
  start_at: toLocalInput(start),
  end_at: toLocalInput(new Date(start.getTime() + 60 * 60 * 1000)),
  all_day: false,
  location: '',
});

export default function CalendarPage() {
  const queryClient = useQueryClient();
  const { notify } = useToast();
  const [view, setView] = useState<ViewMode>('week');
  const [anchor, setAnchor] = useState(() => new Date());
  const [createOpen, setCreateOpen] = useState(false);
  const [editing, setEditing] = useState<CalendarEntry | null>(null);
  const [form, setForm] = useState<EntryForm>(emptyForm(''));
  const [editForm, setEditForm] = useState<EntryForm>(emptyForm(''));
  const [error, setError] = useState<string | null>(null);

  const rangeStart = view === 'week' ? startOfWeek(anchor) : startOfDay(anchor);
  const rangeEnd = view === 'week' ? addDays(startOfWeek(anchor), 7) : endOfDay(anchor);

  const isAggregate = view === 'month' || view === 'season' || view === 'year';
  const calendars = useQuery({ queryKey: ['calendars'], queryFn: () => get<Calendar[]>('/calendar/calendars') });
  const summary = useQuery({
    queryKey: ['calendar-summary', view, anchor.toISOString().slice(0, 10)],
    queryFn: () => get<CalendarSummary>(`/calendar/summary?view=${view}&anchor=${anchor.toISOString().slice(0, 10)}`),
    enabled: isAggregate,
  });
  const entries = useQuery({
    queryKey: ['entries', rangeStart.toISOString(), rangeEnd.toISOString()],
    queryFn: () =>
      get<CalendarEntry[]>(
        `/calendar/entries${qs({ start_date: rangeStart.toISOString(), end_date: rangeEnd.toISOString(), limit: 100 })}`,
      ),
  });

  const days = useMemo(() => Array.from({ length: 7 }, (_, index) => addDays(startOfWeek(anchor), index)), [anchor]);

  const byDay = useMemo(() => {
    const map = new Map<string, CalendarEntry[]>();
    for (const entry of entries.data ?? []) {
      const key = new Date(entry.start_at).toDateString();
      const list = map.get(key) ?? [];
      list.push(entry);
      map.set(key, list);
    }
    for (const list of map.values()) list.sort((a, b) => a.start_at.localeCompare(b.start_at));
    return map;
  }, [entries.data]);

  const defaultCalendarId = calendars.data?.[0]?.id ?? '';

  const openCreate = (start?: Date) => {
    setError(null);
    setForm(emptyForm(defaultCalendarId, start));
    setCreateOpen(true);
  };

  const openEdit = (entry: CalendarEntry) => {
    setError(null);
    setEditing(entry);
    setEditForm({
      calendar_id: entry.calendar_id,
      entry_type: entry.entry_type,
      title: entry.title,
      description: entry.description ?? '',
      start_at: toLocalInput(new Date(entry.start_at)),
      end_at: toLocalInput(new Date(entry.end_at)),
      all_day: entry.all_day,
      location: entry.location ?? '',
    });
  };

  const create = useMutation({
    mutationFn: () =>
      post<CalendarEntry>('/calendar/entries', {
        calendar_id: form.calendar_id || defaultCalendarId,
        entry_type: form.entry_type,
        title: form.title,
        description: form.description || undefined,
        start_at: new Date(form.start_at).toISOString(),
        end_at: new Date(form.end_at).toISOString(),
        all_day: form.all_day,
        location: form.location || undefined,
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries();
      setCreateOpen(false);
      notify('بلوک تقویم ساخته شد.', 'success');
    },
    onError: (err) => setError(errorMessage(err)),
  });

  const update = useMutation({
    mutationFn: () =>
      patch<CalendarEntry>(`/calendar/entries/${editing?.id}`, {
        entry_type: editForm.entry_type,
        title: editForm.title,
        description: editForm.description || undefined,
        start_at: new Date(editForm.start_at).toISOString(),
        end_at: new Date(editForm.end_at).toISOString(),
        location: editForm.location || undefined,
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries();
      setEditing(null);
      notify('تغییرات ذخیره شد.', 'success');
    },
    onError: (err) => setError(errorMessage(err)),
  });

  const remove = useMutation({
    mutationFn: (id: string) => del(`/calendar/entries/${id}`),
    onSuccess: () => {
      void queryClient.invalidateQueries();
      setEditing(null);
      notify('بلوک حذف شد.', 'info');
    },
    onError: (err) => setError(errorMessage(err)),
  });

  const shift = (direction: number) => {
    setAnchor((current) => {
      if (view === 'week') return addDays(current, direction * 7);
      if (view === 'day') return addDays(current, direction);
      const next = new Date(current);
      if (view === 'month') next.setMonth(next.getMonth() + direction);
      if (view === 'season') next.setMonth(next.getMonth() + direction * 3);
      if (view === 'year') next.setFullYear(next.getFullYear() + direction);
      return next;
    });
  };

  const renderEntry = (entry: CalendarEntry, compact = false) => (
    <button
      key={entry.id}
      onClick={() => openEdit(entry)}
      className={clsx(
        'w-full rounded-lg border p-2 text-right text-[11px] leading-5 transition hover:shadow-sm',
        entry.entry_type === 'FIXED_COMMITMENT' && 'border-primary-100 bg-primary-50',
        entry.entry_type === 'FLEXIBLE_ACTIVITY' && 'border-emerald-100 bg-emerald-50',
        entry.entry_type === 'PROTECTED_TIME' && 'border-amber-100 bg-amber-50',
        entry.entry_type === 'SHARED_COMMITMENT' && 'border-violet-100 bg-violet-50',
      )}
    >
      <span className="block truncate font-medium text-ink-800">{entry.title}</span>
      {!entry.all_day && (
        <span className="text-ink-500" dir="ltr">
          {fmtTime(entry.start_at)}–{fmtTime(entry.end_at)}
        </span>
      )}
      {entry.all_day && <span className="text-ink-500">تمام روز</span>}
      {!compact && entry.location && <span className="block truncate text-ink-400">{entry.location}</span>}
    </button>
  );

  const hours = Array.from({ length: 18 }, (_, index) => index + 6);

  return (
    <div>
      <PageHeader
        title="تقویم"
        subtitle="تقویم با زندگی تو تطبیق پیدا می‌کند، نه برعکس"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex rounded-xl border border-ink-200 bg-white p-0.5" role="group" aria-label="نمای تقویم">
              <button
                className={clsx('btn px-2 py-1 text-xs', view === 'week' ? 'bg-primary-50 text-primary-700' : 'text-ink-500')}
                onClick={() => setView('week')}
                type="button"
              >
                <LayoutGrid size={14} /> هفته
              </button>
              <button
                className={clsx('btn px-2 py-1 text-xs', view === 'day' ? 'bg-primary-50 text-primary-700' : 'text-ink-500')}
                onClick={() => setView('day')}
                type="button"
              >
                <List size={14} /> روز
              </button>
              <button
                className={clsx('btn px-2 py-1 text-xs', view === 'month' ? 'bg-primary-50 text-primary-700' : 'text-ink-500')}
                onClick={() => setView('month')}
                type="button"
              >
                ماه
              </button>
              <button
                className={clsx('btn px-2 py-1 text-xs', view === 'season' ? 'bg-primary-50 text-primary-700' : 'text-ink-500')}
                onClick={() => setView('season')}
                type="button"
              >
                فصل
              </button>
              <button
                className={clsx('btn px-2 py-1 text-xs', view === 'year' ? 'bg-primary-50 text-primary-700' : 'text-ink-500')}
                onClick={() => setView('year')}
                type="button"
              >
                سال
              </button>
            </div>
            <button className="btn-ghost p-2" onClick={() => shift(-1)} aria-label="قبلی" type="button">
              <ChevronRight size={18} />
            </button>
            <button className="btn-ghost text-xs" onClick={() => setAnchor(new Date())} type="button">
              امروز
            </button>
            <button className="btn-ghost p-2" onClick={() => shift(1)} aria-label="بعدی" type="button">
              <ChevronLeft size={18} />
            </button>
            <button className="btn-primary" onClick={() => openCreate()} type="button">
              <Plus size={16} /> بلوک
            </button>
          </div>
        }
      />

      <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-sm font-semibold text-ink-700">
          {view === 'week'
            ? `${fmtMonthYear(rangeStart)} — ${fmtDayNumber(rangeStart)} تا ${fmtDayNumber(addDays(rangeStart, 6))}`
            : view === 'day'
              ? fmtLongDate(anchor)
              : summary.data?.label ?? '…'}
        </h2>
        {calendars.data?.length ? (
          <p className="muted">{calendars.data[0].name} · {calendars.data[0].timezone}</p>
        ) : null}
      </div>

      {entries.isLoading ? (
        <LoadingBlock />
      ) : entries.isError ? (
        <ErrorState message={errorMessage(entries.error)} onRetry={() => void entries.refetch()} />
      ) : isAggregate ? (
        summary.isLoading ? (
          <LoadingBlock />
        ) : summary.isError ? (
          <ErrorState message={errorMessage(summary.error)} onRetry={() => void summary.refetch()} />
        ) : summary.data ? (
          view === 'month' ? (
            <MonthView
              summary={summary.data}
              onPickDay={(iso) => {
                setAnchor(new Date(iso));
                setView('day');
              }}
            />
          ) : view === 'season' ? (
            <SeasonView
              summary={summary.data}
              onPickMonth={(iso) => {
                setAnchor(new Date(iso));
                setView('month');
              }}
            />
          ) : (
            <YearView
              summary={summary.data}
              onPickMonth={(iso) => {
                setAnchor(new Date(iso));
                setView('month');
              }}
            />
          )
        ) : null
      ) : view === 'week' ? (
        <div className="week-grid">
          {days.map((day) => {
            const list = byDay.get(day.toDateString()) ?? [];
            const isToday = sameDay(day, new Date());
            return (
              <div key={day.toISOString()} className={clsx('card min-h-[200px] p-3', isToday && 'ring-2 ring-primary-200')}>
                <div className="mb-2 flex items-baseline justify-between">
                  <span className="text-xs font-medium text-ink-500">{fmtWeekday(day)}</span>
                  <span className={clsx('text-sm', isToday ? 'font-bold text-primary-700' : 'text-ink-700')}>
                    {fmtDayNumber(day)}
                  </span>
                </div>
                <div className="space-y-1.5">
                  {list.map((entry) => renderEntry(entry))}
                  {!list.length && <p className="py-6 text-center text-[11px] text-ink-300">خالی</p>}
                </div>
                <button
                  className="btn-ghost mt-2 w-full px-1 py-1 text-[11px] text-ink-400"
                  onClick={() => openCreate(new Date(day.getFullYear(), day.getMonth(), day.getDate(), 9, 0))}
                  type="button"
                >
                  + افزودن
                </button>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="card overflow-hidden">
          <div className="border-b border-ink-100 bg-ink-50/60 px-4 py-2 text-xs text-ink-500">
            {fmtLongDate(anchor)}
          </div>
          <div className="timeline-scroll">
            {hours.map((hour) => {
              const list = (byDay.get(anchor.toDateString()) ?? []).filter(
                (entry) => new Date(entry.start_at).getHours() === hour,
              );
              return (
                <div key={hour} className="hour-row">
                  <div className="border-l border-ink-100 px-2 py-2 text-[11px] text-ink-400" dir="ltr">
                    {String(hour).padStart(2, '0')}:00
                  </div>
                  <div className="space-y-1 p-1.5">
                    {list.map((entry) => renderEntry(entry, true))}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {!entries.isLoading && !entries.isError && (entries.data ?? []).length === 0 && (
        <div className="mt-4">
          <EmptyState
            title="این بازه خالی است"
            hint="یک بلوک تعهد ثابت، فعالیت شناور یا زمان محافظت‌شده اضافه کن."
            action={
              <button className="btn-soft mt-2" onClick={() => openCreate()} type="button">
                <Plus size={15} /> افزودن بلوک
              </button>
            }
          />
        </div>
      )}

      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="بلوک تقویم جدید"
        footer={
          <>
            <button className="btn-ghost" onClick={() => setCreateOpen(false)} type="button">
              انصراف
            </button>
            <button
              className="btn-primary"
              onClick={() => create.mutate()}
              disabled={!form.title || !form.calendar_id || create.isPending}
              type="button"
            >
              ثبت
            </button>
          </>
        }
      >
        <div className="space-y-3">
          <Field label="عنوان">
            <input
              className="input"
              data-autofocus
              value={form.title}
              onChange={(event) => setForm({ ...form, title: event.target.value })}
              placeholder="مثلاً بلوک تمرکز"
            />
          </Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="نوع">
              <select
                className="input"
                value={form.entry_type}
                onChange={(event) => setForm({ ...form, entry_type: event.target.value as EntryType })}
              >
                {Object.entries(ENTRY_LABELS).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="تقویم">
              <select
                className="input"
                value={form.calendar_id}
                onChange={(event) => setForm({ ...form, calendar_id: event.target.value })}
              >
                {(calendars.data ?? []).map((calendar) => (
                  <option key={calendar.id} value={calendar.id}>
                    {calendar.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="شروع">
              <input
                type="datetime-local"
                className="input"
                value={form.start_at}
                onChange={(event) => setForm({ ...form, start_at: event.target.value })}
              />
            </Field>
            <Field label="پایان">
              <input
                type="datetime-local"
                className="input"
                value={form.end_at}
                onChange={(event) => setForm({ ...form, end_at: event.target.value })}
              />
            </Field>
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              className="h-4 w-4 accent-primary-500"
              checked={form.all_day}
              onChange={(event) => setForm({ ...form, all_day: event.target.checked })}
            />
            تمام روز
          </label>
          <Field label="توضیح (اختیاری)">
            <textarea
              className="input min-h-[70px]"
              value={form.description}
              onChange={(event) => setForm({ ...form, description: event.target.value })}
            />
          </Field>
          <Field label="مکان (اختیاری)">
            <input
              className="input"
              value={form.location}
              onChange={(event) => setForm({ ...form, location: event.target.value })}
            />
          </Field>
          {error && <p className="text-xs text-red-600" role="alert">{error}</p>}
        </div>
      </Modal>

      <Modal
        open={!!editing}
        onClose={() => setEditing(null)}
        title={editing?.title ?? 'ویرایش بلوک'}
        footer={
          <>
            <button
              className="btn-danger"
              onClick={() => {
                if (editing && window.confirm('این بلوک حذف شود؟')) remove.mutate(editing.id);
              }}
              disabled={remove.isPending}
              type="button"
            >
              <Trash2 size={15} /> حذف
            </button>
            <div className="flex-1" />
            <button className="btn-ghost" onClick={() => setEditing(null)} type="button">
              بستن
            </button>
            <button className="btn-primary" onClick={() => update.mutate()} disabled={update.isPending} type="button">
              ذخیره
            </button>
          </>
        }
      >
        {editing && (
          <div className="space-y-3">
            <div className="flex flex-wrap gap-2">
              <Badge tone={ENTRY_TONES[editing.entry_type]}>{ENTRY_LABELS[editing.entry_type]}</Badge>
              <Badge tone="ink">{editing.origin === 'user' ? 'دستی' : 'برنامه‌ریز'}</Badge>
              {editing.source_entity_type && <Badge tone="violet">از {editing.source_entity_type}</Badge>}
            </div>
            <Field label="عنوان">
              <input
                className="input"
                data-autofocus
                value={editForm.title}
                onChange={(event) => setEditForm({ ...editForm, title: event.target.value })}
              />
            </Field>
            <Field label="نوع">
              <select
                className="input"
                value={editForm.entry_type}
                onChange={(event) => setEditForm({ ...editForm, entry_type: event.target.value as EntryType })}
              >
                {Object.entries(ENTRY_LABELS).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </Field>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="شروع">
                <input
                  type="datetime-local"
                  className="input"
                  value={editForm.start_at}
                  onChange={(event) => setEditForm({ ...editForm, start_at: event.target.value })}
                />
              </Field>
              <Field label="پایان">
                <input
                  type="datetime-local"
                  className="input"
                  value={editForm.end_at}
                  onChange={(event) => setEditForm({ ...editForm, end_at: event.target.value })}
                />
              </Field>
            </div>
            <Field label="مکان">
              <input
                className="input"
                value={editForm.location}
                onChange={(event) => setEditForm({ ...editForm, location: event.target.value })}
              />
            </Field>
            <Field label="توضیح">
              <textarea
                className="input min-h-[70px]"
                value={editForm.description}
                onChange={(event) => setEditForm({ ...editForm, description: event.target.value })}
              />
            </Field>
            <p className="rounded-xl bg-amber-50 p-3 text-[11px] leading-5 text-amber-800">
              برای جابه‌جایی، زمان شروع و پایان را تغییر بده و ذخیره کن.
            </p>
            {error && <p className="text-xs text-red-600" role="alert">{error}</p>}
          </div>
        )}
      </Modal>
    </div>
  );
}
