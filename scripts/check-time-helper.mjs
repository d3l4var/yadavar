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
