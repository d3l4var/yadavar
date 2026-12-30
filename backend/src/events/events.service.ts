import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { Prisma, type events } from '@prisma/client';
import { PrismaService } from '../common/prisma/prisma.service';
import { AppError } from '../common/http/app-error';
import { LabelsService } from '../labels/labels.service';
import { EventBusService } from '../common/event-bus/event-bus.service';
import { CalendarService } from '../calendar/calendar.service';
import { resolveLimit } from '../common/pagination';

export const EventCreateSchema = z.object({
  title: z.string().trim().min(1).max(200),
  description: z.string().optional(),
  origin: z.enum(['PERSONAL', 'EXTERNAL', 'SUGGESTED']).optional(),
  event_type: z.string().min(1).max(50),
  commitment_status: z.enum(['TENTATIVE', 'CONFIRMED']).optional(),
  start_at: z.coerce.date().optional(),
  end_at: z.coerce.date().optional(),
  all_day: z.boolean().optional(),
  location: z.string().max(200).optional(),
  calendar_id: z.string().uuid().optional(),
  attendees: z.array(z.object({ name: z.string().trim().min(1), email: z.string().email().optional() })).optional(),
  label_ids: z.array(z.string().uuid()).optional(),
});

export const EventUpdateSchema = EventCreateSchema.partial().extend({
  // null clears the field: `undefined` means "not sent", so a plain string schema
  // made it impossible to clear the location or description of an event.
  description: z.string().nullable().optional(),
  location: z.string().max(200).nullable().optional(),
  // null clears both ends (a timeless event again); undefined keeps them.
  start_at: z.coerce.date().nullable().optional(),
  end_at: z.coerce.date().nullable().optional(),
  requires_confirmation: z.boolean().optional(),
  status: z.enum(['SUGGESTED', 'TENTATIVE', 'CONFIRMED', 'IN_PROGRESS', 'COMPLETED', 'CANCELED', 'ARCHIVED']).optional(),
});

export const AddToCalendarSchema = z.object({ calendar_id: z.string().uuid().optional() });
export const PreparationSchema = z.object({ template_type: z.string().trim().min(1).max(50), is_enabled: z.boolean().optional() });

@Injectable()
export class EventsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly labels: LabelsService,
    private readonly calendar: CalendarService,
    private readonly bus: EventBusService,
  ) {}

  async list(userId: string, q: Record<string, string | undefined>) {
    const search = q.search?.trim();
    const rows = await this.prisma.events.findMany({
      where: {
        user_id: userId,
        ...(q.origin ? { origin: q.origin as Prisma.eventsWhereInput['origin'] } : {}),
        ...(q.commitment_status ? { commitment_status: q.commitment_status as Prisma.eventsWhereInput['commitment_status'] } : {}),
        ...(q.status ? { status: q.status as Prisma.eventsWhereInput['status'] } : {}),
        ...(q.event_type ? { event_type: q.event_type } : {}),
        ...(q.start_date ? { start_at: { gte: new Date(q.start_date) } } : {}),
        ...(q.end_date ? { start_at: { lte: new Date(q.end_date) } } : {}),
        // Undated events (captured before they have a time) sit outside both
        // range windows; this flag fetches exactly them.
        ...(q.timeless === 'true' || q.timeless === '1' ? { start_at: null } : {}),
        ...(search
          ? {
              OR: [
                { title: { contains: search, mode: 'insensitive' } },
                { description: { contains: search, mode: 'insensitive' } },
                { location: { contains: search, mode: 'insensitive' } },
              ],
            }
          : {}),
        ...(q.label_id ? { label_relations: { some: { label_id: q.label_id, entity_type: 'EVENT' } } } : {}),
      },
      // `sort=desc` is for the past window: newest first, so the recent past is
      // not cut off by events from years ago.
      orderBy:
        q.sort === 'desc'
          ? [{ start_at: { sort: 'desc', nulls: 'last' } }, { created_at: 'desc' }]
          : [{ start_at: 'asc' }, { created_at: 'desc' }],
      take: resolveLimit(q, 100),
      include: { event_attendees: true },
    });
    const labelMap = await this.labels.labelsFor('EVENT', rows.map((r) => r.id));
    return rows.map((r) => ({ ...r, labels: labelMap.get(r.id) ?? [] }));
  }

  async get(userId: string, id: string) {
    const row = await this.prisma.events.findFirst({
      where: { id, user_id: userId },
      include: { event_attendees: true, event_preparations: true, event_followups: true },
    });
    if (!row) throw AppError.notFound('Event', id);
    const labelMap = await this.labels.labelsFor('EVENT', [id]);
    return { ...row, labels: labelMap.get(id) ?? [] };
  }

  async create(userId: string, dto: z.infer<typeof EventCreateSchema>) {
    if (dto.start_at && dto.end_at && dto.end_at <= dto.start_at) throw AppError.validation('end_at must be > start_at');
    // Same rule as PATCH: an event is timeless (both absent) or has both ends.
    // A start without an end could never be edited later through the edit form.
    if (!!dto.start_at !== !!dto.end_at) {
      throw AppError.validation('Event needs both start_at and end_at, or neither', { event_partial: 'time' });
    }
    const event = await this.prisma.events.create({
      data: {
        user_id: userId,
        title: dto.title,
        description: dto.description ?? null,
        origin: dto.origin ?? 'PERSONAL',
        event_type: dto.event_type,
        commitment_status: dto.commitment_status ?? 'TENTATIVE',
        status: dto.commitment_status === 'CONFIRMED' ? 'CONFIRMED' : 'TENTATIVE',
        start_at: dto.start_at ?? null,
        end_at: dto.end_at ?? null,
        all_day: dto.all_day ?? false,
        location: dto.location ?? null,
        ...(dto.attendees?.length
          ? { event_attendees: { create: dto.attendees.map((a) => ({ name: a.name, email: a.email ?? null })) } }
          : {}),
      },
      include: { event_attendees: true },
    });
    await this.labels.assignMany(userId, dto.label_ids, 'EVENT', event.id);

    // An event with a concrete time appears on the calendar immediately (ADR-004 keeps the entities separate).
    if (event.start_at && event.end_at) {
      await this.attachCalendarEntry(userId, event, dto.calendar_id);
    }
    return this.get(userId, event.id);
  }

  async update(userId: string, id: string, dto: z.infer<typeof EventUpdateSchema>) {
    const current = await this.get(userId, id);
    if (
      current.commitment_status === 'CONFIRMED' &&
      dto.commitment_status === 'TENTATIVE' &&
      !dto.requires_confirmation
    ) {
      throw AppError.autonomy('Downgrading a confirmed commitment requires explicit confirmation', {
        event_id: id,
        required_action: 'user_approval',
      });
    }
    // `??` would treat an explicit null as "keep the old value"; use presence.
    const start = dto.start_at !== undefined ? dto.start_at : current.start_at;
    const end = dto.end_at !== undefined ? dto.end_at : current.end_at;
    if ((dto.start_at !== undefined || dto.end_at !== undefined) && !!start !== !!end) {
      // Half a time range cannot exist: an event is either timeless (both null)
      // or has both ends. This also protects the calendar mirror from a one-sided move.
      throw AppError.validation('Event needs both start_at and end_at, or neither', { event_id: id });
    }
    if (start && end && end <= start) throw AppError.validation('end_at must be > start_at');

    await this.prisma.events.update({
      where: { id },
      data: {
        ...(dto.title !== undefined ? { title: dto.title } : {}),
        ...(dto.description !== undefined ? { description: dto.description } : {}),
        ...(dto.event_type !== undefined ? { event_type: dto.event_type } : {}),
        ...(dto.commitment_status !== undefined ? { commitment_status: dto.commitment_status } : {}),
        ...(dto.status !== undefined ? { status: dto.status } : {}),
        ...(dto.start_at !== undefined ? { start_at: dto.start_at } : {}),
        ...(dto.end_at !== undefined ? { end_at: dto.end_at } : {}),
        ...(dto.all_day !== undefined ? { all_day: dto.all_day } : {}),
        ...(dto.location !== undefined ? { location: dto.location } : {}),
      },
    });
    if (dto.attendees !== undefined) {
      // The list replaces the stored attendees: leaving someone out removes them.
      await this.prisma.event_attendees.deleteMany({ where: { event_id: id } });
      if (dto.attendees.length) {
        await this.prisma.event_attendees.createMany({
          data: dto.attendees.map((a) => ({ event_id: id, name: a.name, email: a.email ?? null })),
        });
      }
    }
    await this.labels.replaceMany(userId, dto.label_ids, 'EVENT', id);

    const updated = await this.get(userId, id);
    // Clearing both ends makes the event timeless; its block cannot exist without
    // both ends, so it goes back to the calendar pool (link cleared as well).
    if (updated.calendar_entry_id && (!updated.start_at || !updated.end_at)) {
      await this.calendar.deleteEntry(userId, updated.calendar_entry_id).catch(() => undefined);
      await this.prisma.events.update({ where: { id }, data: { calendar_entry_id: null } });
      return this.get(userId, id);
    }
    // A timeless event that just got both ends behaves like a newly created timed
    // event: it appears on the calendar at once. (Events that already had times
    // keep the explicit add-to-calendar path when their block was deleted.)
    if (
      !updated.calendar_entry_id &&
      updated.status !== 'CANCELED' &&
      !current.start_at &&
      !current.end_at &&
      updated.start_at &&
      updated.end_at
    ) {
      await this.attachCalendarEntry(userId, updated);
      return this.get(userId, id);
    }
    // The event is the source of truth for its mirrored block: a time change
    // moves the block, and title/location/description/all_day follow the event
    // instead of drifting apart from it.
    if (
      updated.calendar_entry_id &&
      (dto.start_at || dto.end_at || dto.all_day !== undefined || dto.title !== undefined || dto.location !== undefined || dto.description !== undefined)
    ) {
      // The event is the source of truth; its block is a mirror. The block can be
      // gone without the event knowing (a calendar entry is deleted directly, an
      // e2e cleanup wipes one), and `calendar_entry_id` then points at nothing.
      // That must not turn an ordinary edit into a 404 — clear the link and let
      // the edit through. Only a live block is moved.
      const linked = await this.calendar
        .updateEntry(userId, updated.calendar_entry_id, {
          // An event without a start has nothing to move; sending `null` would be
          // rejected by the calendar schema (and used to be silently accepted
          // because the parameter was `any`).
          ...(updated.start_at ? { start_at: updated.start_at } : {}),
          ...(updated.end_at ? { end_at: updated.end_at } : {}),
          ...(dto.all_day !== undefined ? { all_day: dto.all_day } : {}),
          ...(dto.title !== undefined ? { title: dto.title } : {}),
          ...(dto.location !== undefined ? { location: dto.location } : {}),
          ...(dto.description !== undefined ? { description: dto.description } : {}),
          // The user explicitly edited the event, so this is the confirmation the
          // fixed-commitment guard asks for; keep the entry type in sync too.
          requires_confirmation: true,
          entry_type: updated.commitment_status === 'CONFIRMED' ? 'FIXED_COMMITMENT' : 'FLEXIBLE_ACTIVITY',
        })
        .then(() => true)
        .catch((error: unknown) => {
          if (error instanceof AppError && error.status === 404) return false;
          throw error;
        });
      if (!linked) {
        await this.prisma.events.update({ where: { id }, data: { calendar_entry_id: null } });
        return this.get(userId, id);
      }
    }
    return updated;
  }

  async remove(userId: string, id: string) {
    const event = await this.get(userId, id);
    if (event.calendar_entry_id) {
      await this.calendar.deleteEntry(userId, event.calendar_entry_id).catch(() => undefined);
    }
    await this.prisma.events.delete({ where: { id } });
    return { deleted: true };
  }

  async confirm(userId: string, id: string) {
    await this.get(userId, id);
    const event = await this.prisma.events.update({
      where: { id },
      data: { commitment_status: 'CONFIRMED', status: 'CONFIRMED' },
    });
    if (event.calendar_entry_id) {
      // A dangling link must not 500 the confirmation: `update` throws P2025
      // when the block is gone, `updateMany` simply matches nothing.
      await this.prisma.calendar_entries.updateMany({
        where: { id: event.calendar_entry_id },
        data: { entry_type: 'FIXED_COMMITMENT' },
      });
    }
    // A confirmed commitment is the one event an external calendar most wants to
    // hear about; participants travel because they are already on the row.
    this.bus.emit({
      type: 'event.confirmed',
      userId,
      payload: {
        event_id: event.id,
        title: event.title,
        start_at: event.start_at,
        end_at: event.end_at,
        calendar_entry_id: event.calendar_entry_id,
      },
      timestamp: new Date(),
    });
    return this.get(userId, id);
  }

  async cancel(userId: string, id: string) {
    const existing = await this.get(userId, id);
    if (existing.calendar_entry_id) {
      // A cancelled event gives its slot back: the mirrored block goes with it
      // and the link is cleared, otherwise the event would keep pointing at a
      // block that no longer exists.
      await this.calendar.deleteEntry(userId, existing.calendar_entry_id).catch(() => undefined);
    }
    await this.prisma.events.update({
      where: { id },
      data: { status: 'CANCELED', canceled_at: new Date(), calendar_entry_id: null },
    });
    return this.get(userId, id);
  }

  async addToCalendar(userId: string, id: string, dto: z.infer<typeof AddToCalendarSchema>) {
    const event = await this.get(userId, id);
    if (event.status === 'CANCELED') {
      throw AppError.validation('Canceled event cannot be added to the calendar', {
        event_id: event.id,
        status: event.status,
      });
    }
    if (event.calendar_entry_id) {
      // A block deleted straight from the calendar leaves a dangling link;
      // clear it and re-attach instead of returning a 404 on a dead id.
      const existing = await this.calendar.getEntry(userId, event.calendar_entry_id).catch(() => null);
      if (existing) return existing;
      await this.prisma.events.update({ where: { id }, data: { calendar_entry_id: null } });
    }
    if (!event.start_at || !event.end_at) throw AppError.validation('Event has no start/end time to schedule');
    return this.attachCalendarEntry(userId, event, dto?.calendar_id);
  }

  private async attachCalendarEntry(userId: string, event: events, calendarId?: string) {
    // A calendar entry needs both ends. `events.start_at`/`end_at` are nullable
    // (an event can be captured before it has a time), and the calendar schema
    // rejects null — so say so instead of failing inside Prisma.
    if (!event.start_at || !event.end_at) {
      throw AppError.validation('Event needs a start and end time before it can be added to the calendar', {
        event_id: event.id,
      });
    }
    const cal = calendarId ? await this.calendar.assertCalendar(userId, calendarId) : (await this.calendar.listCalendars(userId))[0];
    if (!cal) throw AppError.validation('No calendar available for user');
    const entry = await this.calendar.createEntry(userId, {
      calendar_id: cal.id,
      entry_type: event.commitment_status === 'CONFIRMED' ? 'FIXED_COMMITMENT' : 'FLEXIBLE_ACTIVITY',
      title: event.title,
      description: event.description ?? undefined,
      start_at: event.start_at,
      end_at: event.end_at,
      all_day: event.all_day,
      location: event.location ?? undefined,
    });
    await this.prisma.calendar_entries.update({
      where: { id: entry.id },
      data: { source_entity_type: 'EVENT', source_entity_id: event.id },
    });
    await this.prisma.events.update({ where: { id: event.id }, data: { calendar_entry_id: entry.id } });
    return this.calendar.getEntry(userId, entry.id);
  }

  // ---------- Suggested events (F11) ----------
  async suggested(userId: string) {
    return this.prisma.suggested_events.findMany({
      where: { user_id: userId, user_decision: { in: ['PENDING', 'SAVED_FOR_LATER'] } },
      orderBy: { created_at: 'desc' },
    });
  }

  async decideSuggested(userId: string, id: string, decision: 'ACCEPTED' | 'REJECTED' | 'SAVED_FOR_LATER') {
    const s = await this.prisma.suggested_events.findFirst({ where: { id, user_id: userId } });
    if (!s) throw AppError.notFound('SuggestedEvent', id);
    await this.prisma.suggested_events.update({ where: { id }, data: { user_decision: decision, decided_at: new Date() } });
    if (decision !== 'ACCEPTED') return { decision, suggested_event_id: id };

    const event = await this.create(userId, {
      title: s.title,
      description: s.description ?? undefined,
      origin: 'EXTERNAL',
      event_type: s.event_type as never,
      commitment_status: 'TENTATIVE',
      start_at: s.start_at,
      end_at: s.end_at ?? undefined,
      location: s.location_name ?? undefined,
    });
    return { decision, suggested_event_id: id, event };
  }

  // ---------- Preparation / follow-up ----------
  async addPreparation(userId: string, id: string, dto: z.infer<typeof PreparationSchema>) {
    await this.get(userId, id);
    return this.prisma.event_preparations.upsert({
      where: { event_id_template_type: { event_id: id, template_type: dto.template_type } },
      create: { event_id: id, template_type: dto.template_type, is_enabled: dto.is_enabled ?? true },
      update: { is_enabled: dto.is_enabled ?? true },
    });
  }

  async addFollowup(userId: string, id: string, dto: z.infer<typeof PreparationSchema>) {
    await this.get(userId, id);
    return this.prisma.event_followups.upsert({
      where: { event_id_template_type: { event_id: id, template_type: dto.template_type } },
      create: { event_id: id, template_type: dto.template_type, is_enabled: dto.is_enabled ?? true },
      update: { is_enabled: dto.is_enabled ?? true },
    });
  }
}