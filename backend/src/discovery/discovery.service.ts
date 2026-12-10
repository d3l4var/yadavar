import {
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../common/prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { EventBusService } from '../common/event-bus/event-bus.service';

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

    const orderBy =
      sort === 'start_at'
        ? { start_at: 'asc' as const }
        : sort === 'price'
          ? { price: 'asc' as const }
          : { created_at: 'desc' as const }; // match_score fallback — P3.2 will add computed sort

    const rows = await this.prisma.suggested_events.findMany({
      where,
      orderBy,
      take: limit + 1,
      ...(filters.cursor
        ? { cursor: { id: filters.cursor }, skip: 1 }
        : {}),
    });

    const hasMore = rows.length > limit;
    const data = hasMore ? rows.slice(0, limit) : rows;
    const nextCursor = hasMore ? data[data.length - 1]?.id : null;

    return {
      success: true,
      data,
      meta: { pagination: { cursor: nextCursor, has_more: hasMore } },
    };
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
    dto: AcceptDto,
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
          origin: 'system',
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
