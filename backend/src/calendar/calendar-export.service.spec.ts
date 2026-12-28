import ICAL from 'ical.js';
import { CalendarExportService, foldLine } from './calendar-export.service';

/**
 * RFC 5545 conformance for the calendar export.
 *
 * Google and Apple are lenient about *content* and strict about *structure*:
 * line endings, the 75-octet fold, escaping inside text values, and DATE vs
 * DATE-TIME for all-day events. Each test below is one of those rules, because
 * a feed that "looks fine" in a text editor can still be rejected by a client.
 */

const USER = '11111111-1111-1111-1111-111111111111';

function entry(over: Record<string, unknown> = {}) {
  return {
    id: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
    calendar_id: 'cal-1',
    title: 'بلوک کاری',
    description: null,
    location: null,
    entry_type: 'FLEXIBLE_ACTIVITY',
    all_day: false,
    start_at: new Date('2026-12-10T09:00:00Z'),
    end_at: new Date('2026-12-10T10:00:00Z'),
    ...over,
  };
}

function serviceWith(entries: unknown[], timezone = 'Asia/Tehran') {
  const prisma = {
    users: { findUnique: jest.fn(async () => ({ timezone })) },
    calendar_entries: { findMany: jest.fn(async () => entries) },
  };
  return new CalendarExportService(prisma as never);
}

/** Unfold a content line: CRLF + space is a continuation. */
const unfold = (ics: string) => ics.replace(/\r\n[ \t]/g, '');

describe('foldLine', () => {
  it('leaves a short line alone', () => {
    expect(foldLine('SUMMARY:short')).toBe('SUMMARY:short');
  });

  it('folds at 75 octets with a leading space on continuations', () => {
    const line = `DESCRIPTION:${'a'.repeat(200)}`;
    const folded = foldLine(line);
    for (const part of folded.split('\r\n')) {
      expect(Buffer.from(part, 'utf8').length).toBeLessThanOrEqual(75);
    }
    expect(folded.split('\r\n').slice(1).every((part) => part.startsWith(' '))).toBe(true);
    expect(unfold(folded)).toBe(line);
  });

  it('never splits a multi-byte character', () => {
    // Each Persian letter is two bytes, so a naive 75-character slice lands
    // inside one and produces mojibake.
    const line = `SUMMARY:${'یادآور '.repeat(40)}`;
    const folded = foldLine(line);
    for (const part of folded.split('\r\n')) {
      expect(part).not.toContain('\uFFFD');
    }
    expect(unfold(folded)).toBe(line);
  });
});

describe('generateICS', () => {
  it('uses CRLF everywhere and folds every line', async () => {
    const ics = await serviceWith([entry({ description: 'توضیح '.repeat(60) })]).generateICS(USER);

    expect(ics.startsWith('BEGIN:VCALENDAR\r\n')).toBe(true);
    expect(ics.endsWith('END:VCALENDAR\r\n')).toBe(true);
    // No bare LF anywhere: every \n must be preceded by \r.
    expect(/(?<!\r)\n/.test(ics)).toBe(false);

    for (const line of ics.split('\r\n')) {
      expect(Buffer.from(line, 'utf8').length).toBeLessThanOrEqual(75);
    }
  });

  it('escapes commas, semicolons and backslashes inside text values', async () => {
    const ics = await serviceWith([entry({ title: 'جلسه; با, مدیر\\و' })]).generateICS(USER);
    expect(unfold(ics)).toContain('SUMMARY:جلسه\\; با\\, مدیر\\\\و');
  });

  it('normalises CRLF inside a description instead of breaking the structure', async () => {
    const ics = await serviceWith([entry({ description: 'خط اول\r\nخط دوم' })]).generateICS(USER);
    // The raw CR would end the content line for any parser.
    expect(unfold(ics)).toContain('DESCRIPTION:خط اول\\nخط دوم');
    expect(ics.split('\r\n').filter((line) => line.startsWith('DESCRIPTION:'))).toHaveLength(1);
  });

  it('renders an all-day event as a local DATE, not a UTC instant', async () => {
    // 21:00Z on the 10th is 00:30 on the 11th in Tehran.
    const ics = await serviceWith([
      entry({ all_day: true, start_at: new Date('2026-12-10T21:00:00Z'), end_at: new Date('2026-12-10T22:00:00Z') }),
    ]).generateICS(USER);

    expect(unfold(ics)).toContain('DTSTART;VALUE=DATE:20261211');
    // DTEND is exclusive: the same local day becomes the next day.
    expect(unfold(ics)).toContain('DTEND;VALUE=DATE:20261212');
  });

  it('keeps a multi-day all-day span exclusive at the end', async () => {
    const ics = await serviceWith([
      entry({ all_day: true, start_at: new Date('2026-12-10T12:00:00Z'), end_at: new Date('2026-12-12T12:00:00Z') }),
    ]).generateICS(USER);

    expect(unfold(ics)).toContain('DTSTART;VALUE=DATE:20261210');
    expect(unfold(ics)).toContain('DTEND;VALUE=DATE:20261212');
  });

  it('keeps an inclusive final local day when end_at is 23:59:59.999', async () => {
    // Tehran is UTC+03:30: the stored end is the final millisecond of Dec 10.
    const ics = await serviceWith([
      entry({ all_day: true, start_at: new Date('2026-12-10T08:00:00Z'), end_at: new Date('2026-12-10T20:29:59.999Z') }),
    ]).generateICS(USER);

    expect(unfold(ics)).toContain('DTSTART;VALUE=DATE:20261210');
    expect(unfold(ics)).toContain('DTEND;VALUE=DATE:20261211');
  });

  it('does not add an extra day when end_at is exactly local midnight', async () => {
    // 20:30Z is 00:00 on Dec 11 in Tehran; [start, end) covers Dec 10 only.
    const ics = await serviceWith([
      entry({ all_day: true, start_at: new Date('2026-12-10T08:00:00Z'), end_at: new Date('2026-12-10T20:30:00Z') }),
    ]).generateICS(USER);

    expect(unfold(ics)).toContain('DTSTART;VALUE=DATE:20261210');
    expect(unfold(ics)).toContain('DTEND;VALUE=DATE:20261211');
  });

  it('preserves local all-day boundaries across the Berlin spring DST change', async () => {
    // Midnight Mar 29 to midnight Mar 30 in Europe/Berlin is a 23-hour UTC span.
    const ics = await serviceWith([
      entry({ all_day: true, start_at: new Date('2026-03-28T23:00:00Z'), end_at: new Date('2026-03-29T22:00:00Z') }),
    ], 'Europe/Berlin').generateICS(USER);

    expect(unfold(ics)).toContain('DTSTART;VALUE=DATE:20260329');
    expect(unfold(ics)).toContain('DTEND;VALUE=DATE:20260330');
  });

  it('preserves local all-day boundaries across the Berlin autumn DST change', async () => {
    // Oct 25 is a 25-hour local day in Berlin; DTEND remains the next local date.
    const ics = await serviceWith([
      entry({ all_day: true, start_at: new Date('2026-10-24T22:00:00Z'), end_at: new Date('2026-10-25T22:59:59.999Z') }),
    ], 'Europe/Berlin').generateICS(USER);

    expect(unfold(ics)).toContain('DTSTART;VALUE=DATE:20261025');
    expect(unfold(ics)).toContain('DTEND;VALUE=DATE:20261026');
  });

  it('emits UTC timestamps for a timed event', async () => {
    const ics = await serviceWith([entry()]).generateICS(USER);
    expect(unfold(ics)).toContain('DTSTART:20261210T090000Z');
    expect(unfold(ics)).toContain('DTEND:20261210T100000Z');
  });

  it('gives every event a stable, unique UID', async () => {
    const ics = await serviceWith([
      entry(),
      entry({ id: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb' }),
    ]).generateICS(USER);

    const uids = unfold(ics)
      .split('\r\n')
      .filter((line) => line.startsWith('UID:'));
    expect(uids).toEqual([
      'UID:aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa@yadavar.app',
      'UID:bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb@yadavar.app',
    ]);
  });

  it('falls back to UTC for an invalid timezone instead of throwing', async () => {
    const ics = await serviceWith([entry({ all_day: true })], 'Not/AZone').generateICS(USER);
    expect(unfold(ics)).toContain('DTSTART;VALUE=DATE:20261210');
  });
});

/**
 * #126 acceptance: the DATE values must be proven with a real iCalendar parser,
 * not only by string matching — Google and Apple parse the feed, and a fold or a
 * property parameter that a substring check ignores can still make them read a
 * different day.
 */
describe('parsed with a real iCalendar parser (ical.js)', () => {
  const parseEvent = (ics: string) => {
    const comp = new ICAL.Component(ICAL.parse(ics));
    const vevent = comp.getFirstSubcomponent('vevent');
    if (!vevent) throw new Error('no VEVENT in the generated calendar');
    const dtstart = vevent.getFirstPropertyValue('dtstart') as ICAL.Time;
    const dtend = vevent.getFirstPropertyValue('dtend') as ICAL.Time;
    return { dtstart, dtend };
  };
  const ymd = (t: ICAL.Time) => `${t.year}-${String(t.month).padStart(2, '0')}-${String(t.day).padStart(2, '0')}`;

  it('single-day goal in Tehran: DATE values, DTEND is the next local day', async () => {
    const ics = await serviceWith([
      entry({ all_day: true, start_at: new Date('2026-12-10T21:00:00Z'), end_at: new Date('2026-12-10T22:00:00Z') }),
    ]).generateICS(USER);
    const { dtstart, dtend } = parseEvent(ics);
    expect(dtstart.isDate).toBe(true);
    expect(dtend.isDate).toBe(true);
    expect(ymd(dtstart)).toBe('2026-12-11');
    expect(ymd(dtend)).toBe('2026-12-12');
  });

  it('multi-day goal: DTEND is the day after the last displayed day', async () => {
    const ics = await serviceWith([
      entry({ all_day: true, start_at: new Date('2026-12-10T12:00:00Z'), end_at: new Date('2026-12-12T12:00:00Z') }),
    ]).generateICS(USER);
    const { dtstart, dtend } = parseEvent(ics);
    expect(ymd(dtstart)).toBe('2026-12-10');
    expect(ymd(dtend)).toBe('2026-12-12');
  });

  it('end at 23:59:59.999 keeps the final day inclusive', async () => {
    const ics = await serviceWith([
      entry({ all_day: true, start_at: new Date('2026-12-10T08:00:00Z'), end_at: new Date('2026-12-10T20:29:59.999Z') }),
    ]).generateICS(USER);
    const { dtstart, dtend } = parseEvent(ics);
    expect(ymd(dtstart)).toBe('2026-12-10');
    expect(ymd(dtend)).toBe('2026-12-11');
  });

  it('end exactly at local midnight does not add a day', async () => {
    const ics = await serviceWith([
      entry({ all_day: true, start_at: new Date('2026-12-10T08:00:00Z'), end_at: new Date('2026-12-10T20:30:00Z') }),
    ]).generateICS(USER);
    const { dtstart, dtend } = parseEvent(ics);
    expect(ymd(dtstart)).toBe('2026-12-10');
    expect(ymd(dtend)).toBe('2026-12-11');
  });

  it('Berlin spring DST: DATE values stay on local days', async () => {
    const ics = await serviceWith([
      entry({ all_day: true, start_at: new Date('2026-03-28T23:00:00Z'), end_at: new Date('2026-03-29T22:00:00Z') }),
    ], 'Europe/Berlin').generateICS(USER);
    const { dtstart, dtend } = parseEvent(ics);
    expect(ymd(dtstart)).toBe('2026-03-29');
    expect(ymd(dtend)).toBe('2026-03-30');
  });

  it('Berlin autumn DST: DATE values stay on local days', async () => {
    const ics = await serviceWith([
      entry({ all_day: true, start_at: new Date('2026-10-24T22:00:00Z'), end_at: new Date('2026-10-25T22:59:59.999Z') }),
    ], 'Europe/Berlin').generateICS(USER);
    const { dtstart, dtend } = parseEvent(ics);
    expect(ymd(dtstart)).toBe('2026-10-25');
    expect(ymd(dtend)).toBe('2026-10-26');
  });

  it('a timed event keeps DATE-TIME values', async () => {
    const ics = await serviceWith([entry()]).generateICS(USER);
    const { dtstart } = parseEvent(ics);
    expect(dtstart.isDate).toBe(false);
  });
});
