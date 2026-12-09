import { format, isToday, isTomorrow, parseISO } from 'date-fns';
import { faIR } from 'date-fns/locale';
import type { EnergyLevel, EntryType, LabelFamily, PriorityLevel } from './types';

export const fmtTime = (iso?: string | null): string => (iso ? format(parseISO(iso), 'HH:mm') : '—');

export const fmtDate = (iso?: string | null): string =>
  iso ? format(parseISO(iso), 'd MMMM', { locale: faIR }) : '—';

export const fmtDateTime = (iso?: string | null): string =>
  iso ? format(parseISO(iso), 'd MMM، HH:mm', { locale: faIR }) : '—';

export const fmtWeekday = (date: Date): string => new Intl.DateTimeFormat('fa-IR', { weekday: 'long' }).format(date);

export const fmtDayNumber = (date: Date): string => new Intl.DateTimeFormat('fa-IR', { day: 'numeric' }).format(date);

export const fmtLongDate = (date: Date): string =>
  new Intl.DateTimeFormat('fa-IR', { weekday: 'long', day: 'numeric', month: 'long' }).format(date);

export const fmtMonthYear = (date: Date): string =>
  new Intl.DateTimeFormat('fa-IR', { month: 'long', year: 'numeric' }).format(date);

export function relativeDay(iso?: string | null): string {
  if (!iso) return 'بدون موعد';
  const date = parseISO(iso);
  if (isToday(date)) return 'امروز';
  if (isTomorrow(date)) return 'فردا';
  return fmtDate(iso);
}

export const minutesLabel = (minutes?: number | null): string => (minutes ? `${minutes} دقیقه` : '—');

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

export const STATUS_LABELS: Record<string, string> = {
  INBOX: 'صندوق ورودی',
  READY: 'آماده',
  SCHEDULED: 'زمان‌بندی‌شده',
  IN_PROGRESS: 'در حال انجام',
  COMPLETED: 'انجام‌شده',
  BLOCKED: 'مسدود',
  STUCK: 'متوقف',
  CANCELED: 'لغو‌شده',
  ARCHIVED: 'بایگانی',
};

export const ENTRY_LABELS: Record<EntryType, string> = {
  FIXED_COMMITMENT: 'تعهد ثابت',
  FLEXIBLE_ACTIVITY: 'فعالیت شناور',
  PROTECTED_TIME: 'زمان محافظت‌شده',
  SHARED_COMMITMENT: 'تعهد مشترک',
};

export const ENTRY_TONES: Record<EntryType, 'brand' | 'green' | 'amber' | 'violet'> = {
  FIXED_COMMITMENT: 'brand',
  FLEXIBLE_ACTIVITY: 'green',
  PROTECTED_TIME: 'amber',
  SHARED_COMMITMENT: 'violet',
};

export const PRIORITY_LABELS: Record<PriorityLevel, string> = { LOW: 'کم', MEDIUM: 'متوسط', HIGH: 'زیاد' };
export const ENERGY_LABELS: Record<EnergyLevel, string> = { LOW: 'انرژی کم', MEDIUM: 'انرژی متوسط', HIGH: 'انرژی زیاد' };

export const FAMILY_LABELS: Record<LabelFamily, string> = {
  SUBJECT: 'موضوعی',
  PROJECT: 'پروژه‌ای',
  CONTEXT: 'زمینه‌ای',
  ENERGY: 'انرژی',
  TIME: 'زمانی',
  PRIORITY: 'اولویتی',
  BEHAVIORAL: 'رفتاری',
  PERSONAL: 'شخصی',
  CUSTOM: 'سفارشی',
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

export const EVENT_STATUS_LABELS: Record<string, string> = {
  SUGGESTED: 'پیشنهادی',
  TENTATIVE: 'احتمالی',
  CONFIRMED: 'قطعی',
  IN_PROGRESS: 'در جریان',
  COMPLETED: 'انجام‌شده',
  CANCELED: 'لغو‌شده',
  ARCHIVED: 'بایگانی',
};

export const CHANGE_STATUS_LABELS: Record<string, string> = {
  PROPOSED: 'پیشنهاد',
  AUTO_APPROVED: 'تأیید خودکار',
  PENDING_USER: 'در انتظار تو',
  APPROVED: 'تأییدشده',
  REJECTED: 'ردشده',
  APPLIED: 'اعمال‌شده',
};

export const TRIGGER_LABELS: Record<string, string> = {
  DELAY: 'تأخیر',
  CANCEL: 'لغو',
  RESCHEDULE: 'زمان‌بندی مجدد',
  CAPACITY_CHANGE: 'تغییر ظرفیت',
  USER_REQUEST: 'درخواست من',
};

export const CHANGE_TYPE_LABELS: Record<string, string> = {
  MOVE: 'جابه‌جایی',
  RESCHEDULE: 'زمان‌بندی مجدد',
  SPLIT: 'تقسیم',
  DELETE: 'حذف',
  INSERT: 'افزودن',
};

export const TIME_OF_DAY_LABELS: Record<string, string> = {
  morning: 'صبح',
  afternoon: 'بعدازظهر',
  evening: 'عصر',
  night: 'شب',
};

export const num = (value: number | string | null | undefined): number | null => {
  if (value === null || value === undefined || value === '') return null;
  const parsed = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : null;
};
