import { Injectable, Logger } from '@nestjs/common';
import { EventEmitter } from 'events';

/**
 * An internal event emitted on the bus.
 *
 * P3.4 will migrate the bus from in-process EventEmitter to Redis Pub/Sub
 * so events flow across multiple API instances. The contract stays the same.
 */
export interface InternalEvent {
  type: string;
  userId: string;
  payload: Record<string, unknown>;
  timestamp: Date;
}

/**
 * Internal event bus for cross-module coordination.
 *
 * Cross-Module Oversight §11 — the bus lets modules react to domain events
 * without direct dependencies. Producers emit; consumers subscribe.
 *
 * Known events (P3.1):
 *   suggested_event.ingested    — IngestionService after a write
 *   suggested_event.accepted    — DiscoveryService after user accepts
 *   suggested_event.rejected    — DiscoveryService after user rejects
 *   source.revoked              — DiscoverySourceController after DELETE
 *   token.created               — ServiceTokenService after create
 *   token.revoked               — ServiceTokenService after revoke
 *   webhook.delivery_failed     — WebhookDispatcher after 5th failure
 *
 * BUG 20 FIX: setMaxListeners(100) to avoid the Node.js default limit
 * of 10, which would emit a MaxListenersExceededWarning once more than
 * 10 subscribers register on a single event type.
 */
@Injectable()
export class EventBusService {
  private readonly logger = new Logger(EventBusService.name);
  private readonly emitter = new EventEmitter();

  constructor() {
    // Node's default is 10 — too low for a growing app with many subscribers
    this.emitter.setMaxListeners(100);
  }

  emit(event: InternalEvent): void {
    this.logger.debug(
      `emit ${event.type} for user ${event.userId}`,
    );
    this.emitter.emit(event.type, event);
  }

  on(type: string, handler: (event: InternalEvent) => void): void {
    this.emitter.on(type, handler);
  }

  off(type: string, handler: (event: InternalEvent) => void): void {
    this.emitter.off(type, handler);
  }
}
