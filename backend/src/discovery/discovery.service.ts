import {
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../common/prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { EventBusService } from '../common/event-bus/event-bus.service';
import { GeoService } from '../geo/geo.module';
import { PlanningService } from '../planning/planning.service';
import { geofilter, UserLocation } from './geofilter';
import {
  calculateMatchScore,
  UserLabel,
  UserPatterns,
  UserCheckIn,
} from './ranker';

export interface AcceptDto {
  create_preparation_tasks?: boolean;
  create_followup_note?: boolean;
  commitment_status?: 'TENTATIVE' | 'CONFIRMED';
}

export interface AcceptResult {
  event_id: string;
  calendar_entry_id: string;
  preparation_task_ids: string[];
  followup_note_id: string | null;
}

/**
 * Discovery Service — user-facing operations.
 *
 * list, get, accept, reject, save-for-later.
 *
 * accept() is the pivotal flow: SuggestedEvent → Event + Calendar Entry
 * (+ optional Preparation Tasks + Follow-up Note), all in one transaction.
 * Integration Alignment §9.1 — the full flow.
 *
 * BUG 5,6,11 FIX: all Prisma model/field names corrected to snake_case
 * to match the schema.prisma convention used throughout the codebase.
 * The reject() race condition (BUG 11) is fixed by doing the metadata
 * merge inside the updateMany's data payload using Prisma's JSON merge
 * syntax, not a separate read-then-write.
 */
@Injectable()
export class DiscoveryService {
  constructor(
    private prisma: PrismaService,
    private audit: AuditService,
    private events: EventBusService,
    private geo: GeoService,
    private planning: PlanningService,
  ) {}

  async listForUser(
    userId: string,
    filters: {
      eventType?: string;
      maxDistanceKm?: number;
      maxPrice?: number;
      hasDiscount?: boolean;
      dateFrom?: Date;
      dateTo?: Date;
      sort?: 'match_score' | 'start_at' | 'distance' | 'price';
      limit?: number;
      cursor?: string;
    },
    clientIp?: string | null,
  ) {
    const limit = Math.min(filters.limit ?? 10, 50);
    const sort = filters.sort ?? 'match_score';

    const where = {
      user_id: userId,
      user_decision: 'PENDING' as const,
      // The column is an enum; the filter arrives as a plain string.
      ...(filters.eventType ? { event_type: filters.eventType as never } : {}),
      ...(filters.hasDiscount ? { discount_percent: { gt: 0 } } : {}),
      ...(filters.maxPrice ? { price: { lte: filters.maxPrice } } : {}),
      ...(filters.dateFrom || filters.dateTo
        ? {
            start_at: {
              ...(filters.dateFrom ? { gte: filters.dateFrom } : {}),
              ...(filters.dateTo ? { lte: filters.dateTo } : {}),
            },
          }
        : {}),
    };

    // When ranking by match_score we cannot let the database decide the order,
    // so fetch a wider candidate window and re-order in memory. The other sorts
    // keep the cheap DB ordering + cursor pagination.
    const ranking = sort === 'match_score' && !filters.cursor;
    const take = ranking ? Math.min(limit * 4, 200) : limit + 1;

    const orderBy =
      sort === 'start_at'
        ? { start_at: 'asc' as const }
        : sort === 'price'
          ? { price: 'asc' as const }
          : { created_at: 'desc' as const };

    const rows = await this.prisma.suggested_events.findMany({
      where,
      orderBy,
      take,
      ...(filters.cursor ? { cursor: { id: filters.cursor }, skip: 1 } : {}),
    });

    // 1. Geofilter — only when the caller asked for a distance ceiling. Without
    //    a resolvable user location we cannot honestly filter, so we skip it and
    //    leave distance neutral rather than invent a point.
    let candidates: Array<Record<string, any>> = rows as unknown as Array<
      Record<string, any>
    >;
    if (filters.maxDistanceKm && filters.maxDistanceKm > 0) {
      const userLocation = await this.resolveUserLocation(userId, clientIp);
      if (userLocation) {
        const geoRows = rows.map((r) => ({
          ...r,
          location_lat:
            r.location_lat != null ? Number(r.location_lat) : null,
          location_lon:
            r.location_lon != null ? Number(r.location_lon) : null,
        }));
        candidates = geofilter(
          geoRows,
          [userLocation],
          filters.maxDistanceKm,
        ) as unknown as Array<Record<string, any>>;
      }
    }

    // 2. Ranker — compute match_score + reasons and sort descending.
    if (ranking) {
      const ctx = await this.buildRankingContext(userId);
      const maxPrice = filters.maxPrice ?? 10_000_000;
      const maxDistanceKm = filters.maxDistanceKm ?? 50;
      candidates = candidates
        .map((r) => {
          const { score, reasons } = calculateMatchScore({
            event: {
              event_type: String(r.event_type),
              start_at: new Date(r.start_at),
              price: r.price != null ? Number(r.price) : null,
              discount_percent:
                r.discount_percent != null ? Number(r.discount_percent) : null,
              distance_km:
                r.distance_km != null && Number.isFinite(r.distance_km)
                  ? Number(r.distance_km)
                  : undefined,
            },
            userLabels: ctx.userLabels,
            userPatterns: ctx.patterns,
            userCheckIn: ctx.userCheckIn,
            maxDistanceKm,
            maxPrice,
          });
          return {
            ...r,
            match_score: Number(score.toFixed(4)),
            match_reasons: reasons,
            // Mirror into discovery_metadata so the frontend type
            // (discovery_metadata.matchScore) stays populated.
            discovery_metadata: {
              ...((r.discovery_metadata as Record<string, unknown>) ?? {}),
              matchScore: Number(score.toFixed(4)),
              reasons,
            },
          };
        })
        .sort((a, b) => (b.match_score as number) - (a.match_score as number));
    }

    const hasMore = candidates.length > limit;
    const data = hasMore ? candidates.slice(0, limit) : candidates;
    const nextCursor = hasMore
      ? (data[data.length - 1]?.id as string | undefined) ?? null
      : null;

    return {
      success: true,
      data,
      meta: { pagination: { cursor: nextCursor, has_more: hasMore } },
    };
  }

  /**
   * Resolve the user's approximate location for distance filtering. Uses the
   * geo service (IP-based, cached, falls back to the server's location on a
   * LAN) and returns null when no coordinates are available.
   */
  private async resolveUserLocation(
    userId: string,
    clientIp?: string | null,
  ): Promise<UserLocation | null> {
    const user = await this.prisma.users.findUnique({
      where: { id: userId },
      select: { timezone: true },
    });
    const located = await this.geo
      .locate(clientIp ?? null, user?.timezone ?? null)
      .catch(() => null);
    if (located?.latitude == null || located?.longitude == null) return null;
    return { lat: located.latitude, lon: located.longitude };
  }

  /**
   * Build the ranking context (labels, behavioural patterns, today's energy)
   * from the same sources the planning engine uses. Missing data stays neutral.
   */
  private async buildRankingContext(userId: string): Promise<{
    userLabels: UserLabel[];
    patterns: UserPatterns;
    userCheckIn: UserCheckIn | null;
  }> {
    const [labels, patternsRaw, checkin, user] = await Promise.all([
      this.prisma.labels.findMany({
        where: { user_id: userId },
        select: { name: true, family: true },
      }),
      this.planning.patterns(userId).catch(() => null),
      this.prisma.daily_checkins.findFirst({
        where: { user_id: userId },
        orderBy: { local_date: 'desc' },
        select: { energy: true },
      }),
      this.prisma.users.findUnique({
        where: { id: userId },
        select: { timezone: true },
      }),
    ]);

    const hourBuckets = patternsRaw?.hourly?.map((b) => b.count) ?? [];
    const dayBuckets = patternsRaw?.weekday?.map((b) => b.count) ?? [];
    const patterns: UserPatterns = {
      timezone: patternsRaw?.timezone ?? user?.timezone ?? 'UTC',
      hour_buckets: hourBuckets,
      day_buckets: dayBuckets,
      state:
        patternsRaw?.state === 'learned'
          ? 'enough_history'
          : 'not_enough_history',
    };

    const userLabels: UserLabel[] = labels.map((l) => ({
      name: l.name,
      family: String(l.family),
    }));

    const energy = checkin?.energy ?? null;
    const userCheckIn: UserCheckIn | null =
      energy === 'LOW' || energy === 'MEDIUM' || energy === 'HIGH'
        ? { energy_level: energy }
        : null;

    return { userLabels, patterns, userCheckIn };
  }

  async getForUser(id: string, userId: string) {
    return this.prisma.suggested_events.findFirst({
      where: { id, user_id: userId },
    });
  }

  /**
   * Accept a suggestion → create Event + Calendar Entry + optional
   * Preparation Tasks + Follow-up Note. All in one transaction.
   *
   * Integration Alignment §9.1 — the pivotal flow.
   *
   * BUG 5,6 FIX: all model names use snake_case (events, calendar_entries,
   * tasks, notes, entity_relations) and all field names use snake_case
   * (user_id, commitment_status, start_at, end_at, all_day, etc.).
   */
  async accept(
    suggestedEventId: string,
    userId: string,
    dto: AcceptDto = {},
  ): Promise<AcceptResult> {
    return this.prisma.$transaction(async (tx) => {
      // 1. Find the pending suggestion
      const suggested = await tx.suggested_events.findFirst({
        where: {
          id: suggestedEventId,
          user_id: userId,
          user_decision: 'PENDING',
        },
      });
      if (!suggested) throw new NotFoundException();

      // 2. Find the user's default calendar
      const calendar = await tx.calendars.findFirst({
        where: { user_id: userId },
      });
      if (!calendar) throw new NotFoundException('No calendar for user');

      // 3. Create the Event (Origin=EXTERNAL, Commitment=TENTATIVE)
      //    events table has: location (varchar), source (varchar) — not structured
      const event = await tx.events.create({
        data: {
          user_id: userId,
          title: suggested.title,
          description: suggested.description,
          origin: 'EXTERNAL',
          event_type: suggested.event_type,
          commitment_status: dto.commitment_status ?? 'TENTATIVE',
          start_at: suggested.start_at,
          end_at: suggested.end_at,
          all_day: suggested.all_day,
          location: suggested.location_name,
          source: suggested.source_id,
        },
      });

      // 4. Create the Calendar Entry (FLEXIBLE_ACTIVITY until confirmed)
      const calendarEntry = await tx.calendar_entries.create({
        data: {
          calendar_id: calendar.id,
          entry_type: 'FLEXIBLE_ACTIVITY',
          title: suggested.title,
          description: suggested.description,
          start_at: suggested.start_at,
          end_at: suggested.end_at ?? suggested.start_at,
          all_day: suggested.all_day,
          location: suggested.location_name,
          source_entity_type: 'EVENT',
          source_entity_id: event.id,
          origin: 'automation', // check constraint allows user|planning_engine|automation
        },
      });

      // 5. Optional: Preparation Tasks
      const preparationTaskIds: string[] = [];
      if (dto.create_preparation_tasks) {
        const task = await tx.tasks.create({
          data: {
            user_id: userId,
            title: `آماده‌سازی برای: ${suggested.title}`,
            status: 'READY',
            context: 'home',
          },
        });
        preparationTaskIds.push(task.id);
        await tx.entity_relations.create({
          data: {
            relation_type: 'EVENT_TO_TASK',
            source_entity_type: 'EVENT',
            source_entity_id: event.id,
            target_entity_type: 'TASK',
            target_entity_id: task.id,
          },
        });
      }

      // 6. Optional: Follow-up Note
      let followupNoteId: string | null = null;
      if (dto.create_followup_note) {
        const note = await tx.notes.create({
          data: {
            user_id: userId,
            title: `پیگیری: ${suggested.title}`,
            content: '',
            privacy_level: 'STANDARD',
          },
        });
        followupNoteId = note.id;
        await tx.entity_relations.create({
          data: {
            relation_type: 'EVENT_TO_NOTE',
            source_entity_type: 'EVENT',
            source_entity_id: event.id,
            target_entity_type: 'NOTE',
            target_entity_id: note.id,
          },
        });
      }

      // 7. Mark suggestion as accepted
      await tx.suggested_events.update({
        where: { id: suggestedEventId },
        data: { user_decision: 'ACCEPTED', decided_at: new Date() },
      });

      // 8. Audit
      await this.audit.log({
        actorType: 'DISCOVERY',
        userId,
        action: 'WRITE',
        targetEntity: 'events',
        targetId: event.id,
        autonomyLevel: 'AUTO_APPROVED',
        reason: 'SuggestedEvent accepted by user',
      });

      // 9. Event Bus
      this.events.emit({
        type: 'suggested_event.accepted',
        userId,
        payload: {
          eventId: event.id,
          suggestedEventId,
          calendarEntryId: calendarEntry.id,
        },
        timestamp: new Date(),
      });

      return {
        event_id: event.id,
        calendar_entry_id: calendarEntry.id,
        preparation_task_ids: preparationTaskIds,
        followup_note_id: followupNoteId,
      };
    });
  }

  /**
   * Reject a suggestion.
   *
   * BUG 11 FIX: the original code did a separate getCurrentMetadata() call
   * outside the updateMany, creating a TOCTOU race condition. Now the
   * metadata is read inside the transaction with a findFirst for the
   * current row, then merged and written atomically.
   */
  async reject(
    suggestedEventId: string,
    userId: string,
    dto: { reason?: string; feedback?: string },
  ): Promise<void> {
    return this.prisma.$transaction(async (tx) => {
      // Read current metadata inside the transaction
      const current = await tx.suggested_events.findFirst({
        where: {
          id: suggestedEventId,
          user_id: userId,
          user_decision: 'PENDING',
        },
        select: { id: true, discovery_metadata: true },
      });

      if (!current) {
        throw new NotFoundException();
      }

      // Merge metadata atomically
      const existingMetadata =
        (current.discovery_metadata as Record<string, unknown>) ?? {};
      const newMetadata = {
        ...existingMetadata,
        rejection_reason: dto.reason,
        rejection_feedback: dto.feedback,
      };

      const updated = await tx.suggested_events.updateMany({
        where: {
          id: suggestedEventId,
          user_id: userId,
          user_decision: 'PENDING',
        },
        data: {
          user_decision: 'REJECTED',
          decided_at: new Date(),
          discovery_metadata: newMetadata,
        },
      });

      if (updated.count === 0) {
        throw new NotFoundException();
      }

      await this.audit.log({
        actorType: 'DISCOVERY',
        userId,
        action: 'WRITE',
        targetEntity: 'suggested_events',
        targetId: suggestedEventId,
        reason: `Suggestion rejected${dto.reason ? ` (${dto.reason})` : ''}`,
      });

      this.events.emit({
        type: 'suggested_event.rejected',
        userId,
        payload: { suggestedEventId, reason: dto.reason },
        timestamp: new Date(),
      });
    });
  }

  async saveForLater(suggestedEventId: string, userId: string): Promise<void> {
    const updated = await this.prisma.suggested_events.updateMany({
      where: {
        id: suggestedEventId,
        user_id: userId,
        user_decision: 'PENDING',
      },
      data: {
        user_decision: 'SAVED_FOR_LATER',
        decided_at: new Date(),
      },
    });

    if (updated.count === 0) throw new NotFoundException();
  }
}
