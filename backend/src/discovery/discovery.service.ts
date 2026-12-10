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
      userId,
      userDecision: 'PENDING' as const,
      ...(filters.eventType ? { eventType: filters.eventType } : {}),
      ...(filters.hasDiscount ? { discountPercent: { gt: 0 } } : {}),
      ...(filters.maxPrice ? { price: { lte: filters.maxPrice } } : {}),
      ...(filters.dateFrom || filters.dateTo
        ? {
            startAt: {
              ...(filters.dateFrom ? { gte: filters.dateFrom } : {}),
              ...(filters.dateTo ? { lte: filters.dateTo } : {}),
            },
          }
        : {}),
    };

    const orderBy =
      sort === 'start_at'
        ? { startAt: 'asc' as const }
        : sort === 'price'
          ? { price: 'asc' as const }
          : { createdAt: 'desc' as const }; // match_score fallback — P3.2 will add computed sort

    const rows = await this.prisma.suggestedEvent.findMany({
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
    return this.prisma.suggestedEvent.findFirst({
      where: { id, userId },
    });
  }

  /**
   * Accept a suggestion → create Event + Calendar Entry + optional
   * Preparation Tasks + Follow-up Note. All in one transaction.
   *
   * Integration Alignment §9.1 — the pivotal flow.
   */
  async accept(
    suggestedEventId: string,
    userId: string,
    dto: AcceptDto,
  ): Promise<AcceptResult> {
    return this.prisma.$transaction(async (tx) => {
      // 1. Find the pending suggestion
      const suggested = await tx.suggestedEvent.findFirst({
        where: {
          id: suggestedEventId,
          userId,
          userDecision: 'PENDING',
        },
      });
      if (!suggested) throw new NotFoundException();

      // 2. Find the user's default calendar
      const calendar = await tx.calendar.findFirst({
        where: { userId },
      });
      if (!calendar) throw new NotFoundException('No calendar for user');

      // 3. Create the Event (Origin=EXTERNAL, Commitment=TENTATIVE)
      const event = await tx.event.create({
        data: {
          userId,
          title: suggested.title,
          description: suggested.description,
          origin: 'EXTERNAL',
          commitmentStatus: dto.commitment_status ?? 'TENTATIVE',
          startAt: suggested.startAt,
          endAt: suggested.endAt,
          allDay: suggested.allDay,
          location: suggested.locationName,
          source: suggested.sourceId,
        },
      });

      // 4. Create the Calendar Entry (FLEXIBLE_ACTIVITY until confirmed)
      const calendarEntry = await tx.calendarEntry.create({
        data: {
          userId,
          calendarId: calendar.id,
          entryType: 'FLEXIBLE_ACTIVITY',
          title: suggested.title,
          description: suggested.description,
          startAt: suggested.startAt,
          endAt: suggested.endAt,
          allDay: suggested.allDay,
          location: suggested.locationName,
          sourceEntityType: 'EVENT',
          sourceEntityId: event.id,
          origin: 'system',
        },
      });

      // 5. Optional: Preparation Tasks
      const preparationTaskIds: string[] = [];
      if (dto.create_preparation_tasks) {
        const task = await tx.task.create({
          data: {
            userId,
            title: `آماده‌سازی برای: ${suggested.title}`,
            status: 'READY',
            context: 'home',
          },
        });
        preparationTaskIds.push(task.id);
        await tx.relation.create({
          data: {
            userId,
            relationType: 'EVENT_TO_TASK',
            sourceEntityType: 'EVENT',
            sourceEntityId: event.id,
            targetEntityType: 'TASK',
            targetEntityId: task.id,
          },
        });
      }

      // 6. Optional: Follow-up Note
      let followupNoteId: string | null = null;
      if (dto.create_followup_note) {
        const note = await tx.note.create({
          data: {
            userId,
            title: `پیگیری: ${suggested.title}`,
            content: '',
            privacyLevel: 'STANDARD',
          },
        });
        followupNoteId = note.id;
        await tx.relation.create({
          data: {
            userId,
            relationType: 'EVENT_TO_NOTE',
            sourceEntityType: 'EVENT',
            sourceEntityId: event.id,
            targetEntityType: 'NOTE',
            targetEntityId: note.id,
          },
        });
      }

      // 7. Mark suggestion as accepted
      await tx.suggestedEvent.update({
        where: { id: suggestedEventId },
        data: { userDecision: 'ACCEPTED', decidedAt: new Date() },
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

  async reject(
    suggestedEventId: string,
    userId: string,
    dto: { reason?: string; feedback?: string },
  ): Promise<void> {
    const updated = await this.prisma.suggestedEvent.updateMany({
      where: {
        id: suggestedEventId,
        userId,
        userDecision: 'PENDING',
      },
      data: {
        userDecision: 'REJECTED',
        decidedAt: new Date(),
        discoveryMetadata: {
          ...(await this.getCurrentMetadata(suggestedEventId)),
          rejection_reason: dto.reason,
          rejection_feedback: dto.feedback,
        },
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
  }

  async saveForLater(suggestedEventId: string, userId: string): Promise<void> {
    const updated = await this.prisma.suggestedEvent.updateMany({
      where: {
        id: suggestedEventId,
        userId,
        userDecision: 'PENDING',
      },
      data: {
        userDecision: 'SAVED_FOR_LATER',
        decidedAt: new Date(),
      },
    });

    if (updated.count === 0) throw new NotFoundException();
  }

  private async getCurrentMetadata(id: string): Promise<Record<string, unknown>> {
    const row = await this.prisma.suggestedEvent.findUnique({
      where: { id },
      select: { discoveryMetadata: true },
    });
    return (row?.discoveryMetadata as Record<string, unknown>) ?? {};
  }
}
