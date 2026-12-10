import { Injectable, NotFoundException, UnauthorizedException } from '@nestjs/common';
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
    const entries = await this.prisma.calendar_entries.findMany({
      where: {
        calendars: { user_id: userId },
        deleted_at: null,
        start_at: { gte: from },
        end_at: { lte: to },
        ...(includeTentative ? {} : { entry_type: 'FIXED_COMMITMENT' }),
      },
      orderBy: { start_at: 'asc' },
    });

    const vevents = entries.map((e) => this.formatVEvent(e)).join('\r\n');
    return [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//Yadavar//Calendar//FA',
      'X-WR-CALNAME:یادآور',
      'X-WR-TIMEZONE:Asia/Tehran',
      'CALSCALE:GREGORIAN',
      'METHOD:PUBLISH',
      vevents,
      'END:VCALENDAR',
    ]
      .filter(Boolean)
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

    const user = await this.prisma.users.findFirst({
      where: {
        status: 'ACTIVE',
        deleted_at: null,
      },
      select: { id: true, preferences: true },
    });

    // Since preferences is JSONB, we can't filter on it in the WHERE clause
    // efficiently. We need to check all active users' preferences.
    // In practice this is fine — the number of active users is small.
    // For production scale, move the feed token to its own column with an index.
    const users = await this.prisma.users.findMany({
      where: { status: 'ACTIVE', deleted_at: null },
      select: { id: true, preferences: true },
    });

    for (const u of users) {
      const prefs = u.preferences as Record<string, unknown> | null;
      if (prefs?.calendarFeedToken === tokenHash) {
        return u.id;
      }
    }

    return null;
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
  private formatVEvent(entry: any): string {
    const lines = [
      'BEGIN:VEVENT',
      `UID:${entry.id}@yadavar.app`,
      `DTSTAMP:${formatICSDate(new Date())}`,
      `DTSTART:${formatICSDate(entry.start_at)}`,
      `DTEND:${formatICSDate(entry.end_at)}`,
      `SUMMARY:${escapeICS(entry.title)}`,
    ];

    if (entry.description) {
      lines.push(`DESCRIPTION:${escapeICS(entry.description)}`);
    }
    if (entry.location) {
      lines.push(`LOCATION:${escapeICS(entry.location)}`);
    }
    if (entry.all_day) {
      lines.push('X-MICROSOFT-ALLDAYEVENT:TRUE');
    }

    // Status: CONFIRMED for fixed, TENTATIVE for flexible
    const status = entry.entry_type === 'FIXED_COMMITMENT' ? 'CONFIRMED' : 'TENTATIVE';
    lines.push(`STATUS:${status}`);

    lines.push('END:VEVENT');
    return lines.join('\r\n');
  }
}

/**
 * Format a Date as an iCalendar UTC timestamp: YYYYMMDDTHHMMSSZ
 */
function formatICSDate(date: Date): string {
  return date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
}

/**
 * Escape special characters for ICS text values (RFC 5545 §3.3.11).
 * Commas, semicolons, newlines, and backslashes must be escaped.
 */
function escapeICS(text: string): string {
  return text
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
