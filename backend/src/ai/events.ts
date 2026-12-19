import { Injectable, Logger } from '@nestjs/common';
import { EventEmitter } from 'node:events';

/**
 * P3.1 — the internal event bus (Cross-Module Oversight §۱۱).
 *
 * Deliberately tiny: an in-process emitter, not a queue. Its job is to keep the
 * audit trail and any future consumer (anomaly detection, dashboards) from
 * depending on each other. A distributed bus (Redis Pub/Sub) is P3.4, and the
 * interface here is what would change, not the callers.
 *
 * A listener that throws must never break the request that published the event,
 * so publishing is fire-and-forget and every handler is guarded.
 */

export type AiEventType = 'ai.access' | 'ai.decision';

export interface AiEvent {
  type: AiEventType;
  user_id: string;
  actor_type: 'DISCOVERY' | 'PLANNING' | 'AI_ENHANCEMENT' | 'EXTERNAL';
  action: 'READ' | 'WRITE' | 'DENIED' | 'SUGGEST';
  target_entity: string;
  target_id?: string | null;
  reason?: string | null;
  metadata?: Record<string, unknown> | null;
}

@Injectable()
export class AiEventBus {
  private readonly logger = new Logger(AiEventBus.name);
  private readonly emitter = new EventEmitter();

  publish(event: AiEvent): void {
    try {
      this.emitter.emit(event.type, event);
      this.emitter.emit('*', event);
    } catch (error) {
      this.logger.warn(`event listener failed for ${event.type}: ${(error as Error).message}`);
    }
  }

  subscribe(type: AiEventType | '*', handler: (event: AiEvent) => void | Promise<void>): void {
    this.emitter.on(type, (event: AiEvent) => {
      try {
        const result = handler(event);
        if (result && typeof (result as Promise<void>).catch === 'function') {
          (result as Promise<void>).catch((error: Error) => this.logger.warn(`async listener failed: ${error.message}`));
        }
      } catch (error) {
        this.logger.warn(`listener failed: ${(error as Error).message}`);
      }
    });
  }
}
