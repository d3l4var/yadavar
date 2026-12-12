import { createHash, createHmac, randomUUID } from 'node:crypto';
import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { PrismaService } from '../common/prisma/prisma.service';
import { CryptoService } from '../common/crypto/crypto.service';
import { EventBusService } from '../common/event-bus/event-bus.service';
import { AppError } from '../common/http/app-error';
import { safeFetchText } from '../discovery/connectors/safe-fetch';
import { SsrfError } from '../discovery/connectors/ssrf-guard';

/**
 * Webhooks — P3.2, External Integration Architecture §5.
 *
 * A user registers a URL and the events it cares about. When a domain event
 * happens, a delivery row is written and a background dispatcher POSTs a signed
 * payload. Three properties matter and each is a decision:
 *
 *  * **The signature needs the secret, so the secret is encrypted, not hashed.**
 *    The spec's `secret_hash` column cannot produce an HMAC. The key is stored in
 *    the same AES-GCM envelope as private notes and never returned; `secret_hash`
 *    stays as a fingerprint.
 *  * **Delivery goes through the SSRF guard.** A webhook URL is user input, and
 *    the guard is the only place that resolves-once-then-pins the address.
 *  * **A failed delivery is not lost.** It stays PENDING with the next attempt
 *    time from the documented backoff (30s, 2m, 10m, 1h), and after the fifth
 *    failure the subscription is disabled and `webhook.delivery_failed` is
 *    emitted — the user is told, rather than silently receiving nothing.
 */

export const WEBHOOK_EVENTS = [
  'task.created',
  'task.completed',
  'task.started',
  'note.created',
  'note.converted_to_task',
  'event.confirmed',
  'event.suggested',
  'change_set.proposed',
  'change_set.applied',
  'disruption.detected',
  'daily_review.ready',
] as const;

export type WebhookEvent = (typeof WEBHOOK_EVENTS)[number];

/** The documented backoff, in seconds, indexed by the attempt that just failed. */
export const RETRY_DELAYS_SECONDS = [30, 120, 600, 3600];
export const MAX_ATTEMPTS = 5;

export const WebhookCreateSchema = z.object({
  url: z.string().url().max(2000),
  events: z.array(z.enum(WEBHOOK_EVENTS)).min(1).max(20),
  // A signing key the receiver also knows; short keys make the HMAC guessable.
  secret: z.string().min(16).max(200),
});

export interface WebhookPayload {
  event: string;
  delivery_id: string;
  timestamp: string;
  data: Record<string, unknown>;
}

@Injectable()
export class WebhooksService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(WebhooksService.name);
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: CryptoService,
    private readonly config: ConfigService,
    private readonly events: EventBusService,
  ) {}

  onModuleInit(): void {
    // Producers emit on the bus, not on this service: `tasks/` and `notes/` must
    // not import `integrations/`, and a slow receiver must never slow a request.
    for (const type of WEBHOOK_EVENTS) {
      this.events.on(type, (event) => {
        void this.dispatch(event.userId, event.type, event.payload);
      });
    }

    const interval = Number(this.config.get<string | number>('WEBHOOK_INTERVAL_MS') ?? 15_000);
    if (!Number.isFinite(interval) || interval <= 0) return;
    this.timer = setInterval(() => {
      void this.drain().catch((error: Error) => this.logger.warn(`webhook drain failed: ${error.message}`));
    }, interval);
    this.timer.unref?.();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  // ---------- CRUD ----------

  async create(userId: string, dto: z.infer<typeof WebhookCreateSchema>) {
    const secretHash = createHash('sha256').update(dto.secret).digest('hex');
    const row = await this.prisma.webhook_subscriptions.create({
      data: {
        user_id: userId,
        url: dto.url,
        events: [...new Set(dto.events)],
        secret_encrypted: this.crypto.encrypt(dto.secret),
        secret_hash: secretHash,
      },
    });
    return this.present(row);
  }

  async list(userId: string) {
    const rows = await this.prisma.webhook_subscriptions.findMany({
      where: { user_id: userId },
      orderBy: { created_at: 'desc' },
    });
    return rows.map((row) => this.present(row));
  }

  async remove(userId: string, id: string) {
    const row = await this.prisma.webhook_subscriptions.findFirst({ where: { id, user_id: userId } });
    if (!row) throw AppError.notFound('Webhook', id);
    await this.prisma.webhook_subscriptions.delete({ where: { id } });
    return { deleted: true };
  }

  /** Send a synthetic event so the user can see the payload and the signature. */
  async test(userId: string, id: string) {
    const row = await this.prisma.webhook_subscriptions.findFirst({ where: { id, user_id: userId } });
    if (!row) throw AppError.notFound('Webhook', id);

    const delivery = await this.queue(row.id, 'webhook.test', { message: 'This is a test delivery from Yadavar.' });
    const result = await this.attempt(delivery.id);
    return { delivery_id: delivery.id, ...result };
  }

  // ---------- Dispatch ----------

  /**
   * Queue one event for every active subscription of this user that asked for it.
   * Never throws: a webhook must not fail the request that triggered it.
   */
  async dispatch(userId: string, event: WebhookEvent | string, data: Record<string, unknown>): Promise<number> {
    try {
      const subs = await this.prisma.webhook_subscriptions.findMany({
        where: { user_id: userId, is_active: true, events: { has: event } },
        select: { id: true },
      });
      for (const sub of subs) await this.queue(sub.id, event, data);
      return subs.length;
    } catch (error) {
      this.logger.warn(`webhook dispatch failed for ${event}: ${(error as Error).message}`);
      return 0;
    }
  }

  private async queue(subscriptionId: string, event: string, data: Record<string, unknown>) {
    const deliveryId = randomUUID();
    const payload: WebhookPayload = {
      event,
      delivery_id: deliveryId,
      timestamp: new Date().toISOString(),
      data,
    };
    return this.prisma.webhook_deliveries.create({
      data: {
        id: deliveryId,
        subscription_id: subscriptionId,
        event_type: event.slice(0, 50),
        payload: payload as unknown as Prisma.InputJsonValue,
        attempt: 1,
        status: 'PENDING',
      },
    });
  }

  /** Deliver every pending row that is due. Returns what happened. */
  async drain(limit = 25): Promise<{ attempted: number; delivered: number; failed: number }> {
    const due = await this.prisma.webhook_deliveries.findMany({
      where: { status: 'PENDING', next_retry_at: { lte: new Date() } },
      orderBy: { next_retry_at: 'asc' },
      take: limit,
      select: { id: true },
    });
    let delivered = 0;
    let failed = 0;
    for (const row of due) {
      const result = await this.attempt(row.id);
      if (result.status === 'DELIVERED') delivered += 1;
      else failed += 1;
    }
    return { attempted: due.length, delivered, failed };
  }

  /**
   * One attempt. Marks the row DELIVERED, or schedules the next retry with the
   * documented backoff — and disables the subscription after the last one.
   */
  async attempt(deliveryId: string): Promise<{ status: 'DELIVERED' | 'FAILED' | 'PENDING'; response_status: number | null; error: string | null }> {
    const delivery = await this.prisma.webhook_deliveries.findUnique({
      where: { id: deliveryId },
      include: { webhook_subscriptions: true },
    });
    if (!delivery) throw AppError.notFound('WebhookDelivery', deliveryId);

    const sub = delivery.webhook_subscriptions;
    const payload = delivery.payload as unknown as WebhookPayload;
    const body = JSON.stringify(payload);

    let responseStatus: number | null = null;
    let error: string | null = null;
    let ok = false;

    if (!sub.is_active) {
      // The subscription was disabled after earlier failures; stop trying.
      await this.prisma.webhook_deliveries.update({
        where: { id: deliveryId },
        data: { status: 'FAILED', last_error: 'subscription is inactive' },
      });
      return { status: 'FAILED', response_status: null, error: 'subscription is inactive' };
    }

    if (!sub.secret_encrypted) {
      // A subscription from before 0010 has no key, so nothing can be signed.
      await this.prisma.webhook_deliveries.update({
        where: { id: deliveryId },
        data: { status: 'FAILED', last_error: 'subscription has no signing key' },
      });
      return { status: 'FAILED', response_status: null, error: 'subscription has no signing key' };
    }

    try {
      const secret = this.crypto.decrypt(sub.secret_encrypted);
      const signature = createHmac('sha256', secret).update(body).digest('hex');
      const result = await safeFetchText(sub.url, {
        method: 'POST',
        body,
        headers: {
          'Content-Type': 'application/json',
          'X-Yadavar-Event': payload.event,
          'X-Yadavar-Delivery': payload.delivery_id,
          'X-Yadavar-Signature': `sha256=${signature}`,
          'User-Agent': 'Yadavar-Webhook/1.0',
        },
        timeoutMs: 10_000,
        maxBytes: 64 * 1024,
      });
      responseStatus = result.status;
      ok = result.status >= 200 && result.status < 300;
      if (!ok) error = `receiver answered ${result.status}`;
    } catch (err) {
      // An SSRF refusal is a permanent failure of this URL, not a transient one —
      // but it still counts as a failed attempt so the user learns about it.
      error = err instanceof SsrfError ? `destination refused: ${err.message}` : (err as Error).message;
    }

    const now = new Date();
    if (ok) {
      await this.prisma.$transaction([
        this.prisma.webhook_deliveries.update({
          where: { id: deliveryId },
          data: { status: 'DELIVERED', response_status: responseStatus, delivered_at: now, last_error: null },
        }),
        this.prisma.webhook_subscriptions.update({
          where: { id: sub.id },
          data: { failure_count: 0, last_delivery_at: now, last_status: responseStatus },
        }),
      ]);
      return { status: 'DELIVERED', response_status: responseStatus, error: null };
    }

    const attempt = delivery.attempt ?? 1;
    const exhausted = attempt >= MAX_ATTEMPTS;
    const delay = RETRY_DELAYS_SECONDS[Math.min(attempt - 1, RETRY_DELAYS_SECONDS.length - 1)];
    const nextRetry = new Date(now.getTime() + delay * 1000);

    await this.prisma.$transaction([
      this.prisma.webhook_deliveries.update({
        where: { id: deliveryId },
        data: exhausted
          ? { status: 'FAILED', response_status: responseStatus, last_error: error?.slice(0, 500) ?? null }
          : {
              attempt: attempt + 1,
              response_status: responseStatus,
              last_error: error?.slice(0, 500) ?? null,
              next_retry_at: nextRetry,
            },
      }),
      this.prisma.webhook_subscriptions.update({
        where: { id: sub.id },
        data: {
          failure_count: { increment: 1 },
          last_delivery_at: now,
          last_status: responseStatus,
          ...(exhausted ? { is_active: false } : {}),
        },
      }),
    ]);

    if (exhausted) {
      this.events.emit({
        type: 'webhook.delivery_failed',
        userId: sub.user_id,
        payload: { webhook_id: sub.id, url: sub.url, event: payload.event, attempts: attempt, error },
        timestamp: now,
      });
    }

    return { status: exhausted ? 'FAILED' : 'PENDING', response_status: responseStatus, error };
  }

  /** The API shape: never the secret, never the ciphertext. */
  private present(row: {
    id: string;
    url: string;
    events: string[];
    // The P3.1 table predates this feature, so these columns are nullable in the
    // database (0010 backfills nothing but `next_retry_at`). Defaults live here.
    is_active: boolean | null;
    failure_count: number | null;
    last_delivery_at: Date | null;
    last_status: number | null;
    secret_hash: string;
    created_at: Date | null;
  }) {
    return {
      webhook_id: row.id,
      id: row.id,
      url: row.url,
      events: row.events,
      is_active: row.is_active ?? false,
      failure_count: row.failure_count ?? 0,
      last_delivery_at: row.last_delivery_at,
      last_status: row.last_status,
      secret_fingerprint: row.secret_hash.slice(0, 12),
      created_at: row.created_at ?? new Date(0),
    };
  }
}