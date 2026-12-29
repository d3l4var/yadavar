import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import {
  CalendarDays,
  CalendarRange,
  ChevronLeft,
  ChevronRight,
  Leaf,
  List,
  ListTodo,
  Plus,
  Sparkles,
  StickyNote,
  Sun,
} from 'lucide-react';
import clsx from 'clsx';
import { errorMessage, get, post, qs } from '../lib/api';
import {
  EmptyState,
  ErrorState,
  Field,
  LoadingBlock,
  Modal,
  PageHeader,
  useToast,
} from '../components/ui';
import EntryFields, { type EntryDraft } from '../components/EntryFields';
import EntryDetailPanel from '../components/EntryDetailPanel';
import { PlanningDrawer } from '../components/planning/PlanningDrawer';
import { FIVE_NEUTRAL_COLORS, UNLABELED_COLOR } from '../lib/palette';
import { chipTint, labelColor } from '../lib/color';
import { intlLocale } from '../i18n';
import { useTheme } from '../theme/ThemeProvider';
import {
  addDays,
  endOfDay,
  fmtDayNumber,
  fmtDate,
  fmtDateTime,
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
import { allDayDatesToUtc } from '../lib/calendar-date';
import { MonthView, SeasonView, YearView, type CalendarSummary } from '../components/CalendarViews';
import type { CalendarGoal } from '../components/goals/GoalSection';

type ViewMode = 'week' | 'day' | 'month' | 'season' | 'year';

/** Ask-order: هفته، روز، ماه، فصل، سال — each view owns one icon. */
/**
 * The border colour a day earns from its all-day entries.
 *
 * The first all-day entry's first label colour wins — that is the colour the
 * user chose for the plan. Without a label, the entry type's own colour is used,
 * so an all-day block is never invisible.
 */
/** YYYY-MM-DD from the *local* parts: `toISOString()` shifts the day in Tehran. */
const dayKey = (date: Date): string =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

/**
 * A block with no label wears one of the five neutral colours, never a bright
 * one: colour means "a label chose this", so an unlabelled block must look
 * uncoloured. The type still shifts the neutral slightly, so four unlabelled
 * blocks in one day are not four identical grey chips.
 */
const NEUTRAL_BY_TYPE: Record<EntryType, string> = {
  FIXED_COMMITMENT: FIVE_NEUTRAL_COLORS[0],
  FLEXIBLE_ACTIVITY: FIVE_NEUTRAL_COLORS[1],
  PROTECTED_TIME: FIVE_NEUTRAL_COLORS[3],
  SHARED_COMMITMENT: FIVE_NEUTRAL_COLORS[4],
};

function allDayColor(list: CalendarEntry[]): string | null {
  const allDay = list.find((entry) => entry.all_day);
  if (!allDay) return null;
  return labelColor(allDay.labels) ?? NEUTRAL_BY_TYPE[allDay.entry_type] ?? UNLABELED_COLOR;
}

const VIEWS: Array<{ key: ViewMode; icon: typeof List; labelKey: string }> = [
  // Day first: it is the narrowest view, and putting it before the week keeps the
  // switcher in order of scope (day → week → month → season → year).
  { key: 'day', icon: Sun, labelKey: 'calendar.day' },
  { key: 'week', icon: List, labelKey: 'calendar.week' },
  { key: 'month', icon: CalendarDays, labelKey: 'calendar.month' },
  { key: 'season', icon: Leaf, labelKey: 'calendar.season' },
  { key: 'year', icon: CalendarRange, labelKey: 'calendar.year' },
];

interface EntryForm extends EntryDraft {
  calendar_id: string;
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
  label_ids: [],
});

const isAggregateView = (value: ViewMode) => value === 'month' || value === 'season' || value === 'year';

const dateKeyInTimeZone = (date: Date, timeZone: string): string => {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(date);
  return `${parts.find((part) => part.type === 'year')?.value}-${parts.find((part) => part.type === 'month')?.value}-${parts.find((part) => part.type === 'day')?.value}`;
};

const dateFromKeyLocal = (key: string): Date => {
  const [year, month, day] = key.split('-').map(Number);
  return new Date(year, month - 1, day, 12, 0, 0, 0);
};

const shiftMonthKey = (key: string, amount: number, preserveDay = false): string => {
  const [year, month, day] = key.split('-').map(Number);
  const first = new Date(Date.UTC(year, month - 1 + amount, 1));
  const targetYear = first.getUTCFullYear();
  const targetMonth = first.getUTCMonth() + 1;
  const lastDay = new Date(Date.UTC(targetYear, targetMonth, 0)).getUTCDate();
  const targetDay = preserveDay ? Math.min(day, lastDay) : 1;
  return `${targetYear}-${String(targetMonth).padStart(2, '0')}-${String(targetDay).padStart(2, '0')}`;
};

export default function CalendarPage() {
  const { t } = useTranslation();
  const { resolvedMode } = useTheme();
  const isDark = resolvedMode === 'dark';
  const queryClient = useQueryClient();
  const { notify } = useToast();
  const [view, setView] = useState<ViewMode>('week');
  const [anchor, setAnchor] = useState(() => new Date());
  const [aggregateAnchorKey, setAggregateAnchorKey] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [form, setForm] = useState<EntryForm>(emptyForm(''));
  // The block drawer: the week stays behind it, so reading a block no longer
  // throws the calendar away.
  const [detailId, setDetailId] = useState<string | null>(null);
  // Planning opens over the calendar: its change sets move the very blocks the
  // user is looking at, so the preview belongs here, not on another page.
  const [planningOpen, setPlanningOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const rangeStart = view === 'week' ? startOfWeek(anchor) : startOfDay(anchor);
  const rangeEnd = view === 'week' ? addDays(startOfWeek(anchor), 7) : endOfDay(anchor);

  const isAggregate = isAggregateView(view);
  const calendars = useQuery({ queryKey: ['calendars'], queryFn: () => get<Calendar[]>('/calendar/calendars') });
  const [selectedAggregateCalendarId, setSelectedAggregateCalendarId] = useState<string | null>(null);
  const aggregateCalendar = calendars.data?.find((calendar) => calendar.id === selectedAggregateCalendarId) ?? calendars.data?.[0];
  const aggregateTimeZone = aggregateCalendar?.timezone ?? 'Asia/Tehran';
  const aggregateCalendarId = aggregateCalendar?.id;
  const anchorDateKey = aggregateAnchorKey ?? dateKeyInTimeZone(anchor, aggregateTimeZone);
  // The year view follows the user's calendar: a Persian user gets فروردین…اسفند
  // in order, not Gregorian buckets labelled with Persian month names.
  const calendarSystem = intlLocale().startsWith('fa') ? 'persian' : 'gregory';
  const aggregateQuery = qs({ view, anchor: anchorDateKey, calendar: calendarSystem, calendar_id: aggregateCalendarId });
  const summary = useQuery({
    queryKey: ['calendar-summary', view, anchorDateKey, calendarSystem, aggregateCalendarId],
    queryFn: () => get<CalendarSummary>(`/calendar/summary${aggregateQuery}`),
    enabled: isAggregate && !!aggregateCalendarId,
  });
  // Goal and grid use one calendar id, timezone and date-only anchor.
  const goals = useQuery({
    queryKey: ['calendar-goals', view, anchorDateKey, calendarSystem, aggregateCalendarId],
    queryFn: () =>
      get<{ view: string; label: string; calendar_id: string | null; timezone: string; goals: CalendarGoal[] }>(
        `/calendar/goals${aggregateQuery}`,
      ),
    enabled: isAggregate && !!aggregateCalendarId,
  });
  const entries = useQuery({
    queryKey: ['entries', rangeStart.toISOString(), rangeEnd.toISOString()],
    queryFn: () =>
      get<CalendarEntry[]>(
        `/calendar/entries${qs({ start_date: rangeStart.toISOString(), end_date: rangeEnd.toISOString(), limit: 100 })}`,
      ),
  });

  const days = useMemo(() => Array.from({ length: 7 }, (_, index) => addDays(startOfWeek(anchor), index)), [anchor]);

  // A block or event that spans several days must appear on EVERY day it
  // covers, not only on its first day.
  const byDay = useMemo(() => {
    const map = new Map<string, CalendarEntry[]>();
    for (const entry of entries.data ?? []) {
      const start = new Date(entry.start_at);
      const end = new Date(entry.end_at);
      const lastMs = end.getTime() > start.getTime() ? end.getTime() - 1 : end.getTime();
      for (let day = startOfDay(start); day.getTime() <= lastMs; day = addDays(day, 1)) {
        const key = day.toDateString();
        const list = map.get(key) ?? [];
        if (!list.some((item) => item.id === entry.id)) list.push(entry);
        map.set(key, list);
      }
    }
    for (const list of map.values()) list.sort((a, b) => a.start_at.localeCompare(b.start_at));
    return map;
  }, [entries.data]);

  const defaultCalendarId = calendars.data?.[0]?.id ?? '';
  const selectedCalendarTimeZone = calendars.data?.find((calendar) => calendar.id === (form.calendar_id || defaultCalendarId))?.timezone;

  const openCreate = (start?: Date) => {
    setError(null);
    setForm(emptyForm(defaultCalendarId, start));
    setCreateOpen(true);
  };

  const create = useMutation({
    mutationFn: () => {
      const calendarId = form.calendar_id || defaultCalendarId;
      const timeZone = calendars.data?.find((calendar) => calendar.id === calendarId)?.timezone;
      if (form.all_day && !timeZone) throw new Error('The selected calendar timezone is not available yet. Please wait for the calendar to load and try again.');
      const interval = form.all_day
        ? allDayDatesToUtc(form.start_at, form.end_at, timeZone!)
        : { start_at: new Date(form.start_at).toISOString(), end_at: new Date(form.end_at).toISOString() };
      return post<CalendarEntry>('/calendar/entries', {
        calendar_id: calendarId,
        entry_type: form.entry_type,
        title: form.title,
        description: form.description || undefined,
        start_at: interval.start_at,
        end_at: interval.end_at,
        all_day: form.all_day,
        location: form.location || undefined,
        label_ids: form.label_ids.length ? form.label_ids : undefined,
      });
    },
    onSuccess: () => {
      void queryClient.invalidateQueries();
      setCreateOpen(false);
      notify(t('calendar.createdToast'), 'success');
    },
    onError: (err) => setError(errorMessage(err)),
  });

  const shift = (direction: number) => {
    if (isAggregate) {
      const months = view === 'month' ? direction : view === 'season' ? direction * 3 : direction * 12;
      const nextKey = shiftMonthKey(anchorDateKey, months, view === 'year');
      setAggregateAnchorKey(nextKey);
      setAnchor(dateFromKeyLocal(nextKey));
      return;
    }
    setAggregateAnchorKey(null);
    setAnchor((current) => {
      if (view === 'week') return addDays(current, direction * 7);
      return addDays(current, direction);
    });
  };

  const renderEntry = (entry: CalendarEntry, compact = false, dayKey?: string) => {
    const startDay = new Date(entry.start_at).toDateString();
    const endMs = new Date(entry.end_at).getTime();
    const endDay = new Date(endMs > new Date(entry.start_at).getTime() ? endMs - 1 : endMs).toDateString();
    const multiDay = startDay !== endDay;
    const continuation = multiDay && !!dayKey && dayKey !== startDay;
    // The user's own label colour is the block's colour; the entry type is only
    // the fallback, so an unlabelled block is never colourless.
    const accent = labelColor(entry.labels) ?? NEUTRAL_BY_TYPE[entry.entry_type];
    const attachedTasks = entry.attached?.tasks ?? 0;
    const attachedNotes = entry.attached?.notes ?? 0;
    return (
    <button
      key={`${entry.id}-${dayKey ?? ''}`}
      // The day cell is clickable too; opening an entry must not also navigate.
      onClick={(event) => {
        event.stopPropagation();
        setDetailId(entry.id);
      }}
      // The surface and border come from the entry's colour as an alpha tint
      // (inline: the colour is data, not a palette token). Text stays on an ink
      // token, so a pale label colour cannot break AA in either mode.
      className="w-full rounded-lg border p-2 text-end text-[11px] leading-5 transition hover:shadow-sm"
      style={chipTint(accent)}
      data-entry-color={accent}
      data-testid={`cal-entry-${entry.id}`}
    >
      <span className="block truncate font-medium text-ink-800">{entry.title}</span>
      {multiDay && (
        <span className="mb-0.5 inline-block rounded-full bg-ink-100 px-1.5 text-[9px] text-ink-600 dark:bg-white/10 dark:text-ink-600">
          {continuation
            ? t('calendar.continuesUntil', { date: fmtDate(entry.end_at), defaultValue: 'ادامه تا {{date}}' })
            : t('calendar.multiDay', { defaultValue: 'چندروزه' })}
        </span>
      )}
      {!entry.all_day && !continuation && (
        <span className="text-ink-500" dir="ltr">
          {fmtTime(entry.start_at)}–{fmtTime(entry.end_at)}
        </span>
      )}
      {!entry.all_day && continuation && (
        // The badge above already says which day it ends on; repeating the date
        // here read as «ادامه تا ۱۵ دسامبر تا ۱۵ دسامبر 12:30».
        <span className="text-ink-500" dir="ltr">
          {t('calendar.until', { defaultValue: 'تا' })} {fmtTime(entry.end_at)}
        </span>
      )}
      {entry.all_day && <span className="text-ink-500">{t('common.goal')}</span>}
      {!compact && entry.location && <span className="block truncate text-ink-500">{entry.location}</span>}
      {!!entry.labels?.length && (
        <span className="mt-1 flex flex-wrap gap-1">
          {entry.labels.slice(0, 3).map((label) => (
            <span
              key={label.id}
              className="inline-flex items-center gap-1 rounded-full border border-ink-200 px-1.5 text-[9px] text-ink-600 dark:border-white/20 dark:text-ink-600"
            >
              {/* The label colour identifies the tag; the text stays ink-600 so
                  it keeps AA contrast (a pale green on a pale chip does not). */}
              {label.color && (
                <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: label.color }} aria-hidden />
              )}
              {label.name}
            </span>
          ))}
        </span>
      )}
      {(attachedTasks > 0 || attachedNotes > 0) && (
        // What lives inside the block, at a glance — the counts come from the
        // server, so the chip never guesses from a client-side list.
        <span className="mt-1 flex items-center gap-2 text-[9px] text-ink-500" data-testid="cal-entry-attached">
          {attachedTasks > 0 && (
            <span className="inline-flex items-center gap-0.5" data-testid="cal-entry-tasks">
              <ListTodo size={10} aria-hidden />
              {attachedTasks}
            </span>
          )}
          {attachedNotes > 0 && (
            <span className="inline-flex items-center gap-0.5" data-testid="cal-entry-notes">
              <StickyNote size={10} aria-hidden />
              {attachedNotes}
            </span>
          )}
        </span>
      )}
    </button>
  );
  };

  const hours = Array.from({ length: 18 }, (_, index) => index + 6);

  return (
    <div>
      <PageHeader
        title={t('calendar.title')}
        subtitle={t('calendar.subtitle')}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex flex-wrap gap-1 rounded-xl border border-ink-200 bg-white p-1" role="group" aria-label={t('calendar.viewGroup')}>
              {VIEWS.map(({ key, icon: Icon, labelKey }) => {
                const active = view === key;
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => {
                      if (isAggregateView(key)) {
                        setAggregateAnchorKey(aggregateAnchorKey ?? dateKeyInTimeZone(anchor, aggregateTimeZone));
                      } else if (isAggregate) {
                        setAnchor(dateFromKeyLocal(anchorDateKey));
                      }
                      setView(key);
                    }}
                    aria-pressed={active}
                    data-testid={`cal-view-${key}`}
                    className={clsx(
                      'flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs transition',
                      active
                        ? 'bg-primary-600 font-semibold shadow-sm'
                        : 'text-ink-500 hover:bg-primary-50 hover:text-primary-700',
                    )}
                    style={active ? { color: 'rgb(var(--on-primary))' } : undefined}
                  >
                    <Icon size={14} aria-hidden />
                    {t(labelKey)}
                  </button>
                );
              })}
            </div>
            <button className="btn-ghost p-2" onClick={() => shift(-1)} aria-label={t('calendar.prev')} data-testid="cal-prev" type="button">
              <ChevronRight size={18} />
            </button>
            <button className="btn-ghost text-xs" onClick={() => {
                const now = new Date();
                setAnchor(now);
                setAggregateAnchorKey(dateKeyInTimeZone(now, aggregateTimeZone));
              }} type="button">
              {t('calendar.today')}
            </button>
            <button className="btn-ghost p-2" onClick={() => shift(1)} aria-label={t('calendar.next')} data-testid="cal-next" type="button">
              <ChevronLeft size={18} />
            </button>
            <button
              className={clsx('btn-ghost', planningOpen && 'bg-primary-50 text-primary-700')}
              onClick={() => setPlanningOpen(true)}
              aria-haspopup="dialog"
              aria-expanded={planningOpen}
              data-testid="cal-planning-toggle"
              type="button"
            >
              <Sparkles size={16} /> {t('calendar.planning')}
            </button>
            <button className="btn-primary" onClick={() => openCreate()} data-testid="calendar-create-block" type="button">
              <Plus size={16} /> {t('calendar.block')}
            </button>
          </div>
        }
      />

      <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-sm font-semibold text-ink-700">
          {view === 'week'
            ? t('calendar.weekRange', {
                month: fmtMonthYear(rangeStart),
                from: fmtDayNumber(rangeStart),
                to: fmtDayNumber(addDays(rangeStart, 6)),
              })
            : view === 'day'
              ? fmtLongDate(anchor)
              : summary.data?.label ?? '…'}
        </h2>
        {aggregateCalendar ? (
          <div className="flex items-center gap-2 text-xs text-ink-500">
            {(calendars.data?.length ?? 0) > 1 ? (
              <select
                className="input max-w-[220px] py-1 text-xs"
                aria-label={t('common.calendar')}
                data-testid="aggregate-calendar-select"
                value={aggregateCalendarId ?? ''}
                onChange={(event) => setSelectedAggregateCalendarId(event.target.value)}
              >
                {(calendars.data ?? []).map((calendar) => (
                  <option key={calendar.id} value={calendar.id}>{calendar.name}</option>
                ))}
              </select>
            ) : <span>{aggregateCalendar.name}</span>}
            <span>· {aggregateCalendar.timezone}</span>
          </div>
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
              goals={goals.data?.goals ?? []}
              onPickDay={(iso) => {
                setAnchor(dateFromKeyLocal(iso));
                setAggregateAnchorKey(iso);
                setView('day');
              }}
            />
          ) : view === 'season' ? (
            <SeasonView
              summary={summary.data}
              goals={goals.data?.goals ?? []}
              onPickMonth={(iso) => {
                setAnchor(dateFromKeyLocal(iso));
                setAggregateAnchorKey(iso);
                setView('month');
              }}
            />
          ) : (
            <YearView
              summary={summary.data}
              goals={goals.data?.goals ?? []}
              onPickMonth={(iso) => {
                const dateKey = iso.includes('T') ? dateKeyInTimeZone(new Date(iso), summary.data!.timezone) : iso;
                setAnchor(dateFromKeyLocal(dateKey));
                setAggregateAnchorKey(dateKey);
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
            const allDay = allDayColor(list);
            return (
              <div
                key={day.toISOString()}
                // The whole cell is a target: hover says so, and a click opens
                // the day. Entries stop propagation, so opening one still edits
                // it instead of navigating away.
                onClick={() => {
                  setAnchor(day);
                    setAggregateAnchorKey(null);
                  setView('day');
                }}
                role="button"
                tabIndex={0}
                onKeyDown={(event) => {
                  if (event.key !== 'Enter' && event.key !== ' ') return;
                  event.preventDefault();
                  setAnchor(day);
                    setAggregateAnchorKey(null);
                  setView('day');
                }}
                className="card min-h-[280px] cursor-pointer p-3 transition hover:bg-ink-50/60 lg:min-h-[calc(100vh-22rem)] dark:hover:bg-white/5"
                style={
                  allDay
                    ? {
                        // A permanent ring in the plan's own colour, the same
                        // shape as the "today" ring — inline because the colour
                        // comes from the database, not from the build.
                        // The card's own lift is kept alongside the ring.
                        boxShadow: `0 0 0 2px ${allDay}, 0 1px 2px rgba(16, 24, 40, 0.06)`,
                      }
                    : undefined
                }
                aria-label={t('calendar.openDay', { date: fmtDate(day.toISOString()), defaultValue: 'نمایش روز {{date}}' })}
                data-testid={`cal-week-day-${dayKey(day)}`}
                data-all-day-color={allDay ?? undefined}
              >
                <button
                  type="button"
                  onClick={(event) => {
                    event.stopPropagation();
                    setAnchor(day);
                    setAggregateAnchorKey(null);
                    setView('day');
                  }}
                  // Today is the whole header, not the two words inside it: a
                  // tinted, rounded button reads as one unit, and the weekday
                  // and the number keep the same ink scale in both modes. The
                  // accent-on-tint pairing is what clears AA in every palette —
                  // a filled primary button fails in the winter blue (3.98:1).
                  className={clsx(
                    'mb-2 flex w-full items-baseline justify-between rounded-xl px-2 py-1 transition',
                    !isToday && 'text-ink-500 hover:bg-ink-50 dark:hover:bg-white/5',
                  )}
                  // Today's colours are inline, resolved through the very tokens
                  // the test reads: a `text-primary-700 dark:text-primary-400`
                  // pair has two winners when both match, and in dark mode with
                  // `mode=auto` the OS preference can apply `dark:` while the
                  // attribute stays `light` — the text and the assertion then
                  // disagree. One `var()` per role, chosen by the theme state.
                  style={
                    isToday
                      ? {
                          // Opaque, not a translucent tint: a 15% wash made the
                          // measured contrast depend on whatever sat behind the
                          // header, and the number moved with the season. Solid
                          // steps keep the worst case at 7.31:1 (dark) / 5.98:1
                          // (light) across all four palettes.
                          backgroundColor: isDark ? 'rgb(var(--primary-100))' : 'rgb(var(--primary-50))',
                          color: isDark ? 'rgb(var(--primary-600))' : 'rgb(var(--primary-800))',
                          fontWeight: 600,
                        }
                      : undefined
                  }
                  aria-label={t('calendar.openDay', { date: fmtDate(day.toISOString()), defaultValue: 'نمایش روز {{date}}' })}
                  data-testid={`cal-open-day-${dayKey(day)}`}
                  data-today={isToday ? 'true' : undefined}
                >
                  <span className="text-xs font-medium">{fmtWeekday(day)}</span>
                  <span className="inline-flex h-6 min-w-6 items-center justify-center rounded-full px-1.5 text-sm font-bold">
                    {fmtDayNumber(day)}
                  </span>
                </button>
                <div className="space-y-1.5">
                  {list.map((entry) => renderEntry(entry, false, day.toDateString()))}
                  {!list.length && <p className="py-6 text-center text-[11px] text-ink-400">{t('calendar.emptyCell')}</p>}
                </div>
                <button
                  className="btn-ghost mt-2 w-full px-1 py-1 text-[11px] text-ink-400"
                  onClick={(event) => {
                    event.stopPropagation();
                    openCreate(new Date(day.getFullYear(), day.getMonth(), day.getDate(), 9, 0));
                  }}
                  type="button"
                >
                  {t('calendar.addBlock')}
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
                    {list.map((entry) => renderEntry(entry, true, anchor.toDateString()))}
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
            title={t('calendar.emptyRange')}
            hint={t('calendar.emptyRangeHint')}
            action={
              <button className="btn-soft mt-2" onClick={() => openCreate()} type="button">
                <Plus size={15} /> {t('calendar.addBlockBtn')}
              </button>
            }
          />
        </div>
      )}

      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title={t('calendar.newBlock')}
        footer={
          <>
            <button className="btn-ghost" onClick={() => setCreateOpen(false)} type="button">
              {t('common.cancel')}
            </button>
            <button
              className="btn-primary"
              onClick={() => create.mutate()}
              disabled={!form.title || !form.calendar_id || create.isPending || (form.all_day && !selectedCalendarTimeZone)}
              type="button"
            >
              {t('common.submit')}
            </button>
          </>
        }
      >
        <EntryFields
          value={form}
          autoFocus
          showAllDay
          timeZone={selectedCalendarTimeZone}
          onChange={(next) => setForm((current) => ({ ...current, ...next }))}
          extraField={
            <Field label={t('common.calendar')}>
              <select
                className="input"
                data-testid="entry-calendar-select"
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
          }
        />
        {error && <p className="mt-3 text-xs text-red-600" role="alert">{error}</p>}
      </Modal>

      {detailId && <EntryDetailPanel id={detailId} onClose={() => setDetailId(null)} />}

      <PlanningDrawer open={planningOpen} onClose={() => setPlanningOpen(false)} />
    </div>
  );
}