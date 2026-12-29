import { isToday, isTomorrow, parseISO } from 'date-fns';
import i18n, { currentLang, intlLocale } from '../i18n';
import type { EnergyLevel, EntryType, LabelFamily, PriorityLevel, TaskStatus } from './types';

export const fmtTime = (iso?: string | null): string => {
  if (!iso) return '—';
  const d = parseISO(iso);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

/**
 * Dates follow the active language's own calendar: `fa-IR` formats in the
 * Jalali calendar (دی), `en-US` in the Gregorian one (December).
 *
 * date-fns' `faIR` locale formats *Gregorian* months with Persian names, so a
 * note written on ۱ دی showed «22 دسامبر» beside the calendar's «1 دی» — one
 * screen, two calendars. Intl with the locale does what the language asks for.
 */
export const fmtDate = (iso?: string | null): string =>
  iso ? new Intl.DateTimeFormat(intlLocale(), { day: 'numeric', month: 'long' }).format(parseISO(iso)) : '—';

export const fmtDateTime = (iso?: string | null): string =>
  iso ? `${fmtDate(iso)}${currentLang() === 'en' ? ', ' : '، '}${fmtTime(iso)}` : '—';

/** Calendar/API day key in the browser's local timezone (never UTC ISO date). */
export const localDateKey = (date: Date): string => {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
};

/** Parse a date-only calendar key as local midnight, not UTC midnight. */
export const parseLocalDateKey = (key: string): Date => {
  const match = /^(\\d{4})-(\\d{2})-(\\d{2})$/.exec(key);
  if (!match) return new Date(Number.NaN);
  return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
};

/** Parse a month-only calendar key as the first day of that month locally. */
export const parseLocalMonthKey = (key: string): Date => {
  const match = /^(\\d{4})-(\\d{2})$/.exec(key);
  if (!match) return new Date(Number.NaN);
  return new Date(Number(match[1]), Number(match[2]) - 1, 1);
};

export const fmtWeekday = (date: Date): string => new Intl.DateTimeFormat(intlLocale(), { weekday: 'long' }).format(date);

export const fmtDayNumber = (date: Date): string => new Intl.DateTimeFormat(intlLocale(), { day: 'numeric' }).format(date);

export const fmtLongDate = (date: Date): string =>
  new Intl.DateTimeFormat(intlLocale(), { weekday: 'long', day: 'numeric', month: 'long' }).format(date);

export const fmtMonthYear = (date: Date): string =>
  new Intl.DateTimeFormat(intlLocale(), { month: 'long', year: 'numeric' }).format(date);

export function relativeDay(iso?: string | null): string {
  if (!iso) return i18n.t('common.noDue');
  const date = parseISO(iso);
  if (isToday(date)) return i18n.t('common.today');
  if (isTomorrow(date)) return i18n.t('common.tomorrow');
  return fmtDate(iso);
}

export const minutesLabel = (minutes?: number | null): string =>
  minutes ? i18n.t('common.minutes', { value: minutes }) : '—';

/** Human duration used by the aggregate calendar views. */
export const durationLabel = (minutes: number): string =>
  minutes >= 60
    ? i18n.t('common.hoursShort', { value: Math.round(minutes / 60) })
    : i18n.t('common.minutes', { value: minutes });

export const toLocalInput = (date: Date): string => {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(
    date.getMinutes(),
  )}`;
};

export const toDateInput = (date: Date): string => {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
};

export const startOfWeek = (date: Date): Date => {
  // Iranian week starts on Saturday (getDay(): 0=Sun … 6=Sat).
  const diff = (date.getDay() + 1) % 7;
  const start = new Date(date);
  start.setDate(date.getDate() - diff);
  start.setHours(0, 0, 0, 0);
  return start;
};

export const addDays = (date: Date, amount: number): Date => {
  const next = new Date(date);
  next.setDate(date.getDate() + amount);
  return next;
};

export const startOfDay = (date: Date): Date => {
  const next = new Date(date);
  next.setHours(0, 0, 0, 0);
  return next;
};

export const endOfDay = (date: Date): Date => {
  const next = new Date(date);
  next.setHours(23, 59, 59, 999);
  return next;
};

export const sameDay = (a: Date, b: Date): boolean =>
  a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

/* ------------------------------------------------------------------ */
/* Enum label helpers — translated at call time so a language switch  */
/* re-renders them (every caller is a React component).               */
/* ------------------------------------------------------------------ */

export const STATUS_KEYS: TaskStatus[] = [
  'INBOX',
  'READY',
  'SCHEDULED',
  'IN_PROGRESS',
  'COMPLETED',
  'BLOCKED',
  'STUCK',
  'CANCELED',
  'ARCHIVED',
];

export const ENTRY_TYPES: EntryType[] = [
  'FIXED_COMMITMENT',
  'FLEXIBLE_ACTIVITY',
  'PROTECTED_TIME',
  'SHARED_COMMITMENT',
];

export const FAMILY_KEYS: LabelFamily[] = [
  'SUBJECT',
  'PROJECT',
  'CONTEXT',
  'ENERGY',
  'TIME',
  'PRIORITY',
  'BEHAVIORAL',
  'PERSONAL',
  'CUSTOM',
];

export const statusLabel = (status: string): string => i18n.t(`status.${status}`, { defaultValue: status });
export const entryLabel = (type: string): string => i18n.t(`entry.${type}`, { defaultValue: type });
export const priorityLabel = (priority: string): string => i18n.t(`priority.${priority}`, { defaultValue: priority });
export const energyLabel = (energy: string): string => i18n.t(`energy.${energy}`, { defaultValue: energy });
export const familyLabel = (family: string): string => i18n.t(`family.${family}`, { defaultValue: family });
export const eventStatusLabel = (status: string): string => i18n.t(`eventStatus.${status}`, { defaultValue: status });
export const changeStatusLabel = (status: string): string => i18n.t(`changeStatus.${status}`, { defaultValue: status });
export const triggerLabel = (trigger: string): string => i18n.t(`trigger.${trigger}`, { defaultValue: trigger });
export const changeTypeLabel = (type: string): string => i18n.t(`changeType.${type}`, { defaultValue: type });
export const timeOfDayLabel = (key: string): string => i18n.t(`timeOfDay.${key}`, { defaultValue: key });
export const originLabel = (origin: string): string => i18n.t(`origin.${origin}`, { defaultValue: origin });
export const decisionLabel = (decision: string): string => i18n.t(`decision.${decision}`, { defaultValue: decision });
export const privacyLabel = (level: string): string => i18n.t(`privacy.${level}`, { defaultValue: level });
export const templateLabel = (template: string): string => i18n.t(`template.${template}`, { defaultValue: template });
export const entityTypeLabel = (type: string): string => i18n.t(`entityType.${type}`, { defaultValue: type });
export const seasonLabel = (season: string): string => i18n.t(`seasons.${season}`, { defaultValue: season });
export const weatherLabel = (key: string): string =>
  i18n.t(`weather.${key.replace('weather.', '')}`, { defaultValue: key });

export const ENTRY_TONES: Record<EntryType, 'brand' | 'green' | 'amber' | 'violet'> = {
  FIXED_COMMITMENT: 'brand',
  FLEXIBLE_ACTIVITY: 'green',
  PROTECTED_TIME: 'amber',
  SHARED_COMMITMENT: 'violet',
};

export const FAMILY_COLORS: Record<LabelFamily, string> = {
  SUBJECT: '#4A90E2',
  PROJECT: '#8B5CF6',
  CONTEXT: '#10B981',
  ENERGY: '#F59E0B',
  TIME: '#EF4444',
  PRIORITY: '#EAB308',
  BEHAVIORAL: '#06B6D4',
  PERSONAL: '#EC4899',
  CUSTOM: '#6B7280',
};

export const num = (value: number | string | null | undefined): number | null => {
  if (value === null || value === undefined || value === '') return null;
  const parsed = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : null;
};
