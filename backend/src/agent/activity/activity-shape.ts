/**
 * Activity shape — one line in, structured details out (deterministic, no model).
 *
 * The user types one sentence such as «فردا ساعت ۵ عصر جلسه با علی در دفتر» and
 * the assistant must pull out the four things that make the request actionable:
 *
 *   کار      → `title`              (what is to be done)
 *   فعالیت   → `activity`           (meeting, call, errand, focus, exercise, personal)
 *   زمان     → `when`               (start/end instants in the user's timezone)
 *   مکان     → `where`              (a place for an event, a context for a task)
 *
 * Whatever is absent is listed in `missing`. The chat keeps the conversation
 * going on the first missing detail, and the same list is what the background
 * follow-up sweep remembers when the conversation is cut short.
 *
 * Everything here is pure: `now` and the user's UTC offset are passed in, so the
 * same sentence always yields the same shape and the tests can pin the clock.
 */

export type ActivityKind = 'task' | 'event' | 'note';

export type ActivityType = 'meeting' | 'call' | 'errand' | 'focus' | 'exercise' | 'personal';

export type MissingDetail = 'title' | 'activity' | 'when' | 'where';

export interface ActivityWhen {
  /** ISO instant the activity starts; for an all-day item, local midnight of that day. */
  start: string;
  /** ISO instant it ends: start + duration, start + 1h default, or the end of an all-day day. */
  end: string;
  all_day: boolean;
  /** Local civil date in the user's timezone (YYYY-MM-DD). */
  date: string;
}

export interface ActivityShape {
  kind: ActivityKind;
  /** «کار» — the sentence with the time/place/duration phrases taken out. */
  title: string;
  /** «فعالیت» — null when no cue was recognised. */
  activity: ActivityType | null;
  /** «زمان» — null when the sentence has no date or clock time. */
  when: ActivityWhen | null;
  /** «مکان» — the place (event) or context (task). */
  where: string | null;
  duration_minutes: number | null;
  /** The main details this sentence does not carry yet, in the order to ask them. */
  missing: MissingDetail[];
}

export interface ExtractOptions {
  now: Date;
  /** The user's timezone offset from UTC in minutes (Tehran = +210). */
  utcOffsetMinutes: number;
}

const PERSIAN_DIGITS = '۰۱۲۳۴۵۶۷۸۹';
const ARABIC_DIGITS = '٠١٢٣٤٥٦٧٨٩';

/** 1:1 character mapping (same length), so spans found on the normalised text slice the original. */
export function normalizeDigits(text: string): string {
  let out = '';
  for (const ch of text) {
    const fa = PERSIAN_DIGITS.indexOf(ch);
    const ar = ARABIC_DIGITS.indexOf(ch);
    out += fa >= 0 ? String(fa) : ar >= 0 ? String(ar) : ch;
  }
  return out;
}

function normalize(text: string): string {
  return normalizeDigits(text).replace(/ي/g, 'ی').replace(/ك/g, 'ک').replace(/\u200c/g, ' ').replace(/[ \t]+/g, ' ');
}

// ---------- local civil time helpers ----------------------------------------

interface Civil {
  y: number;
  m: number;
  d: number;
  h: number;
  min: number;
  dow: number;
}

function civilOf(instant: Date, offsetMinutes: number): Civil {
  const local = new Date(instant.getTime() + offsetMinutes * 60_000);
  return {
    y: local.getUTCFullYear(),
    m: local.getUTCMonth(),
    d: local.getUTCDate(),
    h: local.getUTCHours(),
    min: local.getUTCMinutes(),
    dow: local.getUTCDay(),
  };
}

function addDays(civil: Civil, days: number): Civil {
  const moved = new Date(Date.UTC(civil.y, civil.m, civil.d + days));
  return {
    y: moved.getUTCFullYear(),
    m: moved.getUTCMonth(),
    d: moved.getUTCDate(),
    h: civil.h,
    min: civil.min,
    dow: moved.getUTCDay(),
  };
}

function toInstant(civil: { y: number; m: number; d: number }, hour: number, minute: number, offsetMinutes: number): Date {
  return new Date(Date.UTC(civil.y, civil.m, civil.d, hour, minute) - offsetMinutes * 60_000);
}

function isoDate(civil: { y: number; m: number; d: number }): string {
  return `${civil.y}-${String(civil.m + 1).padStart(2, '0')}-${String(civil.d).padStart(2, '0')}`;
}

// ---------- vocabulary -------------------------------------------------------

/** JS weekday (Sunday = 0). Persian week starts on Saturday. */
const WEEKDAYS: Array<[RegExp, number]> = [
  [/(?:^|[\s،.,؛:!?])(?:یکشنبه|یک شنبه)(?=$|[\s،.,؛:!?])/, 0],
  [/(?:^|[\s،.,؛:!?])(?:دوشنبه|دو شنبه)(?=$|[\s،.,؛:!?])/, 1],
  [/(?:^|[\s،.,؛:!?])(?:سه‌شنبه|سه شنبه|سهشنبه)(?=$|[\s،.,؛:!?])/, 2],
  [/(?:^|[\s،.,؛:!?])(?:چهارشنبه|چهار شنبه|چارشنبه)(?=$|[\s،.,؛:!?])/, 3],
  [/(?:^|[\s،.,؛:!?])(?:پنجشنبه|پنج شنبه|پنج‌شنبه)(?=$|[\s،.,؛:!?])/, 4],
  [/(?:^|[\s،.,؛:!?])(?:جمعه)(?=$|[\s،.,؛:!?])/, 5],
  [/(?:^|[\s،.,؛:!?])(?:شنبه)(?=$|[\s،.,؛:!?])/, 6],
  [/\b(?:sunday)\b/i, 0],
  [/\b(?:monday)\b/i, 1],
  [/\b(?:tuesday)\b/i, 2],
  [/\b(?:wednesday)\b/i, 3],
  [/\b(?:thursday)\b/i, 4],
  [/\b(?:friday)\b/i, 5],
  [/\b(?:saturday)\b/i, 6],
];

const ACTIVITY_CUES: Array<[ActivityType, RegExp]> = [
  ['meeting', /(?:^|[\s،.,؛:!?])(?:جلسه|جلسات|ملاقات|قرار|میتینگ|meeting|meet|appointment)(?=$|[\s،.,؛:!?]|ی\b|ای\b)/],
  ['call', /(?:^|[\s،.,؛:!?])(?:تماس|زنگ|تلفن|call|phone)(?=$|[\s،.,؛:!?])/],
  ['errand', /(?:^|[\s،.,؛:!?])(?:خرید|بانک|پست|داروخانه|اداری|خریدار|errand|shopping|buy|groceries)(?=$|[\s،.,؛:!?]|ی\b)/],
  ['focus', /(?:^|[\s،.,؛:!?])(?:مطالعه|تمرکز|گزارش|پروژه|کدنویسی|بنویسم|ساخت|study|focus|report|project|write|code)(?=$|[\s،.,؛:!?])/],
  ['exercise', /(?:^|[\s،.,؛:!?])(?:ورزش|پیاده\s?روی|باشگاه|دویدن|شنا|gym|run|walk|workout)(?=$|[\s،.,؛:!?])/],
  ['personal', /(?:^|[\s،.,؛:!?])(?:خانه|نظافت|آشپزی|استراحت|خواب|شخصی|personal|home|cleaning|cook|rest)(?=$|[\s،.,؛:!?])/],
];

const NOTE_CUE = /(?:^|[\s،.,؛:!?])(?:یادداشت|بنویس|ثبت کن|ثبتش کن|یادداشت کن|note|jot|write down)(?=$|[\s،.,؛:!?])/;
const EVENT_CUES = /(?:^|[\s،.,؛:!?])(?:جلسه|ملاقات|قرار|میتینگ|تماس|meeting|appointment|call)(?=$|[\s،.,؛:!?]|ی\b|ای\b)/;

const PLACE_STOP = new Set([
  'و', 'که', 'با', 'برای', 'تا', 'بعد', 'قبل', 'امروز', 'فردا', 'پس', 'پسفردا', 'امشب', 'ساعت', 'دقیقه', 'دقیقه‌ای',
  'صبح', 'ظهر', 'عصر', 'شب', 'روز', 'هفته', 'لطفا', 'لطفاً', 'باید', 'میخواهم', 'میخوام', 'انجام', 'بدم', 'بده', 'کنم',
  'کن', 'باشه', 'رو', 'را', 'می', 'خوام', 'هست', 'بود', 'شد', 'بکن', 'بزن', 'برم', 'بریم',
  'and', 'with', 'for', 'to', 'on', 'at', 'in', 'tomorrow', 'today', 'tonight', 'next', 'this', 'am', 'pm', 'the',
]);
const PLACE_TIME_WORDS = new Set(['ساعت', 'الان', 'الآن', 'حالا', 'وقت', 'دقیقه', 'صبح', 'ظهر', 'عصر', 'شب', 'امروز', 'فردا', 'now', 'noon', 'midnight']);

const FILLER_PREFIX = /^(?:لطفا|لطفاً|یادم باشه|یادم باشد|یادآوری کن|یادآوری|باید|میخواهم|میخوام|می‌خوام|please|remind me to|remind me|i need to|i have to|can you)\s+/i;

// ---------- pieces -----------------------------------------------------------

interface Span {
  start: number;
  end: number;
}

interface TimePiece {
  span: Span;
  hour: number;
  minute: number;
}

interface DayPiece {
  span: Span;
  deltaDays: number;
}

interface DurationPiece {
  span: Span;
  minutes: number;
}

interface PlacePiece {
  span: Span;
  place: string;
}

function findTime(norm: string): TimePiece | null {
  const patterns: Array<{ re: RegExp; group: 'fa' | 'colon-fa' | 'en' }> = [
    { re: /ساعت\s*(\d{1,2})(?::(\d{2}))?\s*(صبح|ظهر|بعد از ظهر|بعدازظهر|عصر|شب)?/g, group: 'fa' },
    { re: /(?:^|\D)(\d{1,2}):(\d{2})\s*(صبح|ظهر|بعد از ظهر|بعدازظهر|عصر|شب)?(?!\d)/g, group: 'colon-fa' },
    { re: /(?:^|\D)(\d{1,2})(?::(\d{2}))?\s*(am|pm)(?!\w)/gi, group: 'en' },
  ];
  for (const { re, group } of patterns) {
    const match = re.exec(norm);
    if (!match) continue;
    const hourRaw = Number(match[1]);
    const minute = match[2] ? Number(match[2]) : 0;
    if (hourRaw > 24 || minute > 59) continue;
    const period = (match[3] ?? '').trim().toLowerCase();
    let hour = hourRaw;
    if (group === 'en') {
      if (period === 'pm' && hour < 12) hour += 12;
      if (period === 'am' && hour === 12) hour = 0;
    } else if (period === 'صبح') {
      if (hour === 12) hour = 0;
    } else if (period === 'ظهر') {
      if (hour >= 1 && hour < 11) hour += 12;
    } else if (period === 'عصر' || period === 'شب' || period === 'بعد از ظهر' || period === 'بعدازظهر') {
      if (hour < 12) hour += 12;
    }
    if (hour > 24) continue;
    const startIndex = match[0].length - match[0].trimStart().length;
    let spanStart = match.index + startIndex;
    let adjusted = hour;
    if (!period) {
      // «صبح ساعت ۹» — the period word sits in front of the clock time.
      const before = norm.slice(0, spanStart);
      const prefix = /(?:بعد از ظهر|بعدازظهر|صبح|ظهر|عصر|شب)\s*$/.exec(before);
      if (prefix) {
        const word = prefix[0].trim();
        spanStart -= prefix[0].length;
        if (word === 'صبح' && adjusted === 12) adjusted = 0;
        else if (word === 'ظهر' && adjusted >= 1 && adjusted < 11) adjusted += 12;
        else if ((word === 'عصر' || word === 'شب' || word === 'بعد از ظهر' || word === 'بعدازظهر') && adjusted < 12) adjusted += 12;
      }
    }
    return {
      span: { start: spanStart, end: match.index + match[0].length },
      hour: adjusted === 24 ? 0 : adjusted,
      minute,
    };
  }
  return null;
}

function findDay(norm: string, todayDow: number): DayPiece | null {
  const fixed: Array<[RegExp, number]> = [
    [/(?:^|[\s،.,؛:!?])(?:پس فردا|پسفردا|پس‌فردا)(?=$|[\s،.,؛:!?])/, 2],
    [/(?:^|[\s،.,؛:!?])(?:فردا|tomorrow)(?=$|[\s،.,؛:!?])/, 1],
    [/(?:^|[\s،.,؛:!?])(?:امروز|امشب|today|tonight)(?=$|[\s،.,؛:!?])/, 0],
    [/(?:^|[\s،.,؛:!?])(?:دیروز|yesterday)(?=$|[\s،.,؛:!?])/, -1],
    [/(?:^|[\s،.,؛:!?])(?:هفته (?:ی )?(?:آینده|بعد)|next week)(?=$|[\s،.,؛:!?])/, 7],
  ];
  for (const [re, delta] of fixed) {
    const match = re.exec(norm);
    if (!match) continue;
    const lead = match[0].length - match[0].trimStart().length;
    return { span: { start: match.index + lead, end: match.index + match[0].length }, deltaDays: delta };
  }
  // weekday: next occurrence, today included
  for (const [re, dow] of WEEKDAYS) {
    const match = re.exec(norm);
    if (!match) continue;
    const lead = match[0].length - match[0].trimStart().length;
    const delta = (dow - todayDow + 7) % 7;
    return { span: { start: match.index + lead, end: match.index + match[0].length }, deltaDays: delta };
  }
  return null;
}

function findDuration(norm: string): DurationPiece | null {
  const half = /نیم ساعت|half an hour/.exec(norm);
  if (half) return { span: { start: half.index, end: half.index + half[0].length }, minutes: 30 };
  const re = /(\d+(?:\.\d+)?)\s*(دقیقه|ساعت|ساعته|روز|min|mins|minutes|minute|hour|hours|hr|hrs|h|day|days)(?=$|[\s،.,؛:!?])/i;
  const match = re.exec(norm);
  if (!match) return null;
  const value = Number(match[1]);
  const unit = match[2].toLowerCase();
  const factor = /دقیقه|min/.test(unit) ? 1 : /ساعت|hour|hr|^h$/.test(unit) ? 60 : 1440;
  const minutes = Math.round(value * factor);
  if (!Number.isFinite(minutes) || minutes <= 0) return null;
  return { span: { start: match.index, end: match.index + match[0].length }, minutes };
}

function findPlace(norm: string): PlacePiece | null {
  const re = /(?:^|\s)(در|توی|تو|داخل|سر|at|in)\s+([\p{L}\d_'’]+(?:\s+[\p{L}\d_'’]+){0,5})/giu;
  const DETERMINERS = new Set(['the', 'a', 'an', 'my', 'our']);
  for (let match = re.exec(norm); match; match = re.exec(norm)) {
    const matchText = match[0];
    const lead = matchText.length - matchText.trimStart().length;
    const words = match[2].split(/\s+/);
    const kept: string[] = [];
    for (const word of words) {
      const bare = word.replace(/[،.,؛:!?]+$/u, '');
      if (!bare) break;
      const lower = bare.toLowerCase();
      if (!kept.length && DETERMINERS.has(lower)) continue;
      if (PLACE_STOP.has(lower)) break;
      kept.push(bare);
      if (kept.length === 3) break;
    }
    const afterPrep = matchText.trimStart().slice(match[1].length);
    const firstIndex = kept.length ? afterPrep.toLowerCase().indexOf(kept[0].toLowerCase()) : -1;
    const first = kept[0]?.toLowerCase() ?? '';
    // "at 9am" is a time, not a place; nor is a weekday or "ساعت". The greedy
    // noun phrase would swallow the rest of the sentence, so resume right after
    // the preposition and look for the next one.
    const rejected =
      !kept.length ||
      firstIndex < 0 ||
      /^\d/.test(first) ||
      PLACE_TIME_WORDS.has(first) ||
      WEEKDAYS.some(([dayRe]) => dayRe.test(kept[0]));
    if (rejected) {
      re.lastIndex = match.index + lead + match[1].length;
      continue;
    }
    const last = kept[kept.length - 1];
    const end = match.index + lead + match[1].length + firstIndex + kept.join(' ').length;
    return { span: { start: match.index + lead, end }, place: kept.join(' ') };
  }
  return null;
}

function findActivity(norm: string): ActivityType | null {
  for (const [type, re] of ACTIVITY_CUES) {
    if (re.test(norm)) return type;
  }
  return null;
}

// ---------- the extractor -----------------------------------------------------

export function extractActivity(text: string, options: ExtractOptions): ActivityShape {
  const original = text.trim().replace(/\s+/g, ' ');
  const norm = normalize(original);
  const civilToday = civilOf(options.now, options.utcOffsetMinutes);

  const time = findTime(norm);
  const day = findDay(norm, civilToday.dow);
  const duration = findDuration(norm);
  const place = findPlace(norm);

  const spans: Span[] = [];

  const activity = findActivity(norm);
  const isNote = NOTE_CUE.test(norm);

  // when
  let when: ActivityWhen | null = null;
  if (day || time) {
    const baseDay = addDays(civilToday, day ? day.deltaDays : 0);
    if (time) {
      const hour = time.hour;
      const minute = time.minute;
      const candidate = toInstant(baseDay, hour, minute, options.utcOffsetMinutes);
      // "ساعت ۵" alone: the next five o'clock, never the one already gone.
      if (!day && candidate.getTime() <= options.now.getTime()) {
        const nextDay = addDays(baseDay, 1);
        const start = toInstant(nextDay, hour, minute, options.utcOffsetMinutes);
        const span = { all_day: false, date: isoDate(nextDay) };
        when = {
          ...span,
          start: start.toISOString(),
          end: new Date(start.getTime() + (duration?.minutes ?? 60) * 60_000).toISOString(),
        };
      } else {
        const start = candidate;
        when = {
          all_day: false,
          date: isoDate(baseDay),
          start: start.toISOString(),
          end: new Date(start.getTime() + (duration?.minutes ?? 60) * 60_000).toISOString(),
        };
      }
    } else {
      const start = toInstant(baseDay, 0, 0, options.utcOffsetMinutes);
      const end = toInstant(addDays(baseDay, 1), 0, 0, options.utcOffsetMinutes);
      when = { all_day: true, date: isoDate(baseDay), start: start.toISOString(), end: end.toISOString() };
    }
  }
  if (day) spans.push(day.span);
  if (time) spans.push(time.span);
  if (duration) spans.push(duration.span);
  if (place) spans.push(place.span);

  // kind
  let kind: ActivityKind;
  if (isNote) kind = 'note';
  else if (when && EVENT_CUES.test(norm)) kind = 'event';
  else kind = 'task';

  // title: the sentence minus the phrases taken out, minus filler lead
  const kept: string[] = [];
  let cursor = 0;
  for (const span of [...spans].sort((a, b) => a.start - b.start)) {
    if (span.start > cursor) kept.push(original.slice(cursor, span.start));
    cursor = Math.max(cursor, span.end);
  }
  if (cursor < original.length) kept.push(original.slice(cursor));
  let title = kept.join(' ').replace(FILLER_PREFIX, '').replace(/\s+/g, ' ').replace(/^[\s،.,؛:!?\-–]+|[\s،.,؛:!?\-–]+$/g, '').trim();
  if (kind === 'note') {
    title = title.replace(/^(?:یادداشت کن|یادداشت|بنویس|ثبت کن|note|jot|write down)\s*[:،\-–]?\s*/i, '').trim();
  }
  // "at 9am meeting with Sara": the clock phrase took its preposition with it.
  title = title.replace(/^(?:at|in|on)\s+/i, '').replace(/\s+([،.,؛:!?])/g, '$1').trim();
  if (!title) title = original.replace(FILLER_PREFIX, '').trim();
  title = title.slice(0, 120);

  const shape: ActivityShape = {
    kind,
    title,
    activity: kind === 'note' ? null : activity,
    when,
    where: place?.place ?? null,
    duration_minutes: duration?.minutes ?? null,
    missing: [],
  };
  shape.missing = missingFor(shape);
  return shape;
}

/** Which main details a shape (or a draft carried across turns) still lacks. */
export function missingFor(
  shape: Pick<ActivityShape, 'kind' | 'title' | 'activity' | 'when' | 'where'>,
): MissingDetail[] {
  const missing: MissingDetail[] = [];
  if (!shape.title.trim()) missing.push('title');
  if (shape.kind !== 'note' && !shape.when) missing.push('when');
  if (shape.kind !== 'note' && !shape.activity) missing.push('activity');
  if (shape.kind === 'event' && !shape.where) missing.push('where');
  return missing;
}

/**
 * Fold a follow-up turn into the draft it answers.
 *
 * The draft keeps the original request's kind and title; the new turn only fills
 * what it carries (a time, a place, an activity cue, a duration). Its own title is
 * taken only when stripping the time/place phrases still left something behind —
 * «در دفتر» is an answer, not a new title.
 */
export function mergeActivity(base: ActivityShape, next: ActivityShape, rawNext: string): ActivityShape {
  const nextTitle = next.title.trim();
  const title = nextTitle && nextTitle !== rawNext.trim() ? nextTitle : base.title;
  // A meeting asked without a time was read as a task; once the time arrives it is
  // the event it always was.
  const kind: ActivityKind =
    base.kind === 'task' && (base.activity === 'meeting' || base.activity === 'call') && next.when
      ? 'event'
      : base.kind;
  const merged: ActivityShape = {
    kind,
    title: title || base.title,
    activity: base.activity ?? next.activity,
    when: next.when ?? base.when,
    where: next.where ?? base.where,
    duration_minutes: base.duration_minutes ?? next.duration_minutes,
    missing: [],
  };
  merged.missing = missingFor(merged);
  return merged;
}
