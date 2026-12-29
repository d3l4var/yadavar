import clsx from 'clsx';
import { useTranslation } from 'react-i18next';
import { CalendarDays, Flame } from 'lucide-react';
import { durationLabel, entryLabel } from '../lib/format';
import { intlLocale } from '../i18n';
import { GoalSection, goalDayColors, type CalendarGoal } from './goals/GoalSection';

export interface SummaryBucket {
  key: string;
  /** Present when the bucket follows the user's calendar (the Persian year). */
  starts_at?: string;
  entry_count: number;
  busy_minutes: number;
  by_type: Record<string, number>;
  ranges: Array<{ start: string; end: string; title: string; all_day?: boolean }>;
}

/**
 * An all-day range has no clock time to show. It says «تمام روز» instead of
 * printing the calendar-timezone midnight boundaries as if they were clock times.
 */
export const rangeText = (range: { start: string; end: string; all_day?: boolean }, allDayLabel: string, timeZone?: string) =>
  range.all_day ? allDayLabel : timeRange(range.start, range.end, timeZone);

/**
 * Consistent time display in every view: "10:00–11:00".
 * Latin digits on purpose — times are technical data and must read the same in
 * fa/en/ar, matching the week and day grids.
 */
export const timeRange = (start: string, end: string, timeZone?: string) => {
  const fmt = (iso: string) => new Intl.DateTimeFormat('en-GB', {
    ...(timeZone ? { timeZone } : {}),
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(new Date(iso));
  return `${fmt(start)}–${fmt(end)}`;
};

export interface CalendarSummary {
  view: 'month' | 'season' | 'year';
  label: string;
  calendar_id: string | null;
  timezone: string;
  timezone_source: 'calendar' | 'user' | 'default';
  season: 'spring' | 'summer' | 'autumn' | 'winter';
  hemisphere: 'north' | 'south';
  range: { start: string; end: string };
  buckets: SummaryBucket[];
  totals: { entry_count: number; busy_minutes: number; days_with_entries: number; by_type: Record<string, number> };
}

const MONTH_LABEL = (key: string) => {
  const [year, month] = key.split('-').map(Number);
  return new Intl.DateTimeFormat(intlLocale(), { month: 'long', year: 'numeric' }).format(new Date(Date.UTC(year, month - 1, 1)));
};

const SHORT_MONTH = (key: string) => {
  const [year, month] = key.split('-').map(Number);
  return new Intl.DateTimeFormat(intlLocale(), { month: 'short' }).format(new Date(Date.UTC(year, month - 1, 1)));
};

/**
 * A month bucket's name. When the bucket carries `starts_at` the label comes from
 * that instant, so a Persian-year bucket reads «فروردین» instead of being parsed
 * as a Gregorian year/month pair.
 */
const monthName = (bucket: SummaryBucket, style: 'long' | 'short', timeZone = 'UTC') =>
  bucket.starts_at
    ? new Intl.DateTimeFormat(intlLocale(), { month: style, timeZone }).format(new Date(bucket.starts_at))
    : style === 'long'
      ? MONTH_LABEL(bucket.key)
      : SHORT_MONTH(bucket.key);

const DAY_NUMBER = (key: string) => {
  const [year, month, day] = key.split('-').map(Number);
  return new Intl.DateTimeFormat(intlLocale(), { day: 'numeric' }).format(new Date(Date.UTC(year, month - 1, day)));
};

/** Saturday-first weekday initials for the active locale. */
const weekdayInitials = (): string[] => {
  const formatter = new Intl.DateTimeFormat(intlLocale(), { weekday: 'narrow' });
  // 2024-01-06 is a Saturday; walk forward seven days.
  const base = Date.UTC(2024, 0, 6);
  return Array.from({ length: 7 }, (_, index) => formatter.format(new Date(base + index * 86_400_000)));
};

/** Month grid — one cell per day, tinted by how busy the day is, ringed by the goal it hosts. */
export function MonthView({
  summary,
  goals = [],
  onPickDay,
}: {
  summary: CalendarSummary;
  goals?: CalendarGoal[];
  onPickDay: (iso: string) => void;
}) {
  const { t } = useTranslation();
  const buckets = summary.buckets;
  const max = Math.max(1, ...buckets.map((b) => b.busy_minutes));
  const first = buckets[0]?.key;
  if (!first) return null;
  const [fy, fm, fd] = first.split('-').map(Number);
  const startWeekday = (new Date(Date.UTC(fy, fm - 1, fd)).getUTCDay() + 1) % 7; // Saturday-first
  const blanks = Array.from({ length: startWeekday });
  const weekdays = weekdayInitials();
  // The month view's visual change: a day a goal spans carries that goal's own
  // colour as a ring — the same language as the week grid's all-day ring, so
  // the commitment reads through both horizons without learning new shapes.
  const rings = goalDayColors(goals, summary.timezone);
  const todayParts = new Intl.DateTimeFormat('en-CA', {
    timeZone: summary.timezone, year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(new Date());
  const todayKey = `${todayParts.find((part) => part.type === 'year')?.value}-${todayParts.find((part) => part.type === 'month')?.value}-${todayParts.find((part) => part.type === 'day')?.value}`;

  return (
    <div className="space-y-3">
      <div className="card p-3">
        <div className="mb-2 grid grid-cols-7 gap-1 text-center text-[11px] text-ink-400">
          {weekdays.map((day, index) => (
            <span key={`${day}-${index}`}>{day}</span>
          ))}
        </div>
        <div className="grid grid-cols-7 gap-1">
          {blanks.map((_, index) => (
            <span key={`blank-${index}`} />
          ))}
          {buckets.map((bucket) => {
            const intensity = bucket.busy_minutes / max;
            const today = bucket.key === todayKey;
            const ring = rings.get(bucket.key);
            return (
              <button
                key={bucket.key}
                type="button"
                onClick={() => onPickDay(bucket.key)}
                className={clsx(
                  'flex min-h-[64px] flex-col items-start justify-between rounded-lg border p-1.5 text-end transition hover:border-primary-400',
                  today ? 'border-primary-500' : 'border-ink-200',
                )}
                style={
                  ring
                    ? // The goal's ring replaces the flat border so the day reads as
                      // "inside a commitment" even at a glance; today keeps its
                      // primary ring stacked on top of it.
                      {
                        boxShadow: today
                          ? `0 0 0 2px ${ring}, 0 0 0 4px rgb(var(--primary-500))`
                          : `0 0 0 2px ${ring}`,
                        background: intensity > 0 ? `rgb(var(--primary-500) / ${0.06 + intensity * 0.22})` : undefined,
                      }
                    : today
                      ? { boxShadow: '0 0 0 2px rgb(var(--primary-500))' }
                      : intensity > 0
                        ? { background: `rgb(var(--primary-500) / ${0.06 + intensity * 0.22})` }
                        : undefined
                }
                aria-label={
                  ring
                    ? t('calendarViews.monthGoalCellAria', { key: bucket.key, count: bucket.entry_count })
                    : t('calendarViews.monthCellAria', { key: bucket.key, count: bucket.entry_count })
                }
                data-goal-color={ring ?? undefined}
              >
                <span className={clsx('text-xs', today ? 'font-bold text-primary-700' : 'text-ink-600')}>
                  {DAY_NUMBER(bucket.key)}
                </span>
                {bucket.entry_count > 0 && (
                  <span className="w-full space-y-0.5 text-[10px] leading-tight text-ink-500">
                    {(bucket.ranges ?? []).slice(0, 2).map((range) => (
                      <span key={range.start} className="block truncate" dir="ltr">
                        {rangeText(range, t('calendarViews.allDay'), summary.timezone)}
                      </span>
                    ))}
                    {bucket.entry_count > 2 && <span className="block text-ink-400">+{bucket.entry_count - 2}</span>}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>
      <GoalSection goals={goals} timeZone={summary.timezone} />
    </div>
  );
}

/** Season view — the three months of the meteorological season side by side, plus the season's goals. */
export function SeasonView({
  summary,
  goals = [],
  onPickMonth,
}: {
  summary: CalendarSummary;
  goals?: CalendarGoal[];
  onPickMonth: (iso: string) => void;
}) {
  const { t } = useTranslation();
  const max = Math.max(1, ...summary.buckets.map((b) => b.busy_minutes));
  return (
    <div className="space-y-3">
      <div className="card flex flex-wrap items-center justify-between gap-2 p-4">
        <div>
          <p className="text-sm font-semibold text-ink-800">
            {t('calendarViews.seasonHeader', { season: t(`seasons.${summary.season}`), month: summary.label.split('-')[1] })}
          </p>
          <p className="text-[11px] text-ink-400">
            {t('calendarViews.hemisphereLine', {
              hemisphere: summary.hemisphere === 'south' ? t('common.south') : t('common.north'),
              blocks: summary.totals.entry_count,
              hours: durationLabel(summary.totals.busy_minutes),
              days: summary.totals.days_with_entries,
            })}
          </p>
        </div>
        <div className="flex items-center gap-1 text-xs text-ink-500">
          <Flame size={14} className="text-primary-500" aria-hidden />
          {t('calendarViews.busiestMonth')}
        </div>
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        {summary.buckets.map((bucket) => {
          const intensity = bucket.busy_minutes / max;
          return (
            <button
              key={bucket.key}
              type="button"
              onClick={() => onPickMonth(bucket.starts_at ?? `${bucket.key}-01`)}
              className="card p-4 text-end transition hover:border-primary-300"
              style={{ background: `rgb(var(--primary-500) / ${0.04 + intensity * 0.16})` }}
            >
              <p className="text-sm font-medium text-ink-800">{monthName(bucket, 'long', summary.timezone)}</p>
              <p className="mt-1 text-xs text-ink-500">
                {bucket.entry_count} · {durationLabel(bucket.busy_minutes)}
              </p>
              <div className="mt-1.5 space-y-0.5 text-[10px] text-ink-500">
                {(bucket.ranges ?? []).slice(0, 3).map((range) => (
                  <p key={range.start} className="truncate">
                    <span dir="ltr">{rangeText(range, t('calendarViews.allDay'), summary.timezone)}</span> — {range.title}
                  </p>
                ))}
              </div>
              <div className="mt-2 flex flex-wrap gap-1">
                {Object.entries(bucket.by_type).map(([type, count]) => (
                  <span key={type} className="rounded-full bg-white/70 px-1.5 py-0.5 text-[10px] text-ink-600">
                    {entryLabel(type)}: {count}
                  </span>
                ))}
              </div>
            </button>
          );
        })}
      </div>
      <GoalSection goals={goals} timeZone={summary.timezone} />
    </div>
  );
}

/** Year view — twelve months as a heatmap, plus the year's goals. */
export function YearView({
  summary,
  goals = [],
  onPickMonth,
}: {
  summary: CalendarSummary;
  goals?: CalendarGoal[];
  onPickMonth: (iso: string) => void;
}) {
  const { t } = useTranslation();
  const max = Math.max(1, ...summary.buckets.map((b) => b.busy_minutes));
  return (
    <div className="space-y-3">
      <div className="card flex flex-wrap items-center justify-between gap-2 p-4">
        <div>
          <p className="text-sm font-semibold text-ink-800">{t('calendarViews.yearLabel', { year: summary.label })}</p>
          <p className="text-[11px] text-ink-400">
            {t('calendarViews.yearStats', {
              blocks: summary.totals.entry_count,
              hours: durationLabel(summary.totals.busy_minutes),
              days: summary.totals.days_with_entries,
            })}
          </p>
        </div>
        <div className="flex items-center gap-1 text-[11px] text-ink-400">
          <CalendarDays size={14} aria-hidden />
          {t('calendarViews.intensityLegend')}
        </div>
      </div>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4" data-testid="year-months">
        {summary.buckets.map((bucket) => {
          const intensity = bucket.busy_minutes / max;
          return (
            <button
              key={bucket.key}
              type="button"
              onClick={() => onPickMonth(bucket.starts_at ?? `${bucket.key}-01`)}
              className="rounded-xl border border-ink-200 p-3 text-end transition hover:border-primary-300"
              style={{ background: `rgb(var(--primary-500) / ${0.04 + intensity * 0.3})` }}
            >
              <p className="text-xs font-medium text-ink-700">{monthName(bucket, 'short', summary.timezone)}</p>
              <p className="mt-1 text-lg font-semibold text-ink-900">{bucket.entry_count}</p>
              <p className="text-[10px] text-ink-500">{durationLabel(bucket.busy_minutes)}</p>
              {bucket.ranges?.[0] && (
                <p className="mt-1 truncate text-[10px] text-ink-400" dir="ltr">
                  {rangeText(bucket.ranges[0], t('calendarViews.allDay'), summary.timezone)}
                </p>
              )}
            </button>
          );
        })}
      </div>
      <GoalSection goals={goals} timeZone={summary.timezone} />
    </div>
  );
}