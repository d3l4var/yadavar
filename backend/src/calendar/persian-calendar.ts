/**
 * Jalaali (Persian) calendar arithmetic, in UTC days.
 *
 * The year view has to show the user's own year: twelve months starting at
 * فروردین. The API buckets by Gregorian month everywhere else, and a Persian
 * label on a Gregorian bucket produced a grid that began at دی and wrapped — the
 * months were in order, but not in *the user's* order.
 *
 * This is the standard jalaali-js algorithm, ported without a dependency. The
 * spec cross-checks every conversion against `Intl` with `ca-persian`, so a port
 * mistake cannot pass.
 */

const BREAKS = [-61, 9, 38, 199, 426, 686, 756, 818, 1111, 1181, 1210, 1635, 2060, 2097, 2192, 2262, 2324, 2394, 2456, 3178];

/**
 * Everything here works in Julian Day Numbers (JDN), the way jalaali-js does.
 * 2440588 is the JDN of 1970-01-01, so `jdn - JDN_UNIX_EPOCH` is a Unix day.
 */
const JDN_UNIX_EPOCH = 2440588;

const div = (a: number, b: number) => Math.trunc(a / b);
const mod = (a: number, b: number) => a - Math.trunc(a / b) * b;

export interface JalaaliDate {
  jy: number;
  jm: number;
  jd: number;
}

/** The Julian Day Number of a Gregorian calendar date (UTC). */
export function gregorianToDay(gy: number, gm: number, gd: number): number {
  let d = div((gy + div(gm - 8, 6) + 100100) * 1461, 4) + div(153 * mod(gm + 9, 12) + 2, 5) + gd - 34840408;
  d = d - div(div(gy + 100100 + div(gm - 8, 6), 100) * 3, 4) + 752;
  return d;
}

/** The Gregorian calendar date for a Julian Day Number. */
export function dayToGregorian(day: number): { gy: number; gm: number; gd: number } {
  let j = 4 * day + 139361631;
  j = j + div(div(4 * day + 183187720, 146097) * 3, 4) * 4 - 3908;
  const i = div(mod(j, 1461), 4) * 5 + 308;
  const gd = div(mod(i, 153), 5) + 1;
  const gm = mod(div(i, 153), 12) + 1;
  const gy = div(j, 1461) - 100100 + div(8 - gm, 6);
  return { gy, gm, gd };
}

interface JalCal {
  leap: number;
  gy: number;
  march: number;
}

function jalCal(jy: number): JalCal {
  const bl = BREAKS.length;
  const gy = jy + 621;
  let leapJ = -14;
  let jp = BREAKS[0];
  if (jy < jp || jy >= BREAKS[bl - 1]) throw new Error(`Invalid Jalaali year ${jy}`);
  let jump = 0;
  for (let i = 1; i < bl; i += 1) {
    const jm = BREAKS[i];
    jump = jm - jp;
    if (jy < jm) break;
    leapJ = leapJ + div(jump, 33) * 8 + div(mod(jump, 33), 4);
    jp = jm;
  }
  let n = jy - jp;
  leapJ = leapJ + div(n, 33) * 8 + div(mod(n, 33) + 3, 4);
  if (mod(jump, 33) === 4 && jump - n === 4) leapJ += 1;
  const leapG = div(gy, 4) - div((div(gy, 100) + 1) * 3, 4) - 150;
  const march = 20 + leapJ - leapG;
  if (jump - n < 6) n = n - jump + div(jump + 4, 33) * 33;
  let leap = mod(mod(n + 1, 33) - 1, 4);
  if (leap === -1) leap = 4;
  return { leap, gy, march };
}

/** The Julian Day Number of a Jalaali date. */
export function jalaaliToDay(jy: number, jm: number, jd: number): number {
  const r = jalCal(jy);
  return gregorianToDay(r.gy, 3, r.march) + (jm - 1) * 31 - div(jm, 7) * (jm - 7) + jd - 1;
}

/** The Jalaali date for a Julian Day Number. */
export function dayToJalaali(day: number): JalaaliDate {
  const gy = dayToGregorian(day).gy;
  let jy = gy - 621;
  const r = jalCal(jy);
  const jdn1f = gregorianToDay(gy, 3, r.march);
  let k = day - jdn1f;
  if (k >= 0) {
    if (k <= 185) return { jy, jm: 1 + div(k, 31), jd: mod(k, 31) + 1 };
    k -= 186;
  } else {
    jy -= 1;
    k += 179;
    if (r.leap === 1) k += 1;
  }
  return { jy, jm: 7 + div(k, 30), jd: mod(k, 30) + 1 };
}

/** The UTC instant at the start of a Jalaali date. */
export function jalaaliStartUtc(jy: number, jm: number, jd = 1): Date {
  return new Date((jalaaliToDay(jy, jm, jd) - JDN_UNIX_EPOCH) * 86_400_000);
}

/** The Julian Day Number of a UTC instant. */
export function dateToDay(date: Date): number {
  return Math.floor(date.getTime() / 86_400_000) + JDN_UNIX_EPOCH;
}

/** The Jalaali year a UTC instant falls in. */
export function jalaaliYearOf(date: Date): number {
  return dayToJalaali(dateToDay(date)).jy;
}

/** Twelve month buckets for a Jalaali year: `{ key: '1405-01', starts_at }`. */
export function jalaaliYearBuckets(jy: number): Array<{ key: string; starts_at: string }> {
  return Array.from({ length: 12 }, (_, index) => {
    const jm = index + 1;
    return {
      key: `${jy}-${String(jm).padStart(2, '0')}`,
      starts_at: jalaaliStartUtc(jy, jm).toISOString(),
    };
  });
}

/** The [start, end] instants of a Jalaali year (end exclusive). */
export function jalaaliYearRange(jy: number): { start: Date; end: Date } {
  return { start: jalaaliStartUtc(jy, 1), end: jalaaliStartUtc(jy + 1, 1) };
}