/**
 * A3.1 — intent understanding, locally.
 *
 * The A1 planner matched whole phrases ("برنامهٔ امروز", "چه کاری اول"). That works
 * for three questions and fails for everything else, which is exactly what a user
 * notices first: they type a sentence and get "I don't understand".
 *
 * This classifier is still local and deterministic — no network, no key, no text
 * leaving the server — but it reads the sentence instead of looking for a phrase:
 *
 *   * an **action** (query / create / update / delete / convert / plan / counsel),
 *   * an **entity** (task / note / event / self),
 *   * the **pieces** the action needs: a title, a date, the phrase that identifies an
 *     existing record, an emotion.
 *
 * Two rules keep it honest:
 *
 *   1. **A low-confidence guess is a question, not an answer.** When the action or
 *      the entity is unclear the result carries `clarification`, and the caller asks
 *      instead of acting.
 *   2. **It never invents a date.** Only forms it can resolve exactly (امروز، فردا،
 *      پس‌فردا، a weekday name, "N روز دیگر", an ISO date) produce a date; anything
 *      else leaves `due_date` empty rather than guessing at a Persian calendar
 *      conversion this module does not implement.
 *
 * Pure: no I/O, no clock — `now` is passed in.
 */

export type IntentAction = 'QUERY' | 'CREATE' | 'UPDATE' | 'DELETE' | 'CONVERT' | 'PLAN' | 'COUNSEL' | 'UNKNOWN';
export type IntentEntity = 'task' | 'note' | 'event' | 'self' | 'unknown';

export interface Extracted {
  /** A title for a new record, or the phrase that names an existing one. */
  title?: string;
  /** ISO instant, only when the text names a date this module can resolve exactly. */
  due_date?: string;
  /** The words left after the action and the date were removed — the search phrase. */
  reference?: string;
  /** For COUNSEL: the feeling the user named, verbatim. */
  emotion?: string;
  /** A status the sentence asks for, when it is unambiguous. */
  status?: 'COMPLETED' | 'IN_PROGRESS' | 'INBOX';
  /** A value the sentence quotes — «…» or "…" — used for a rename. */
  new_value?: string;
  /** A clock time, when the sentence names one ("ساعت ۱۵", "15:30", "3pm"). */
  time?: { hour: number; minute: number };
}

export interface ClassifiedIntent {
  action: IntentAction;
  entity: IntentEntity;
  /** 0..1 — how much of the sentence the classifier actually accounted for. */
  confidence: number;
  extracted: Extracted;
  /** Set when acting would be a guess; the caller must ask this instead. */
  clarification?: string;
}

const PERSIAN = /[\u0600-\u06FF]/;

/**
 * Persian and Arabic-Indic digits are not `\d` in JavaScript, so "ساعت ۱۵" would
 * never match a numeric pattern. Everything numeric goes through this first.
 */
export function normalizeDigits(text: string): string {
  return text
    .replace(/[\u06F0-\u06F9]/g, (digit) => String(digit.charCodeAt(0) - 0x06f0))
    .replace(/[\u0660-\u0669]/g, (digit) => String(digit.charCodeAt(0) - 0x0660));
}

const hasAny = (text: string, words: string[]): boolean => words.some((word) => text.includes(word));

/** Verbs and markers that name the action, in the order that decides a tie. */
const DELETE_WORDS = ['حذف', 'پاک کن', 'پاکش کن', 'بردار', 'delete', 'remove', 'drop'];
const UPDATE_WORDS = ['ببر', 'عوض', 'تغییر', 'جابه‌جا', 'جابجا', 'بنداز', 'منتقل', 'move', 'change', 'reschedule', 'push', 'postpone', 'shift'];
const CONVERT_WORDS = ['تبدیل', 'convert', 'turn into', 'make it a'];
const CREATE_WORDS = ['یادم باشه', 'یادم بنداز', 'اضافه کن', 'بساز', 'ثبت کن', 'کار جدید', 'create', 'add a', 'remind me to', 'new task'];
const PLAN_WORDS = ['برنامه‌ریزی', 'برنامه ریزی', 'بچین', 'plan my', 'plan the', 'schedule my'];
const QUERY_WORDS = ['چی', 'چند', 'کدام', 'کجا', 'چطور', 'بگو', 'نشون', 'what', 'how many', 'which', 'show me', 'list'];
export const COUNSEL_WORDS = [
  'خسته‌ام', 'خسته ام', 'خستم', 'نمی‌تونم', 'نمیتونم', 'نمی تونم', 'عقب موندم', 'عقبم', 'بی‌فایده', 'بی فایده',
  'استرس', 'مضطرب', 'کلافه', 'دلم نمی‌خواد', 'انگیزه ندارم', 'شروع کنم', 'گیر کردم',
  'overwhelmed', 'tired', "can't start", 'cannot start', 'burned out', 'burnout', 'anxious', 'stuck',
];

const TASK_WORDS = ['کار', 'وظیفه', 'تسک', 'task', 'todo'];
const NOTE_WORDS = ['یادداشت', 'نوت', 'note'];
const EVENT_WORDS = ['رویداد', 'جلسه', 'قرار', 'event', 'meeting', 'appointment'];

const WEEKDAYS: Array<{ names: string[]; day: number }> = [
  { names: ['یکشنبه', 'sunday'], day: 0 },
  { names: ['دوشنبه', 'monday'], day: 1 },
  { names: ['سه‌شنبه', 'سه شنبه', 'tuesday'], day: 2 },
  { names: ['چهارشنبه', 'wednesday'], day: 3 },
  { names: ['پنجشنبه', 'پنج‌شنبه', 'thursday'], day: 4 },
  { names: ['جمعه', 'friday'], day: 5 },
  { names: ['شنبه', 'saturday'], day: 6 },
];

const startOfDay = (date: Date): Date => {
  const copy = new Date(date);
  copy.setHours(0, 0, 0, 0);
  return copy;
};

/** The next occurrence of a weekday, never today: "پنجشنبه" said on a Thursday means next week. */
export function nextWeekday(now: Date, day: number): Date {
  const result = startOfDay(now);
  const delta = (day - result.getDay() + 7) % 7 || 7;
  result.setDate(result.getDate() + delta);
  return result;
}

/**
 * Resolves the date forms this module can resolve exactly. Returns null otherwise —
 * a guess at a Persian date is worse than no date, because the user would have to
 * notice and correct it.
 */
export function extractDate(raw: string, now: Date): string | null {
  const text = normalizeDigits(raw);
  const iso = text.match(/\b(\d{4}-\d{2}-\d{2})\b/);
  if (iso) return new Date(`${iso[1]}T00:00:00`).toISOString();

  const base = startOfDay(now);
  const add = (days: number) => {
    const copy = new Date(base);
    copy.setDate(copy.getDate() + days);
    return copy.toISOString();
  };

  if (hasAny(text, ['پس‌فردا', 'پس فردا'])) return add(2);
  if (hasAny(text, ['فردا', 'tomorrow'])) return add(1);
  if (hasAny(text, ['امروز', 'today'])) return add(0);
  if (hasAny(text, ['دیروز', 'yesterday'])) return add(-1);

  const inDays = text.match(/(\d+)\s*(?:روز|day[s]?)\s*(?:دیگر|بعد|later|from now)?/);
  if (inDays) return add(Number(inDays[1]));

  for (const weekday of WEEKDAYS) {
    if (hasAny(text, weekday.names)) return nextWeekday(now, weekday.day).toISOString();
  }
  return null;
}

/**
 * The clock time in a sentence, or null.
 *
 * Only forms that are unambiguous: "ساعت ۱۵", "۱۵:۳۰", "3pm". A bare number is not a
 * time — guessing one would put a meeting at the wrong hour, which is worse than
 * asking.
 */
export function extractTime(raw: string): { hour: number; minute: number } | null {
  const text = normalizeDigits(raw);
  const colon = text.match(/\b(\d{1,2}):(\d{2})\b/);
  if (colon) {
    const hour = Number(colon[1]);
    const minute = Number(colon[2]);
    if (hour <= 23 && minute <= 59) return { hour, minute };
  }

  const persian = text.match(/ساعت\s*(\d{1,2})(?::(\d{2}))?/);
  if (persian) {
    const hour = Number(persian[1]);
    const minute = persian[2] ? Number(persian[2]) : 0;
    if (hour <= 23 && minute <= 59) return { hour, minute };
  }

  const meridiem = text.match(/\b(\d{1,2})\s*(am|pm)\b/);
  if (meridiem) {
    let hour = Number(meridiem[1]) % 12;
    if (meridiem[2] === 'pm') hour += 12;
    return { hour, minute: 0 };
  }

  return null;
}

/**
 * Words that carry the request rather than the thing being named. Token filtering,
 * not a word-boundary regex: `\b` is defined on ASCII, so it matches nothing in
 * Persian and the "reference" would end up being the whole sentence.
 */
const REFERENCE_STOPWORDS = new Set([
  'را', 'رو', 'که', 'به', 'از', 'در', 'با', 'برای', 'یک', 'این', 'آن', 'هم', 'من', 'مال', 'کار', 'وظیفه', 'تسک',
  'ببر', 'عوض', 'تغییر', 'کن', 'کنید', 'بده', 'بنداز', 'منتقل', 'جابه‌جا', 'جابجا', 'حذف', 'پاک', 'بردار',
  'عنوان', 'عنوانش', 'متن', 'متنش', 'محتوا', 'title', 'content', 'rename',
  'یادداشت', 'یادداشت‌ها', 'یادداشتم', 'نوت', 'رویداد',
  'یادم', 'باشه', 'بنداز', 'اضافه', 'بساز', 'ثبت', 'جدید', 'تبدیل', 'چی', 'چند', 'کدام', 'است', 'هست', 'شده',
  'the', 'a', 'an', 'to', 'of', 'my', 'me', 'it', 'is', 'are', 'and', 'for', 'in', 'on', 'move', 'change',
  'delete', 'remove', 'create', 'add', 'task', 'note', 'event', 'due', 'date', 'please', 'can', 'you',
  'امروز', 'فردا', 'پس‌فردا', 'پس', 'دیروز', 'today', 'tomorrow', 'yesterday',
  'شنبه', 'یکشنبه', 'دوشنبه', 'سه‌شنبه', 'سه', 'چهارشنبه', 'پنجشنبه', 'پنج‌شنبه', 'جمعه',
  'saturday', 'sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday',
]);

/** The quoted value in a sentence, if any: «گزارش هفتگی» or "weekly report". */
export function quotedValue(text: string): string | undefined {
  const match = text.match(/[«"“]([^»"”]{1,200})[»"”]/);
  return match ? match[1].trim() : undefined;
}

export function referenceOf(text: string): string {
  const tokens = text
    // A quoted value is what the sentence wants to *set*, not what it points at:
    // leaving it in the reference makes the match fail on the very sentence that
    // names both the target and the new value.
    .replace(/[«"“][^»"”]{1,200}[»"”]/g, ' ')
    .replace(/[?؟!.،,;:"'«»“”]/g, ' ')
    .split(/\s+/)
    .map((token) => token.trim())
    // Drop short numbers ("3 روز دیگر" → the 3 is a duration, not content) but keep
    // long ones: a 13-digit number in a sentence is part of what the user named.
    .filter((token) => token.length > 0 && !REFERENCE_STOPWORDS.has(token.toLowerCase()) && !/^\d{1,2}$/.test(token));
  return tokens.join(' ').trim().slice(0, 120);
}

const entityOf = (text: string): IntentEntity => {
  if (hasAny(text, NOTE_WORDS)) return 'note';
  if (hasAny(text, EVENT_WORDS)) return 'event';
  if (hasAny(text, TASK_WORDS)) return 'task';
  return 'unknown';
};

/**
 * The classifier. Order matters: a sentence can contain several markers
 * ("کار گزارش رو حذف کن" has both a task word and a delete verb), and the verb is
 * what the user wants done — so actions are tested before entities, and the
 * destructive ones before the constructive ones.
 */
export function classifyIntent(question: string, now: Date): ClassifiedIntent {
  const text = question.trim().toLowerCase();
  const persian = PERSIAN.test(question);

  if (text.length < 2) {
    return {
      action: 'UNKNOWN',
      entity: 'unknown',
      confidence: 0,
      extracted: {},
      clarification: persian ? 'سؤال کوتاه‌تر از آن است که چیزی از آن برداشت شود.' : 'That is too short to act on.',
    };
  }

  // A feeling is not a request to change data, and treating it as one is the
  // fastest way to make a support tool feel cold.
  if (hasAny(text, COUNSEL_WORDS)) {
    const emotion = COUNSEL_WORDS.find((word) => text.includes(word)) ?? '';
    return { action: 'COUNSEL', entity: 'self', confidence: 0.9, extracted: { emotion } };
  }

  const due_date = extractDate(text, now) ?? undefined;
  const reference = referenceOf(question);
  const new_value = quotedValue(question);
  const time = extractTime(text);
  const entity = entityOf(text);

  if (hasAny(text, DELETE_WORDS)) {
    if (!reference) {
      return {
        action: 'DELETE',
        entity: entity === 'unknown' ? 'task' : entity,
        confidence: 0.5,
        extracted: { due_date },
        clarification: persian ? 'کدام مورد را حذف کنم؟ عنوانش را بنویس.' : 'Which one should I delete? Name it.',
      };
    }
    return { action: 'DELETE', entity: entity === 'unknown' ? 'task' : entity, confidence: 0.85, extracted: { reference, due_date } };
  }

  if (hasAny(text, UPDATE_WORDS)) {
    if (!reference) {
      return {
        action: 'UPDATE',
        entity: entity === 'unknown' ? 'task' : entity,
        confidence: 0.5,
        extracted: { due_date },
        clarification: persian ? 'کدام مورد را تغییر دهم؟ عنوانش را بنویس.' : 'Which one should I change? Name it.',
      };
    }
    // A rename quotes the new value and needs no date; a reschedule needs a date and
    // quotes nothing. Only a sentence with neither is a question.
    if (!due_date && !new_value) {
      return {
        action: 'UPDATE',
        entity: entity === 'unknown' ? 'task' : entity,
        confidence: 0.45,
        extracted: { reference },
        clarification: persian
          ? 'به چه تاریخی ببرم، یا چه چیزی را عوض کنم؟ (مثلاً «فردا» یا عنوانش را به «…» تغییر بده)'
          : 'To which date, or change what? (e.g. "tomorrow", or rename it to "...")',
      };
    }
    return {
      action: 'UPDATE',
      entity: entity === 'unknown' ? 'task' : entity,
      confidence: 0.85,
      extracted: { reference, ...(due_date ? { due_date } : {}), ...(new_value ? { new_value } : {}) },
    };
  }

  if (hasAny(text, CONVERT_WORDS)) {
    return {
      action: 'CONVERT',
      entity: entity === 'unknown' ? 'note' : entity,
      confidence: reference ? 0.8 : 0.5,
      extracted: { reference },
      ...(reference ? {} : { clarification: persian ? 'کدام یادداشت را تبدیل کنم؟' : 'Which note should I convert?' }),
    };
  }

  if (hasAny(text, CREATE_WORDS)) {
    if (!reference) {
      return {
        action: 'CREATE',
        entity: entity === 'unknown' ? 'task' : entity,
        confidence: 0.5,
        extracted: {},
        clarification: persian ? 'عنوانش را هم بنویس تا بسازم.' : 'Give it a title and I will prepare it.',
      };
    }
    return {
      action: 'CREATE',
      entity: entity === 'unknown' ? 'task' : entity,
      confidence: 0.85,
      extracted: { title: reference, due_date, ...(time ? { time } : {}) },
    };
  }

  if (hasAny(text, PLAN_WORDS)) {
    return { action: 'PLAN', entity: 'task', confidence: 0.6, extracted: { due_date } };
  }

  if (hasAny(text, QUERY_WORDS)) {
    return { action: 'QUERY', entity: entity === 'unknown' ? 'task' : entity, confidence: 0.7, extracted: { reference, due_date } };
  }

  // A sentence with a date and a noun but no verb is most often a query about that
  // day ("پنجشنبه چی دارم").
  if (due_date) {
    return { action: 'QUERY', entity: entity === 'unknown' ? 'task' : entity, confidence: 0.5, extracted: { reference, due_date } };
  }

  return {
    action: 'UNKNOWN',
    entity,
    confidence: 0.2,
    extracted: { reference },
    clarification: persian
      ? 'منظورت را نفهمیدم. مثلاً: «برنامهٔ امروز»، «کار گزارش رو به پنجشنبه ببر»، «یادم باشه فردا زنگ بزنم».'
      : 'I did not understand. For example: "what is today", "move the report task to Thursday", "remind me to call tomorrow".',
  };
}