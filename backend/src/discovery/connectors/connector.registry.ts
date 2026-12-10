import { Injectable } from '@nestjs/common';
import { DiscoveryConnector } from './connector.interface';

/**
 * Connector Registry — Discovery Service §8.
 *
 * Maps connector_type strings to connector instances. The scheduler
 * (P3.2) will look up the connector for each source by type.
 *
 * P3.1 ships with custom_http + eventbrite. P3.2 adds evand,
 * cinema_isman, telegram_channel.
 */
@Injectable()
export class ConnectorRegistry {
  private connectors = new Map<string, DiscoveryConnector>();

  register(connector: DiscoveryConnector): void {
    this.connectors.set(connector.connectorType, connector);
  }

  get(connectorType: string): DiscoveryConnector {
    const connector = this.connectors.get(connectorType);
    if (!connector) {
      throw new Error(`Unknown connector type: ${connectorType}`);
    }
    return connector;
  }

  has(connectorType: string): boolean {
    return this.connectors.has(connectorType);
  }

  list(): string[] {
    return Array.from(this.connectors.keys());
  }
}
