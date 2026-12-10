import {
  BadRequestException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { PrismaService } from '../common/prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { EventBusService } from '../common/event-bus/event-bus.service';
import { PrivacyService } from '../privacy/privacy.service';
import { DiscoverySchemas, SuggestedEventIngest } from './discovery.schemas';

export interface IngestResult {
  status: 'stored' | 'already_exists' | 'rejected';
  suggested_event_id?: string;
  reason?: string;
}

export interface BatchIngestResult {
  total: number;
  stored: number;
  deduplicated: number;
  rejected: number;
  errors: Array<{ index: number; error_code: string; message: string }>;
}

/**
 * Ingestion pipeline — Discovery Service §6, §9.
 *
 * The pipeline is: privacy gate → schema validation → time filter →
 * upsert with dedup → audit → event bus. External sources only write
 * to suggested_events; they never touch calendar_entries, tasks, or notes.
 *
 * BUG 6,8 FIX: all Prisma model/field names corrected to snake_case,
 * and the Privacy Service gate (canIngestSuggestedEvent) is now called
 * before any write — Cross-Module Oversight §4.
 */
@Injectable()
export class IngestionService {
  constructor(
    private prisma: PrismaService,
    private audit: AuditService,
    private events: EventBusService,
    private privacy: PrivacyService,
    private schemas: DiscoverySchemas,
  ) {}

  async ingest(
    sourceId: string,
    raw: unknown,
    userId: string,
  ): Promise<IngestResult> {
    // 0. Privacy gate — Cross-Module Oversight §4.
    //    The source must exist, be enabled, and be authorised by the user.
    const source = await this.prisma.discovery_sources.findFirst({
      where: { source_id: sourceId, user_id: userId },
    });

    const decision = this.privacy.canIngestSuggestedEvent({
      is_enabled: source?.is_enabled ?? false,
      is_user_authorized: source?.is_user_authorized ?? false,
    });

    if (!decision.allowed) {
      throw new ForbiddenException({
        code: 'PRIVACY_VIOLATION',
        reason: decision.reason,
      });
    }

    // 1. Schema validation
    let event: SuggestedEventIngest;
    try {
      event = this.schemas.suggestedEventIngest.parse(raw);
    } catch (err: any) {
      throw new BadRequestException({
        code: 'VALIDATION_ERROR',
        details: err.errors,
      });
    }

    // 2. Time filter — reject past events (Discovery §9.1)
    const startAt = new Date(event.start_at);
    if (startAt < new Date()) {
      return { status: 'rejected', reason: 'PAST_EVENT' };
    }

    // 3. Upsert with dedup — ON CONFLICT (source_id, source_event_id)
    //    Only update if user_decision is still PENDING.
    const existing = await this.prisma.suggested_events.findUnique({
      where: {
        source_id_source_event_id: {
          source_id: sourceId,
          source_event_id: event.source_event_id,
        },
      },
    });

    if (existing && existing.user_decision !== 'PENDING') {
      // User already decided — do not overwrite their choice
      return {
        status: 'already_exists',
        suggested_event_id: existing.id,
      };
    }

    const record = await this.prisma.suggested_events.upsert({
      where: {
        source_id_source_event_id: {
          source_id: sourceId,
          source_event_id: event.source_event_id,
        },
      },
      create: {
        user_id: userId,
        source_id: sourceId,
        source_event_id: event.source_event_id,
        title: event.title,
        description: event.description ?? null,
        event_type: event.event_type,
        start_at: startAt,
        end_at: event.end_at ? new Date(event.end_at) : null,
        all_day: event.all_day,
        location_lat: event.location?.lat ?? null,
        location_lon: event.location?.lon ?? null,
        location_name: event.location?.name ?? null,
        location_address: event.location?.address ?? null,
        url: event.url ?? null,
        price: event.price ?? null,
        discount_percent: event.discount_percent ?? null,
        metadata: (event.metadata ?? {}) as never,
        discovery_metadata: {
          fetchedAt: new Date().toISOString(),
          matchScore: 0, // computed async by Ranker
        },
      },
      update: existing
        ? {
            title: event.title,
            description: event.description ?? null,
            start_at: startAt,
            end_at: event.end_at ? new Date(event.end_at) : null,
            location_name: event.location?.name ?? null,
            price: event.price ?? null,
            discount_percent: event.discount_percent ?? null,
            metadata: (event.metadata ?? {}) as never,
          }
        : {},
    });

    const wasNew = !existing;

    // 4. Audit
    await this.audit.log({
      actorType: 'EXTERNAL',
      actorId: sourceId,
      userId,
      action: 'WRITE',
      targetEntity: 'suggested_events',
      targetId: record.id,
      reason: wasNew
        ? 'Ingested via POST /events/suggested/ingest'
        : 'Updated via dedup upsert',
    });

    // 5. Event Bus
    this.events.emit({
      type: 'suggested_event.ingested',
      userId,
      payload: { suggestedEventId: record.id, wasNew },
      timestamp: new Date(),
    });

    return {
      status: wasNew ? 'stored' : 'already_exists',
      suggested_event_id: record.id,
    };
  }

  async ingestBatch(
    sourceId: string,
    raw: unknown,
    userId: string,
  ): Promise<BatchIngestResult> {
    let parsed: { events: unknown[] };
    try {
      parsed = this.schemas.batchIngest.parse(raw);
    } catch (err: any) {
      throw new BadRequestException({
        code: 'VALIDATION_ERROR',
        details: err.errors,
      });
    }

    const results = await Promise.allSettled(
      parsed.events.map((e) => this.ingest(sourceId, e, userId)),
    );

    let stored = 0;
    let deduplicated = 0;
    let rejected = 0;
    const errors: BatchIngestResult['errors'] = [];

    results.forEach((r, index) => {
      if (r.status === 'fulfilled') {
        if (r.value.status === 'stored') stored++;
        else if (r.value.status === 'already_exists') deduplicated++;
        else {
          rejected++;
          errors.push({
            index,
            error_code: 'REJECTED',
            message: r.value.reason ?? 'rejected',
          });
        }
      } else {
        rejected++;
        errors.push({
          index,
          error_code: 'ERROR',
          message: r.reason?.message ?? 'unknown error',
        });
      }
    });

    return {
      total: parsed.events.length,
      stored,
      deduplicated,
      rejected,
      errors,
    };
  }
}
