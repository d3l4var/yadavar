import type { calendar_entries } from '@prisma/client';
import { Injectable, NotFoundException } from '@nestjs/common';
import { createHash, randomBytes } from 'crypto';
import { PrismaService } from '../common/prisma/prisma.service';

/**
 * Calendar Export Service — External Integration Architecture §4.2.
 *
 * Generates iCalendar (RFC 5545) output from the user's calendar entries.
 * Two access modes:
 *   1. JWT-authenticated: GET /calendar/export.ics (full control, from/to params)
 *   2. Feed Token: GET /calendar/feed.ics?token=<token> (read-only, long-lived)
 *
 * The feed token is stored as a SHA-256 hash in users.preferences.calendarFeedToken.
 * The raw token is returned once when generated; afterwards only the hash is kept.
 */
@Injectable()
export class CalendarExportService {
  constructor(private prisma: PrismaService) {}

  /**
   * Generate ICS for a user's calendar entries in the given date range.
   * @param userId — the owner
   * @param from — start date (default: today)
   * @param to — end date (default: 90 days from today)
   * @param includeTentative — include FLEXIBLE_ACTIVITY entries (default: true)
   */
  async generateICS(
    userId: string,
    from: Date = new Date(),
    to: Date = daysFromNow(90),
    includeTentative: boolean = true,
  ): Promise<string> {
    const user = await this.prisma.users.findUnique({
      where: { id: userId },
      select: { timezone: true },
    });
    const timezone = user?.timezone || 'UTC';

    const entries = await this.prisma.calendar_entries.findMany({
      where: {
        calendars: { user_id: userId },
        deleted_at: null,
        // Overlap, not containment: an entry that starts before `from` or ends
        // after `to` still belongs in the window (a multi-day event, a block
        // straddling the boundary). Containment silently dropped those.
        start_at: { lt: to },
        end_at: { gt: from },
        ...(includeTentative ? {} : { entry_type: 'FIXED_COMMITMENT' }),
      },
      orderBy: { start_at: 'asc' },
    });

    const vevents = entries.map((e) => this.formatVEvent(e, timezone)).join('\r\n');
    const raw = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//Yadavar//Calendar//FA',
      'X-WR-CALNAME:یادآور',
      `X-WR-TIMEZONE:${timezone}`,
      'CALSCALE:GREGORIAN',
      'METHOD:PUBLISH',
      vevents,
      'END:VCALENDAR',
    ]
      .filter(Boolean)
      .join('\r\n');

    // RFC 5545 §3.1: fold every content line at 75 octets. Google and Apple
    // both choke on long unfolded lines — a Persian description is easily 200
    // octets because each character is two.
    return raw
      .split('\r\n')
      .map((line) => foldLine(line))
      .join('\r\n') + '\r\n';
  }

  /**
   * Generate or rotate the feed token for a user.
   * Returns the raw token (shown once). The hash is stored in preferences.
   */
  async generateFeedToken(userId: string): Promise<string> {
    const token = 'ydv_feed_' + randomBytes(32).toString('hex');
    const tokenHash = sha256(token);

    const user = await this.prisma.users.findUnique({
      where: { id: userId },
      select: { preferences: true },
    });
    if (!user) throw new NotFoundException();

    const prefs = (user.preferences as Record<string, unknown>) ?? {};
    prefs.calendarFeedToken = tokenHash;

    await this.prisma.users.update({
      where: { id: userId },
      data: { preferences: prefs as never },
    });

    return token;
  }

  /**
   * Validate a feed token and return the userId it belongs to.
   * Returns null if the token is invalid or has been revoked.
   */
  async validateFeedToken(token: string): Promise<string | null> {
    if (!token.startsWith('ydv_feed_')) return null;
    const tokenHash = sha256(token);

    // Look the hash up on its own, so the partial expression index
    // (`0015_feed_token_index`) is the access path. Adding `status = 'ACTIVE'` to the
    // WHERE makes the planner prefer the status index and scan every active user —
    // measured with EXPLAIN on the live database, not assumed. The account checks
    // happen on the one row that came back.
    const user = await this.prisma.users.findFirst({
      where: { preferences: { path: ['calendarFeedToken'], equals: tokenHash } },
      select: { id: true, status: true, deleted_at: true },
    });

    if (!user || user.status !== 'ACTIVE' || user.deleted_at !== null) return null;
    return user.id;
  }

  /**
   * Revoke the feed token (deletes the hash from preferences).
   */
  async revokeFeedToken(userId: string): Promise<void> {
    const user = await this.prisma.users.findUnique({
      where: { id: userId },
      select: { preferences: true },
    });
    if (!user) throw new NotFoundException();

    const prefs = (user.preferences as Record<string, unknown>) ?? {};
    delete prefs.calendarFeedToken;

    await this.prisma.users.update({
      where: { id: userId },
      data: { preferences: prefs as never },
    });
  }

  /**
   * Format a single calendar entry as a VEVENT block.
   */
  private formatVEvent(entry: calendar_entries, timezone: string): string {
    const lines = ['BEGIN:VEVENT', `UID:${entry.id}@yadavar.app`];

    if (entry.all_day) {
      // RFC 5545 §3.6.1: all-day events use DATE values, and DTEND is
      // exclusive — the day after the last day. A UTC timestamp here is wrong
      // and makes Google/Apple render an all-day event at 03:30 Tehran time.
      // All-day dates are *local* dates. Formatting them from the UTC instant
      // puts an entry that starts at 00:30 Tehran (21:00Z the day before) on the
      // wrong day.
      const startDay = formatICSDateOnly(entry.start_at, timezone);
      const endDay = formatICSDateOnly(addOneDayIfSameOrBefore(entry.start_at, entry.end_at, timezone), timezone);
      lines.push(`DTSTART;VALUE=DATE:${startDay}`);
      lines.push(`DTEND;VALUE=DATE:${endDay}`);
    } else {
      lines.push(`DTSTART:${formatICSDate(entry.start_at)}`);
      lines.push(`DTEND:${formatICSDate(entry.end_at)}`);
    }

    lines.push(`DTSTAMP:${formatICSDate(new Date())}`);
    lines.push(`SUMMARY:${escapeICS(entry.title)}`);

    if (entry.description) {
      lines.push(`DESCRIPTION:${escapeICS(entry.description)}`);
    }
    if (entry.location) {
      lines.push(`LOCATION:${escapeICS(entry.location)}`);
    }

    // Status: CONFIRMED for fixed, TENTATIVE for flexible
    const status = entry.entry_type === 'FIXED_COMMITMENT' ? 'CONFIRMED' : 'TENTATIVE';
    lines.push(`STATUS:${status}`);

    lines.push('END:VEVENT');
    return lines.join('\r\n');
  }
}

/** RFC 5545 §3.1 line length limit, in octets (not characters). */
const MAX_LINE_OCTETS = 75;

/**
 * Fold one content line at 75 octets, continuation lines starting with a single
 * space.
 *
 * The split is made on a UTF-8 boundary: cutting inside a multi-byte character
 * produces mojibake, which is exactly what happens to Persian text if you slice
 * the string by code units instead of bytes.
 */
export function foldLine(line: string): string {
  const bytes = Buffer.from(line, 'utf8');
  if (bytes.length <= MAX_LINE_OCTETS) return line;

  const parts: string[] = [];
  let offset = 0;
  let limit = MAX_LINE_OCTETS;

  while (offset < bytes.length) {
    let end = Math.min(offset + limit, bytes.length);
    // 0b10xxxxxx is a continuation byte — step back to the character start.
    while (end > offset && end < bytes.length && (bytes[end] & 0xc0) === 0x80) end -= 1;
    if (end === offset) end = Math.min(offset + limit, bytes.length);
    parts.push(bytes.subarray(offset, end).toString('utf8'));
    offset = end;
    // Continuation lines lose one octet to the leading space.
    limit = MAX_LINE_OCTETS - 1;
  }

  return parts.join('\r\n ');
}

/**
 * Format a Date as an iCalendar UTC timestamp: YYYYMMDDTHHMMSSZ
 */
function formatICSDate(date: Date): string {
  return date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
}

/**
 * Format a Date as an iCalendar DATE value: YYYYMMDD in the *user's* timezone.
 *
 * `toISOString()` is UTC, so an entry at 00:30 Tehran (21:00Z the day before)
 * was exported one day early. `en-CA` formats as YYYY-MM-DD.
 */
function formatICSDateOnly(date: Date, timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: safeTimeZone(timeZone),
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  })
    .format(date)
    .replace(/-/g, '');
}

/** An invalid IANA zone throws inside Intl; fall back to UTC rather than 500. */
function safeTimeZone(timeZone: string): string {
  try {
    new Intl.DateTimeFormat('en-CA', { timeZone }).format(new Date());
    return timeZone;
  } catch {
    return 'UTC';
  }
}

/**
 * For all-day events DTEND is exclusive, so it must be strictly after DTSTART's
 * day. If the stored end is the same day (or earlier), advance it by one day.
 */
function addOneDayIfSameOrBefore(start: Date, end: Date, timeZone: string): Date {
  const startDay = formatICSDateOnly(start, timeZone);
  const endDay = formatICSDateOnly(end, timeZone);
  if (endDay > startDay) return end;
  const d = new Date(start);
  d.setUTCDate(d.getUTCDate() + 1);
  return d;
}

/**
 * Escape special characters for ICS text values (RFC 5545 §3.3.11).
 * Commas, semicolons, newlines, and backslashes must be escaped.
 */
function escapeICS(text: string): string {
  return text
    // A raw CR inside a value ends the line for every parser; normalise first.
    .replace(/\r\n?/g, '\n')
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\n/g, '\\n');
}

function sha256(input: string): string {
  return createHash('sha256').update(input).digest('hex');
}

function daysFromNow(n: number): Date {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return d;
}