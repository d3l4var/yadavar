import type { ConnectorConfig } from './connectors/connector.interface';
import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../common/prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { EventBusService } from '../common/event-bus/event-bus.service';
import { ConnectorRegistry } from './connectors/connector.registry';

export interface CreateSourceDto {
  source_id: string;
  name: string;
  source_type: 'ACTIVE_CONNECTOR' | 'PASSIVE_INGESTION';
  connector_type: string;
  connector_config?: Record<string, unknown>;
  rate_limit_per_hour?: number;
}

/**
 * Discovery Source management — Discovery Service §6.3.
 *
 * BUG 6 FIX: all Prisma model/field names corrected to snake_case
 * (discoverySource → discovery_sources, suggestedEvent → suggested_events,
 * userId → user_id, sourceId → source_id, connectorConfig → connector_config,
 * isUserAuthorized → is_user_authorized, etc.).
 */
@Injectable()
export class DiscoverySourceService {
  constructor(
    private prisma: PrismaService,
    private audit: AuditService,
    private events: EventBusService,
    private registry: ConnectorRegistry,
  ) {}

  async list(userId: string) {
    const sources = await this.prisma.discovery_sources.findMany({
      where: { user_id: userId },
      orderBy: { created_at: 'desc' },
    });
    return {
      success: true,
      data: sources.map((s) => ({
        ...s,
        // never expose the connector_config secrets (api_key etc.)
        connector_config: this.redactConfig((s.connector_config ?? {}) as Record<string, unknown>),
      })),
    };
  }

  async create(userId: string, dto: CreateSourceDto) {
    // Validate connector type exists
    if (!this.registry.has(dto.connector_type)) {
      throw new NotFoundException(
        `Unknown connector type: ${dto.connector_type}`,
      );
    }

    const source = await this.prisma.discovery_sources.create({
      data: {
        user_id: userId,
        source_id: dto.source_id,
        name: dto.name,
        source_type: dto.source_type,
        connector_type: dto.connector_type,
        connector_config: (dto.connector_config ?? {}) as never,
        is_user_authorized: true,
        rate_limit_per_hour: dto.rate_limit_per_hour ?? 100,
      },
    });

    await this.audit.log({
      actorType: 'DISCOVERY',
      userId,
      action: 'WRITE',
      targetEntity: 'discovery_sources',
      targetId: source.id,
      reason: `Source ${dto.source_id} authorised by user`,
    });

    return {
      success: true,
      data: {
        ...source,
        connector_config: this.redactConfig((source.connector_config ?? {}) as Record<string, unknown>),
      },
    };
  }

  /**
   * Revoke a source. Deletes all PENDING and SAVED_FOR_LATER suggestions
   * from that source. Accepted suggestions survive (they became Events).
   */
  async revoke(userId: string, sourceId: string): Promise<void> {
    const source = await this.prisma.discovery_sources.findFirst({
      where: { id: sourceId, user_id: userId },
    });
    if (!source) throw new NotFoundException();

    await this.prisma.$transaction([
      // Delete pending + saved-for-later suggestions from this source
      this.prisma.suggested_events.deleteMany({
        where: {
          user_id: userId,
          source_id: source.source_id,
          user_decision: { in: ['PENDING', 'SAVED_FOR_LATER'] },
        },
      }),
      // Disable + de-authorise the source
      this.prisma.discovery_sources.update({
        where: { id: sourceId },
        data: { is_user_authorized: false, is_enabled: false },
      }),
    ]);

    await this.audit.log({
      actorType: 'DISCOVERY',
      userId,
      action: 'WRITE',
      targetEntity: 'discovery_sources',
      targetId: sourceId,
      reason: `Source ${source.source_id} revoked`,
    });

    this.events.emit({
      type: 'source.revoked',
      userId,
      payload: { sourceId: source.source_id },
      timestamp: new Date(),
    });
  }

  /**
   * Test a source's connection without saving anything.
   */
  async testConnection(userId: string, sourceId: string) {
    const source = await this.prisma.discovery_sources.findFirst({
      where: { id: sourceId, user_id: userId },
    });
    if (!source) throw new NotFoundException();

    const connector = this.registry.get(source.connector_type);
    return connector.testConnection(source.connector_config as ConnectorConfig);
  }

  /**
   * Look up a source by source_id (used by IngestionService via Privacy).
   */
  async findBySourceId(
    sourceId: string,
    userId: string,
  ) {
    return this.prisma.discovery_sources.findFirst({
      where: { source_id: sourceId, user_id: userId },
    });
  }

  private redactConfig(config: Record<string, unknown>): Record<string, unknown> {
    if (!config || typeof config !== 'object') return {};
    const redacted = { ...config };
    if ('api_key' in redacted) redacted.api_key = '***';
    if ('secret' in redacted) redacted.secret = '***';
    if ('token' in redacted) redacted.token = '***';
    return redacted;
  }
}
