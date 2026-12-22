import { extractActivity, mergeActivity, missingFor, normalizeDigits } from './activity-shape';

/**
 * One sentence in, the four details out: کار (title), فعالیت (activity),
 * زمان (when), مکان (where) — and whatever is absent listed in `missing`.
 *
 * The clock and the user's UTC offset are injected: «now» is Wednesday
 * 2026-12-23 11:30 in Tehran (UTC+3:30), so every expectation below is a fixed
 * instant, not "about now".
 */
const NOW = new Date('2026-12-23T08:00:00.000Z');
const extract = (text: string, now: Date = NOW) =>
  extractActivity(text, { now, utcOffsetMinutes: 210 });

describe('activity-shape (کار / فعالیت / زمان / مکان)', () => {
  it('reads a full Persian sentence: meeting tomorrow at 5 pm, with a person, at the office', () => {
    const shape = extract('فردا ساعت ۵ عصر جلسه با علی در دفتر');

    expect(shape.kind).toBe('event');
    expect(shape.title).toBe('جلسه با علی');
    expect(shape.activity).toBe('meeting');
    expect(shape.where).toBe('دفتر');
    expect(shape.when).toEqual({
      start: '2026-12-24T13:30:00.000Z', // 17:00 Tehran (UTC+3:30)
      end: '2026-12-24T14:30:00.000Z',
      all_day: false,
      date: '2026-12-24',
    });
    expect(shape.missing).toEqual([]);
  });

  it('keeps a call without a place incomplete: the chat should ask «کجا؟»', () => {
    const shape = extract('امروز ۱۴:۰۰ تماس با دکتر');

    expect(shape.kind).toBe('event');
    expect(shape.activity).toBe('call');
    expect(shape.when?.start).toBe('2026-12-23T10:30:00.000Z'); // 14:00 Tehran
    expect(shape.where).toBeNull();
    expect(shape.missing).toEqual(['where']);
    expect(shape.title).toBe('تماس با دکتر');
  });

  it('drops the reminder filler and asks for the activity when the sentence has none', () => {
    const shape = extract('یادم باشه فردا ساعت ۹:۳۰ قرص بخورم');

    expect(shape.kind).toBe('task');
    expect(shape.title).toBe('قرص بخورم');
    expect(shape.when?.start).toBe('2026-12-24T06:00:00.000Z'); // 09:30 Tehran
    expect(shape.activity).toBeNull();
    expect(shape.missing).toEqual(['activity']);
  });

  it('reads an errand with no time: the task is known, the time is not', () => {
    const shape = extract('کار خرید نان رو انجام بده');

    expect(shape.kind).toBe('task');
    expect(shape.activity).toBe('errand');
    expect(shape.when).toBeNull();
    expect(shape.missing).toEqual(['when']);
  });

  it('reads a note without demanding a time or a place', () => {
    const shape = extract('یادداشت کن: ایده برای پروژه');

    expect(shape.kind).toBe('note');
    expect(shape.title).toBe('ایده برای پروژه');
    expect(shape.when).toBeNull();
    expect(shape.missing).toEqual([]);
  });

  it('reads an English sentence, and "at 9am" is a time rather than a place', () => {
    const shape = extract('tomorrow at 9am meeting with Sara at the office');

    expect(shape.kind).toBe('event');
    expect(shape.activity).toBe('meeting');
    expect(shape.where).toBe('office');
    expect(shape.when?.start).toBe('2026-12-24T05:30:00.000Z'); // 09:00 Tehran
    expect(shape.title).toContain('meeting with Sara');
    expect(shape.missing).toEqual([]);
  });

  it('uses a duration for the end, and normalises Persian digits', () => {
    expect(normalizeDigits('۱۲:۳۰')).toBe('12:30');
    const shape = extract('فردا ساعت ۱۷ جلسه ۴۵ دقیقه');

    expect(shape.kind).toBe('event');
    expect(shape.when?.start).toBe('2026-12-24T13:30:00.000Z');
    expect(shape.when?.end).toBe('2026-12-24T14:15:00.000Z');
    expect(shape.duration_minutes).toBe(45);
    expect(shape.missing).toEqual(['where']);
  });

  it('takes the next occurrence of a weekday and a bare clock time that already passed', () => {
    // NOW is Wednesday 11:30 in Tehran.
    const thursday = extract('پنجشنبه ساعت ۹ جلسه');
    expect(thursday.when?.date).toBe('2026-12-24');

    const wednesdayNext = extract('چهارشنبه ساعت ۹ جلسه');
    expect(wednesdayNext.when?.date).toBe('2026-12-23');
    expect(wednesdayNext.when?.start).toBe('2026-12-23T05:30:00.000Z');

    // "ساعت ۵" with no day: 17:00 has not come yet today.
    const evening = extract('ساعت ۵ عصر جلسه');
    expect(evening.when?.date).toBe('2026-12-23');

    // 08:00 already passed at 11:30 → the next eight o'clock is tomorrow.
    const morning = extract('ساعت ۸ صبح جلسه');
    expect(morning.when?.date).toBe('2026-12-24');
  });

  it('an all-day mention has no clock time: the day is the detail', () => {
    const shape = extract('فردا جلسه هیئت مدیره');

    expect(shape.when?.all_day).toBe(true);
    expect(shape.when?.date).toBe('2026-12-24');
    expect(shape.when?.start).toBe('2026-12-23T20:30:00.000Z'); // 2026-12-24 00:00 Tehran
    expect(shape.when?.end).toBe('2026-12-24T20:30:00.000Z');
  });

  it('is pure: the same sentence on the same clock always yields the same shape', () => {
    const text = 'فردا ساعت ۵ عصر جلسه با علی در دفتر';
    expect(extract(text)).toEqual(extract(text));
  });

  it('merges a follow-up answer into the draft and recomputes the missing list', () => {
    const draft = extract('فردا ساعت ۵ عصر جلسه با علی');
    expect(draft.missing).toEqual(['where']);

    const merged = mergeActivity(draft, extract('در دفتر'), 'در دفتر');

    expect(merged).toMatchObject({ kind: 'event', title: 'جلسه با علی', where: 'دفتر' });
    expect(merged.when?.start).toBe('2026-12-24T13:30:00.000Z');
    expect(merged.missing).toEqual([]);
    expect(missingFor(merged)).toEqual([]);
  });

  it('an answer that carries only a place does not replace the draft title', () => {
    const draft = extract('فردا ساعت ۵ عصر جلسه با علی');
    const merged = mergeActivity(draft, extract('در دفتر'), 'در دفتر');
    expect(merged.title).toBe('جلسه با علی');
  });

  it('merges a time answer into a draft that already has the place', () => {
    const draft = extract('جلسه با علی در دفتر');
    expect(draft.missing).toEqual(['when', 'activity'].filter((f) => draft.missing.includes(f as never)));
    const merged = mergeActivity(draft, extract('فردا ساعت ۹'), 'فردا ساعت ۹');
    expect(merged.when?.start).toBe('2026-12-24T05:30:00.000Z');
    expect(merged.where).toBe('دفتر');
    expect(merged.missing).toEqual([]);
  });
});
