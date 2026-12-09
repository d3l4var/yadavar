import clsx from 'clsx';
import { CalendarDays, Flame } from 'lucide-react';

export interface SummaryBucket {
  key: string;
  entry_count: number;
  busy_minutes: number;
  by_type: Record<string, number>;
}

export interface CalendarSummary {
  view: 'month' | 'season' | 'year';
  label: string;
  season: 'spring' | 'summer' | 'autumn' | 'winter';
  hemisphere: 'north' | 'south';
  range: { start: string; end: string };
  buckets: SummaryBucket[];
  totals: { entry_count: number; busy_minutes: number; days_with_entries: number; by_type: Record<string, number> };
}

export const SEASON_LABEL: Record<CalendarSummary['season'], string> = {
  spring: 'بهار',
  summer: 'تابستان',
  autumn: 'پاییز',
  winter: 'زمستان',
};

const MONTH_LABEL = (key: string) => {
  const [year, month] = key.split('-').map(Number);
  return new Intl.DateTimeFormat('fa-IR', { month: 'long', year: 'numeric' }).format(new Date(Date.UTC(year, month - 1, 1)));
};

const SHORT_MONTH = (key: string) => {
  const [year, month] = key.split('-').map(Number);
  return new Intl.DateTimeFormat('fa-IR', { month: 'short' }).format(new Date(Date.UTC(year, month - 1, 1)));
};

const DAY_NUMBER = (key: string) => {
  const [year, month, day] = key.split('-').map(Number);
  return new Intl.DateTimeFormat('fa-IR', { day: 'numeric' }).format(new Date(Date.UTC(year, month - 1, day)));
};

const WEEKDAYS = ['ش', 'ی', 'د', 'س', 'چ', 'پ', 'ج'];

const hours = (minutes: number) => (minutes >= 60 ? `${Math.round(minutes / 60)} ساعت` : `${minutes} دقیقه`);

/** Month grid — one cell per day, tinted by how busy the day is. */
export function MonthView({ summary, onPickDay }: { summary: CalendarSummary; onPickDay: (iso: string) => void }) {
  const buckets = summary.buckets;
  const max = Math.max(1, ...buckets.map((b) => b.busy_minutes));
  const first = buckets[0]?.key;
  if (!first) return null;
  const [fy, fm, fd] = first.split('-').map(Number);
  const startWeekday = (new Date(Date.UTC(fy, fm - 1, fd)).getUTCDay() + 1) % 7; // Saturday-first
  const blanks = Array.from({ length: startWeekday });

  return (
    <div className="card p-3">
      <div className="mb-2 grid grid-cols-7 gap-1 text-center text-[11px] text-ink-400">
        {WEEKDAYS.map((day) => (
          <span key={day}>{day}</span>
        ))}
      </div>
      <div className="grid grid-cols-7 gap-1">
        {blanks.map((_, index) => (
          <span key={`blank-${index}`} />
        ))}
        {buckets.map((bucket) => {
          const intensity = bucket.busy_minutes / max;
          const today = bucket.key === new Date().toISOString().slice(0, 10);
          return (
            <button
              key={bucket.key}
              type="button"
              onClick={() => onPickDay(bucket.key)}
              className={clsx(
                'flex min-h-[64px] flex-col items-start justify-between rounded-lg border p-1.5 text-right transition hover:border-primary-400',
                today ? 'border-primary-500 ring-1 ring-primary-300' : 'border-ink-200',
              )}
              style={intensity > 0 ? { background: `rgb(var(--primary-500) / ${0.06 + intensity * 0.22})` } : undefined}
              aria-label={`${bucket.key} — ${bucket.entry_count} بلوک`}
            >
              <span className={clsx('text-xs', today ? 'font-bold text-primary-700' : 'text-ink-600')}>{DAY_NUMBER(bucket.key)}</span>
              {bucket.entry_count > 0 && (
                <span className="text-[10px] text-ink-500">
                  {bucket.entry_count} · {hours(bucket.busy_minutes)}
                </span>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** Season view — the three months of the meteorological season side by side. */
export function SeasonView({ summary, onPickMonth }: { summary: CalendarSummary; onPickMonth: (iso: string) => void }) {
  const max = Math.max(1, ...summary.buckets.map((b) => b.busy_minutes));
  return (
    <div className="space-y-3">
      <div className="card flex flex-wrap items-center justify-between gap-2 p-4">
        <div>
          <p className="text-sm font-semibold text-ink-800">
            {SEASON_LABEL[summary.season]} {summary.label.split('-')[1]}
          </p>
          <p className="text-[11px] text-ink-400">
            نیم‌کرهٔ {summary.hemisphere === 'south' ? 'جنوبی' : 'شمالی'} · {summary.totals.entry_count} بلوک ·{' '}
            {hours(summary.totals.busy_minutes)} · {summary.totals.days_with_entries} روز دارای برنامه
          </p>
        </div>
        <div className="flex items-center gap-1 text-xs text-ink-500">
          <Flame size={14} className="text-primary-500" aria-hidden />
          شلوغ‌ترین ماه
        </div>
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        {summary.buckets.map((bucket) => {
          const intensity = bucket.busy_minutes / max;
          return (
            <button
              key={bucket.key}
              type="button"
              onClick={() => onPickMonth(`${bucket.key}-01`)}
              className="card p-4 text-right transition hover:border-primary-300"
              style={{ background: `rgb(var(--primary-500) / ${0.04 + intensity * 0.16})` }}
            >
              <p className="text-sm font-medium text-ink-800">{MONTH_LABEL(bucket.key)}</p>
              <p className="mt-1 text-xs text-ink-500">
                {bucket.entry_count} بلوک · {hours(bucket.busy_minutes)}
              </p>
              <div className="mt-2 flex flex-wrap gap-1">
                {Object.entries(bucket.by_type).map(([type, count]) => (
                  <span key={type} className="rounded-full bg-white/70 px-1.5 py-0.5 text-[10px] text-ink-600">
                    {type}: {count}
                  </span>
                ))}
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** Year view — twelve months as a heatmap. */
export function YearView({ summary, onPickMonth }: { summary: CalendarSummary; onPickMonth: (iso: string) => void }) {
  const max = Math.max(1, ...summary.buckets.map((b) => b.busy_minutes));
  return (
    <div className="space-y-3">
      <div className="card flex flex-wrap items-center justify-between gap-2 p-4">
        <div>
          <p className="text-sm font-semibold text-ink-800">سال {summary.label}</p>
          <p className="text-[11px] text-ink-400">
            {summary.totals.entry_count} بلوک · {hours(summary.totals.busy_minutes)} · {summary.totals.days_with_entries} روز دارای برنامه
          </p>
        </div>
        <div className="flex items-center gap-1 text-[11px] text-ink-400">
          <CalendarDays size={14} aria-hidden />
          شدت رنگ = زمان اشغال‌شده
        </div>
      </div>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
        {summary.buckets.map((bucket) => {
          const intensity = bucket.busy_minutes / max;
          return (
            <button
              key={bucket.key}
              type="button"
              onClick={() => onPickMonth(`${bucket.key}-01`)}
              className="rounded-xl border border-ink-200 p-3 text-right transition hover:border-primary-300"
              style={{ background: `rgb(var(--primary-500) / ${0.04 + intensity * 0.3})` }}
            >
              <p className="text-xs font-medium text-ink-700">{SHORT_MONTH(bucket.key)}</p>
              <p className="mt-1 text-lg font-semibold text-ink-900">{bucket.entry_count}</p>
              <p className="text-[10px] text-ink-500">{hours(bucket.busy_minutes)}</p>
            </button>
          );
        })}
      </div>
    </div>
  );
}
