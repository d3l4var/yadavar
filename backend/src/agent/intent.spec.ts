import { classifyIntent, extractDate, nextWeekday, referenceOf } from './intent';
import { normalizeFa, matchScore, MATCH_THRESHOLD } from './agent-ask.service';

/**
 * A3.1 — reading a sentence instead of matching a phrase.
 *
 * The point of these tests is the *refusals* as much as the recognitions: a
 * classifier that guesses confidently is worse than one that asks, because the guess
 * becomes a proposal and the proposal becomes a change.
 */

const NOW = new Date('2026-12-13T09:00:00.000Z'); // a Sunday

/**
 * The date part of an instant in the *local* calendar — the same calendar the
 * module resolves days in. Asserting on `toISOString()` pinned these tests to a
 * UTC machine: on a host in another zone the same local midnight is a different
 * instant, so the suite went red for a reason that had nothing to do with the
 * code (#180). A date answer is a local date, so that is what is compared.
 */
const localDay = (iso: string | null) => {
  if (!iso) return null;
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

describe('classifyIntent — actions', () => {
  it('reads a reschedule as UPDATE with the record and the date', () => {
    const result = classifyIntent('کار گزارش رو به پنجشنبه ببر', NOW);
    expect(result.action).toBe('UPDATE');
    expect(result.entity).toBe('task');
    expect(result.extracted.reference).toContain('گزارش');
    expect(result.extracted.due_date).toBeTruthy();
    expect(result.confidence).toBeGreaterThanOrEqual(0.8);
  });

  it('reads a deletion as DELETE, not as a query about deleting', () => {
    const result = classifyIntent('کار تمدید بیمه رو حذف کن', NOW);
    expect(result.action).toBe('DELETE');
    expect(result.extracted.reference).toContain('تمدید بیمه');
  });

  it('asks which one when the verb has no object', () => {
    const result = classifyIntent('حذف کن', NOW);
    expect(result.action).toBe('DELETE');
    expect(result.extracted.reference).toBeFalsy();
    expect(result.clarification).toBeTruthy();
  });

  it('asks for a date when a reschedule has none', () => {
    const result = classifyIntent('کار گزارش رو عوض کن', NOW);
    expect(result.action).toBe('UPDATE');
    expect(result.clarification).toMatch(/تاریخ|date/);
  });

  it('treats a feeling as COUNSEL, not as a request to change data', () => {
    const result = classifyIntent('خسته‌ام، نمی‌تونم شروع کنم', NOW);
    expect(result.action).toBe('COUNSEL');
    expect(result.entity).toBe('self');
    expect(result.extracted.emotion).toBeTruthy();
  });

  it('recognises a creation request', () => {
    const result = classifyIntent('یادم باشه فردا گزارش بنویسم', NOW);
    expect(result.action).toBe('CREATE');
    expect(result.extracted.due_date).toBeTruthy();
  });

  it('recognises a conversion', () => {
    const result = classifyIntent('این یادداشت رو تبدیل کن به کار', NOW);
    expect(result.action).toBe('CONVERT');
    expect(result.entity).toBe('note');
  });

  it('refuses a sentence it cannot read instead of guessing an action', () => {
    const result = classifyIntent('قیمت دلار چقدر است؟', NOW);
    // "چقدر" is not a query marker this module knows; the honest answer is a question.
    expect(['QUERY', 'UNKNOWN']).toContain(result.action);
    if (result.action === 'UNKNOWN') expect(result.clarification).toBeTruthy();
  });

  it('refuses an empty-ish question', () => {
    const result = classifyIntent('x', NOW);
    expect(result.action).toBe('UNKNOWN');
    expect(result.confidence).toBe(0);
    expect(result.clarification).toBeTruthy();
  });
});

describe('extractDate — only what it can resolve exactly', () => {
  it('resolves the relative days', () => {
    expect(localDay(extractDate('فردا', NOW))).toBe('2026-12-14');
    expect(localDay(extractDate('پس‌فردا', NOW))).toBe('2026-12-15');
    expect(localDay(extractDate('امروز', NOW))).toBe('2026-12-13');
  });

  it('resolves "N days from now"', () => {
    expect(localDay(extractDate('3 روز دیگر', NOW))).toBe('2026-12-16');
  });

  it('resolves an ISO date as given', () => {
    expect(localDay(extractDate('2026-12-20', NOW))).toBe('2026-12-20');
  });

  it('resolves a weekday to the next occurrence, never today', () => {
    // NOW is a Sunday; "یکشنبه" must mean next Sunday, not today.
    expect(localDay(nextWeekday(NOW, 0).toISOString())).toBe('2026-12-20');
    expect(localDay(nextWeekday(NOW, 4).toISOString())).toBe('2026-12-17');
  });

  it('returns null rather than guessing at a Persian calendar date', () => {
    // "۱۵ دی" needs a Jalali conversion this module does not implement. A wrong date
    // is worse than no date: the user would have to notice and correct it.
    expect(extractDate('۱۵ دی', NOW)).toBeNull();
    expect(extractDate('هفتهٔ بعد', NOW)).toBeNull();
  });
});

describe('referenceOf', () => {
  it('keeps the noun phrase and drops the request words', () => {
    expect(referenceOf('کار گزارش ماهانه رو به پنجشنبه ببر')).toBe('گزارش ماهانه');
    expect(referenceOf('move the monthly report task to Thursday')).toBe('monthly report');
  });

  it('works on Persian without a word-boundary regex', () => {
    // `\b` is ASCII-only; a regex-based stripper leaves the whole sentence here.
    expect(referenceOf('یادم باشه زنگ بزنم')).toBe('زنگ بزنم');
  });
});

describe('matchScore — a shared word is not a match', () => {
  it('normalises the characters that are written two ways', () => {
    expect(normalizeFa('كار گزارش')).toBe('کار گزارش');
    // ZWNJ is removed, not turned into a space: splitting on it inflates the score.
    expect(normalizeFa('می‌خواهم')).toBe('میخواهم');
  });

  it('scores a full match as 1 and a coincidence below the threshold', () => {
    expect(matchScore('گزارش ماهانه', 'گزارش ماهانه مالی')).toBe(1);
    expect(matchScore('گزارش فروش هفتگی', 'گزارش ماهانه مالی')).toBeLessThan(MATCH_THRESHOLD);
  });

  it('does not let a ZWNJ split one word into two matching tokens', () => {
    // «جلسه قابل جابه‌جایی» must not match a reference of «جابه‌جایی 1797…»: two of
    // three tokens would be 0.67, over the threshold, on a coincidence.
    expect(matchScore('جابه‌جایی 1797215650903', 'جلسه قابل جابه‌جایی')).toBeLessThan(MATCH_THRESHOLD);
  });

  it('ignores one-letter tokens, which match everything', () => {
    expect(matchScore('گ', 'گزارش')).toBe(0);
  });
});