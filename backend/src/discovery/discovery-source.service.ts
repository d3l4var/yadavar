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
    const sources = await this.prisma.discoverySource.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
    });
    return {
      success: true,
      data: sources.map((s) => ({
        ...s,
        // never expose the connector_config secrets (api_key etc.)
        connector_config: this.redactConfig(s.connectorConfig),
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

    const source = await this.prisma.discoverySource.create({
      data: {
        userId,
        sourceId: dto.source_id,
        name: dto.name,
        sourceType: dto.source_type,
        connectorType: dto.connector_type,
        connectorConfig: dto.connector_config ?? {},
        isUserAuthorized: true,
        rateLimitPerHour: dto.rate_limit_per_hour ?? 100,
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
        connector_config: this.redactConfig(source.connectorConfig),
      },
    };
  }

  /**
   * Revoke a source. Deletes all PENDING and SAVED_FOR_LATER suggestions
   * from that source. Accepted suggestions survive (they became Events).
   */
  async revoke(userId: string, sourceId: string): Promise<void> {
    const source = await this.prisma.discoverySource.findFirst({
      where: { id: sourceId, userId },
    });
    if (!source) throw new NotFoundException();

    await this.prisma.$transaction([
      // Delete pending + saved-for-later suggestions from this source
      this.prisma.suggestedEvent.deleteMany({
        where: {
          userId,
          sourceId: source.sourceId,
          userDecision: { in: ['PENDING', 'SAVED_FOR_LATER'] },
        },
      }),
      // Disable + de-authorise the source
      this.prisma.discoverySource.update({
        where: { id: sourceId },
        data: { isUserAuthorized: false, isEnabled: false },
      }),
    ]);

    await this.audit.log({
      actorType: 'DISCOVERY',
      userId,
      action: 'WRITE',
      targetEntity: 'discovery_sources',
      targetId: sourceId,
      reason: `Source ${source.sourceId} revoked`,
    });

    this.events.emit({
      type: 'source.revoked',
      userId,
      payload: { sourceId: source.sourceId },
      timestamp: new Date(),
    });
  }

  /**
   * Test a source's connection without saving anything.
   */
  async testConnection(userId: string, sourceId: string) {
    const source = await this.prisma.discoverySource.findFirst({
      where: { id: sourceId, userId },
    });
    if (!source) throw new NotFoundException();

    const connector = this.registry.get(source.connectorType);
    return connector.testConnection(source.connectorConfig as any);
  }

  /**
   * Look up a source by source_id (used by IngestionService via Privacy).
   */
  async findBySourceId(
    sourceId: string,
    userId: string,
  ) {
    return this.prisma.discoverySource.findFirst({
      where: { sourceId, userId },
    });
  }

  private redactConfig(config: any): Record<string, unknown> {
    if (!config || typeof config !== 'object') return {};
    const redacted = { ...config };
    if ('api_key' in redacted) redacted.api_key = '***';
    if ('secret' in redacted) redacted.secret = '***';
    if ('token' in redacted) redacted.token = '***';
    return redacted;
  }
}
