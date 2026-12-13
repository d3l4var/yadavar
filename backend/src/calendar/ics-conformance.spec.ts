import ICAL from 'ical.js';
import { CalendarExportService } from './calendar-export.service';
import { foldLine } from './calendar-export.service';

/**
 * ICS conformance — checked with a real parser, not with our own eyes.
 *
 * The export has been "working" since MVP in the sense that the file looked
 * right. What Google and Apple actually do is parse it with a strict RFC 5545
 * implementation, so this spec parses our output with `ical.js` (the parser behind
 * several real clients) and asserts the properties those clients depend on:
 * folding at 75 octets, CRLF, an exclusive DTEND on all-day events, and text that
 * survives escaping and unfolding.
 */

const USER = '11111111-1111-1111-1111-111111111111';

function entry(over: Record<string, unknown> = {}) {
  return {
    id: '22222222-2222-2222-2222-222222222222',
    calendar_id: 'c1',
    entry_type: 'FIXED_COMMITMENT',
    title: 'جلسه تیم',
    description: null,
    start_at: new Date('2026-03-01T06:30:00.000Z'),
    end_at: new Date('2026-03-01T07:30:00.000Z'),
    all_day: false,
    location: null,
    deleted_at: null,
    updated_at: new Date('2026-03-01T00:00:00.000Z'),
    ...over,
  };
}

/** The single VEVENT in an ICS string; a missing one is a test failure, not a null. */
function firstEvent(ics: string): ICAL.Event {
  const component = new ICAL.Component(ICAL.parse(ics)).getFirstSubcomponent('vevent');
  if (!component) throw new Error('no VEVENT in the generated calendar');
  return new ICAL.Event(component);
}

function service(entries: unknown[], timezone = 'Asia/Tehran') {
  const prisma = {
    users: { findUnique: async () => ({ timezone }) },
    calendar_entries: { findMany: async () => entries },
  } as never;
  return new CalendarExportService(prisma);
}

describe('ICS conformance (RFC 5545)', () => {
  it('parses with a real client parser and keeps the event', async () => {
    const ics = await service([entry()]).generateICS(USER);
    const parsed = new ICAL.Component(ICAL.parse(ics));

    expect(parsed.name).toBe('vcalendar');
    expect(parsed.getFirstPropertyValue('version')).toBe('2.0');
    expect(parsed.getFirstPropertyValue('prodid')).toContain('Yadavar');

    const events = parsed.getAllSubcomponents('vevent');
    expect(events).toHaveLength(1);

    const event = new ICAL.Event(events[0]);
    expect(event.uid).toContain('@yadavar.app');
    expect(event.summary).toBe('جلسه تیم');
    // 06:30Z is 10:00 in Tehran; the instant must survive the round trip.
    expect(event.startDate.toJSDate().toISOString()).toBe('2026-03-01T06:30:00.000Z');
    expect(event.endDate.toJSDate().toISOString()).toBe('2026-03-01T07:30:00.000Z');
  });

  it('writes all-day events as DATE values with an exclusive DTEND', async () => {
    const ics = await service([
      entry({
        all_day: true,
        // 20:30Z on 28 Feb is 00:00 on 1 March in Tehran.
        start_at: new Date('2026-02-28T20:30:00.000Z'),
        end_at: new Date('2026-03-01T20:29:59.000Z'),
      }),
    ]).generateICS(USER);

    const event = firstEvent(ics);
    expect(event.startDate.isDate).toBe(true);
    expect(event.startDate.toString()).toBe('2026-03-01');
    // DTEND is exclusive: the day after the last day, not the same day.
    expect(event.endDate.toString()).toBe('2026-03-02');
  });

  it('folds long Persian text at 75 octets and unfolds back to the same string', async () => {
    const long = 'شرح بسیار طولانی جلسه '.repeat(12);
    const ics = await service([entry({ description: long })]).generateICS(USER);

    for (const line of ics.split('\r\n')) {
      expect(Buffer.byteLength(line, 'utf8')).toBeLessThanOrEqual(75);
    }
    // Every line ending is CRLF, including the last one.
    expect(ics.endsWith('\r\n')).toBe(true);
    expect(ics.split('\n').every((line) => line === '' || line.endsWith('\r'))).toBe(true);

    const event = firstEvent(ics);
    // The trailing space is part of the value; escaping must not silently trim it.
    expect(event.description).toBe(long);
  });

  it('escapes the characters that would otherwise break the file', async () => {
    const nasty = 'جلسه; با , کاما \\ و خط\nجدید';
    const ics = await service([entry({ title: nasty, location: 'اتاق ۱; طبقه ۲' })]).generateICS(USER);

    const event = firstEvent(ics);
    expect(event.summary).toContain('کاما');
    expect(event.summary).toContain(';');
    expect(event.location).toContain('اتاق ۱');
    // A bare newline inside a value would end the content line.
    expect(ics.split('\r\n').filter((line) => line.startsWith('SUMMARY:'))).toHaveLength(1);
  });

  it('gives every event the properties clients require', async () => {
    const ics = await service([entry(), entry({ id: '33333333-3333-3333-3333-333333333333', all_day: true })]).generateICS(USER);
    const events = new ICAL.Component(ICAL.parse(ics)).getAllSubcomponents('vevent');

    expect(events).toHaveLength(2);
    for (const component of events) {
      expect(component.getFirstPropertyValue('uid')).toBeTruthy();
      expect(component.getFirstPropertyValue('dtstamp')).toBeTruthy();
      expect(component.getFirstPropertyValue('summary')).toBeTruthy();
      expect(component.getFirstPropertyValue('dtstart')).toBeTruthy();
      expect(component.getFirstPropertyValue('dtend')).toBeTruthy();
    }
  });

  it('folds on a UTF-8 boundary, never inside a character', () => {
    const line = 'X:' + 'ی'.repeat(200); // each Persian char is two bytes
    const folded = foldLine(line);
    // Unfolding is "remove CRLF + one space"; the result must be byte-identical.
    expect(folded.replace(/\r\n /g, '')).toBe(line);
    for (const part of folded.split('\r\n')) {
      expect(Buffer.byteLength(part, 'utf8')).toBeLessThanOrEqual(75);
      expect(part).not.toContain('\uFFFD');
    }
  });
});