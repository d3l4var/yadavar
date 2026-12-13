import { All, Controller, Req, Res } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { scaled } from '../common/http/throttle';
import type { Request, Response } from 'express';
import { Public } from '../common/auth/public.decorator';
import { PrismaService } from '../common/prisma/prisma.service';
import { CalendarExportService } from '../calendar/calendar-export.service';

/**
 * CalDAV, read-only — P3.4, External Integration §9.
 *
 * Apple Calendar and Thunderbird speak CalDAV, not "download an .ics once". This
 * serves the same calendar the feed token already exposes, over the protocol those
 * clients understand:
 *
 *   OPTIONS  → what this server supports
 *   PROPFIND → the principal, then the calendar collection
 *   REPORT   → the events in the collection
 *   GET      → the whole calendar as text/calendar
 *
 * Decided deliberately:
 *
 *  * **Read-only.** Every write verb (PUT/DELETE/MKCALENDAR) answers 403. A
 *    half-implemented write path is how a sync client silently destroys a
 *    calendar; refusing is honest and the user keeps editing in Yadavar.
 *  * **Basic auth with the feed token as the password.** That is what a CalDAV
 *    client can hold: no OAuth dance, no cookie. The token is revocable, and
 *    revoking it kills the sync — the same token the ICS feed uses, so there is
 *    one thing to rotate, not two.
 *  * **One collection per calendar**, each with its own ctag, so a client can see
 *    that something changed without downloading everything.
 */

const DAV_NS = 'DAV:';
const CALDAV_NS = 'urn:ietf:params:xml:ns:caldav';
const CS_NS = 'http://calendarserver.org/ns/';

const xmlEscape = (value: string) =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// A CalDAV client polls; a password guesser also polls. 120/min is generous for
// the first and useless for the second (the token alone is 32 random bytes).
@Throttle({ minute: { limit: scaled(120), ttl: 60_000 }, hour: { limit: scaled(3_000), ttl: 3_600_000 } })
@Controller('caldav')
@Public()
export class CalDavController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly exportService: CalendarExportService,
  ) {}

  /**
   * One handler for every verb: a CalDAV client sends PROPFIND and REPORT, and
   * Nest has no decorator for either. Branching on `req.method` keeps the protocol
   * in one readable place instead of scattered across handlers.
   */
  @All('*')
  async handle(@Req() req: Request, @Res() res: Response) {
    res.setHeader('DAV', '1, 2, calendar-access');
    res.setHeader('MS-Author-Via', 'DAV');

    const userId = await this.authenticate(req);
    if (!userId) {
      // A CalDAV client shows this as "wrong password", which is exactly right.
      res.setHeader('WWW-Authenticate', 'Basic realm="Yadavar CalDAV"');
      return res.status(401).json({ error: 'authentication required' });
    }

    // Express 5 no longer fills `params[0]` for a `*` route, and `req.path` is the
    // full URL (`/api/v1/caldav/...`). Strip the mount point from the original URL
    // instead — it is the only form that is true for every verb.
    const path = this.normalizePath((req.originalUrl ?? req.url ?? '').split('?')[0].replace(/^.*?\/caldav/, ''));
    const method = req.method.toUpperCase();

    if (method === 'OPTIONS') {
      return res.status(200).setHeader('Allow', 'OPTIONS, PROPFIND, REPORT, GET, HEAD').end();
    }

    if (method === 'PROPFIND') return this.propfind(userId, path, req, res);
    if (method === 'REPORT') return this.report(userId, path, res);
    if (method === 'GET' || method === 'HEAD') return this.getCalendar(userId, path, res);

    // Writes are refused rather than half-done.
    return res.status(403).json({ error: 'this CalDAV endpoint is read-only' });
  }

  // ---------- verbs ----------

  private async propfind(userId: string, path: string, req: Request, res: Response) {
    const calendars = await this.prisma.calendars.findMany({
      where: { user_id: userId },
      select: { id: true, name: true, updated_at: true },
      orderBy: { created_at: 'asc' },
    });

    // `/caldav/` — the principal and its calendar home.
    if (path === '' || path === '/') {
      const depth = String(req.headers.depth ?? '0');
      const responses = [
        this.response(`/api/v1/caldav/`, [
          `<d:resourcetype><d:collection/></d:resourcetype>`,
          `<d:displayname>Yadavar</d:displayname>`,
          `<d:current-user-principal><d:href>/api/v1/caldav/</d:href></d:current-user-principal>`,
          `<c:calendar-home-set><d:href>/api/v1/caldav/calendars/</d:href></c:calendar-home-set>`,
        ]),
      ];
      if (depth !== '0') {
        for (const calendar of calendars) {
          responses.push(this.calendarResponse(calendar));
        }
      }
      return this.multistatus(res, responses);
    }

    // `/caldav/calendars/` — the collection listing.
    if (path === '/calendars' || path === '/calendars/') {
      return this.multistatus(res, calendars.map((calendar) => this.calendarResponse(calendar)));
    }

    const id = this.calendarIdFrom(path);
    const calendar = id ? calendars.find((row) => row.id === id) : undefined;
    if (!calendar) return res.status(404).json({ error: 'calendar not found' });
    return this.multistatus(res, [this.calendarResponse(calendar)]);
  }

  private async report(userId: string, path: string, res: Response) {
    const id = this.calendarIdFrom(path);
    if (!id) return res.status(400).json({ error: 'REPORT is only supported on a calendar collection' });

    const calendar = await this.prisma.calendars.findFirst({ where: { id, user_id: userId }, select: { id: true } });
    if (!calendar) return res.status(404).json({ error: 'calendar not found' });

    // One resource per collection: the client fetches it once and keeps a ctag.
    const href = `/api/v1/caldav/calendars/${calendar.id}/calendar.ics`;
    const body = [
      this.response(href, [
        `<d:getetag>"${await this.etag(userId, calendar.id)}"</d:getetag>`,
        `<d:getcontenttype>text/calendar; charset=utf-8; component=VEVENT</d:getcontenttype>`,
      ]),
    ];
    return this.multistatus(res, body);
  }

  private async getCalendar(userId: string, path: string, res: Response) {
    const id = this.calendarIdFrom(path);
    if (!id) return res.status(404).json({ error: 'calendar not found' });

    const calendar = await this.prisma.calendars.findFirst({ where: { id, user_id: userId }, select: { id: true } });
    if (!calendar) return res.status(404).json({ error: 'calendar not found' });

    const ics = await this.exportService.generateICS(userId);
    res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
    res.setHeader('ETag', `"${await this.etag(userId, calendar.id)}"`);
    return res.status(200).send(ics);
  }

  // ---------- helpers ----------

  /** Basic auth only: `Authorization: Basic *** */
  private async authenticate(req: Request): Promise<string | null> {
    const header = req.headers.authorization;
    if (!header?.startsWith('Basic ')) return null;
    const decoded = Buffer.from(header.slice(6), 'base64').toString('utf8');
    const separator = decoded.indexOf(':');
    if (separator < 0) return null;
    const token = decoded.slice(separator + 1);
    return this.exportService.validateFeedToken(token);
  }

  private normalizePath(path: string): string {
    // `/`, `/calendars`, `/calendars/<id>`, `/calendars/<id>/calendar.ics`
    const trimmed = path.replace(/\/+$/, '');
    return trimmed || '/';
  }

  private calendarIdFrom(path: string): string | null {
    const match = /^\/calendars\/([0-9a-f-]{36})(\/|$)/i.exec(path.endsWith('.ics') ? path : path + '/');
    return match ? match[1] : null;
  }

  private async etag(userId: string, calendarId: string): Promise<string> {
    const latest = await this.prisma.calendar_entries.findFirst({
      where: { calendar_id: calendarId, deleted_at: null },
      orderBy: { updated_at: 'desc' },
      select: { updated_at: true },
    });
    // A ctag only has to change when the collection changes; the newest entry's
    // timestamp is that fact, and it needs no extra table.
    return `${calendarId.slice(0, 8)}-${(latest?.updated_at ?? new Date(0)).getTime()}`;
  }

  private calendarResponse(calendar: { id: string; name: string; updated_at?: Date | null }) {
    return this.response(`/api/v1/caldav/calendars/${calendar.id}/`, [
      `<d:resourcetype><d:collection/><c:calendar/></d:resourcetype>`,
      `<d:displayname>${xmlEscape(calendar.name)}</d:displayname>`,
      `<d:supported-report-set><d:supported-report><d:report><c:calendar-query/></d:report></d:supported-report></d:supported-report-set>`,
      `<cs:getctag>${(calendar.updated_at ?? new Date(0)).getTime()}</cs:getctag>`,
    ]);
  }

  private response(href: string, props: string[]) {
    return `<d:response><d:href>${xmlEscape(href)}</d:href><d:propstat><d:prop>${props.join('')}</d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`;
  }

  private multistatus(res: Response, responses: string[]) {
    const body = `<?xml version="1.0" encoding="utf-8"?>\n<d:multistatus xmlns:d="${DAV_NS}" xmlns:c="${CALDAV_NS}" xmlns:cs="${CS_NS}">${responses.join('')}</d:multistatus>`;
    return res.status(207).setHeader('Content-Type', 'application/xml; charset=utf-8').send(body);
  }
}