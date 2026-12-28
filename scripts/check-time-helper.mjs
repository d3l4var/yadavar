#!/usr/bin/env node
/**
 * Boundary check for the e2e time helper (`frontend/e2e/time.ts`).
 *
 * The day view renders 06:00–23:00 in Asia/Tehran, so every day-relative e2e
 * fixture must land at a fixed local midday. The helper's whole job is picking
 * the right Tehran calendar day around midnight — the one thing a live test
 * only exercises when CI happens to run at that hour. These cases pin it.
 *
 *   node scripts/check-time-helper.mjs
 */

import { execFileSync } from 'node:child_process';

const stripTypesUnavailable = (error) =>
  /ERR_UNKNOWN_FILE_EXTENSION|Unknown file extension/.test(String(error?.code ?? error?.message));

const tehranDate = (date) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tehran' }).format(date);
const tehranHour = (date) =>
  new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Tehran', hour: '2-digit', hour12: false }).format(date);
/** HH:MM in Tehran, for the diagnostic detail (UTC minutes are not local minutes). */
const tehranClock = (date) =>
  new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Tehran',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(date);

let failures = 0;
const check = (name, ok, detail = '') => {
  if (!ok) failures += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
};

try {
  const { tehranMidday } = await import('../frontend/e2e/time.ts');
  const { allDayDatesToUtc, allDayUtcToDates, calendarDateTimeToUtc, timeInCalendarZone } = await import('../frontend/src/lib/calendar-date.ts');

  // 23:59 on Dec 19 Tehran (20:29Z): +1 day is still Dec 20 in Tehran.
  const lateEvening = new Date('2026-12-19T20:29:00Z');
  const nextDayFromLate = tehranMidday(1, lateEvening);
  check(
    'late evening (23:59 Tehran) + 1 day keeps the next Tehran calendar day',
    tehranDate(nextDayFromLate) === '2026-12-20',
    tehranDate(nextDayFromLate),
  );

  // One minute later it is already Dec 20 in Tehran, so +1 day is Dec 21.
  const justAfterMidnight = new Date('2026-12-19T20:30:00Z');
  const nextDayFromMidnight = tehranMidday(1, justAfterMidnight);
  check(
    'just after midnight (00:00 Tehran) + 1 day rolls to the following day',
    tehranDate(nextDayFromMidnight) === '2026-12-21',
    tehranDate(nextDayFromMidnight),
  );

  // The fixture is always 10:00 local — inside the 06:00–23:00 rendered window.
  for (const [label, value] of [
    ['late evening', nextDayFromLate],
    ['after midnight', nextDayFromMidnight],
    ['+2 days', tehranMidday(2, lateEvening)],
    ['+45 days', tehranMidday(45, lateEvening)],
  ]) {
    check(
      `${label}: lands at 10:00 Tehran`,
      tehranHour(value) === '10' && tehranClock(value) === '10:00',
      `${value.toISOString()} (Tehran ${tehranClock(value)})`,
    );
  }

  // The returned instant belongs to the same Tehran day as now + daysAhead*24h.
  const now = new Date('2026-12-19T20:31:00Z');
  const shifted = new Date(now.getTime() + 3 * 86_400_000);
  check(
    'the anchor is on the same Tehran calendar day as now + daysAhead*24h',
    tehranDate(tehranMidday(3, now)) === tehranDate(shifted),
    `${tehranDate(tehranMidday(3, now))} vs ${tehranDate(shifted)}`,
  );


  // Date-only calendar goals are inclusive in the UI and half-open in storage.
  // Berlin's DST transition days are 23 and 25 hours, not 24.
  for (const item of [
    {
      date: '2026-03-29',
      hours: 23,
      start: '2026-03-28T23:00:00.000Z',
      end: '2026-03-29T22:00:00.000Z',
    },
    {
      date: '2026-10-25',
      hours: 25,
      start: '2026-10-24T22:00:00.000Z',
      end: '2026-10-25T23:00:00.000Z',
    },
  ]) {
    const interval = allDayDatesToUtc(item.date, item.date, 'Europe/Berlin');
    check(
      `Berlin ${item.date}: local midnight boundaries survive DST`,
      interval.start_at === item.start && interval.end_at === item.end,
      `${interval.start_at} → ${interval.end_at}`,
    );
    check(
      `Berlin ${item.date}: stored duration is ${item.hours} hours`,
      (new Date(interval.end_at).getTime() - new Date(interval.start_at).getTime()) / 3_600_000 === item.hours,
    );
    const dates = allDayUtcToDates(interval.start_at, interval.end_at, 'Europe/Berlin');
    check(
      `Berlin ${item.date}: UTC interval round-trips to the same inclusive date`,
      dates.startDate === item.date && dates.endDate === item.date,
      `${dates.startDate} → ${dates.endDate}`,
    );
  }

  // Converting a timed block to a Goal and back must retain its calendar-local clock.
  const berlinStart = new Date('2026-03-29T07:15:00.000Z');
  const berlinEnd = new Date('2026-03-29T08:45:00.000Z');
  check(
    'Berlin conversion remembers the original local start and end times',
    timeInCalendarZone(berlinStart, 'Europe/Berlin') === '09:15'
      && timeInCalendarZone(berlinEnd, 'Europe/Berlin') === '10:45',
    `${timeInCalendarZone(berlinStart, 'Europe/Berlin')}–${timeInCalendarZone(berlinEnd, 'Europe/Berlin')}`,
  );
  const restoredBerlinStart = calendarDateTimeToUtc('2026-03-29T09:15', 'Europe/Berlin');
  const restoredBerlinEnd = calendarDateTimeToUtc('2026-03-29T10:45', 'Europe/Berlin');
  check(
    'Berlin conversion restores the original instants across the spring DST day',
    restoredBerlinStart.toISOString() === berlinStart.toISOString()
      && restoredBerlinEnd.toISOString() === berlinEnd.toISOString(),
    `${restoredBerlinStart.toISOString()}–${restoredBerlinEnd.toISOString()}`,
  );

  const tehranGoal = allDayDatesToUtc('2026-12-19', '2026-12-19', 'Asia/Tehran');
  check(
    'Tehran single-day goal uses local midnight, not UTC midnight',
    tehranGoal.start_at === '2026-12-18T20:30:00.000Z' && tehranGoal.end_at === '2026-12-19T20:30:00.000Z',
    `${tehranGoal.start_at} → ${tehranGoal.end_at}`,
  );

  console.log(failures === 0 ? '\nTIME HELPER OK' : `\n${failures} check(s) failed`);
  process.exit(failures === 0 ? 0 : 1);
} catch (error) {
  if (!stripTypesUnavailable(error) || process.execArgv.includes('--experimental-strip-types')) throw error;
  try {
    execFileSync(process.execPath, ['--experimental-strip-types', import.meta.filename], { stdio: 'inherit' });
    process.exit(0);
  } catch (child) {
    process.exit(child.status ?? 1);
  }
}
