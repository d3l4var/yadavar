import { Injectable, Logger } from '@nestjs/common';
import type { ThrottlerStorage } from '@nestjs/throttler';
import { RedisService } from '../redis/redis.service';

/**
 * P2.7 — one counter for every API instance.
 *
 * The default storage keeps hits in process memory, so two instances mean twice
 * the documented ceiling. The counters live in Redis now, keyed by throttler
 * name so the minute and hour windows cannot overwrite each other.
 *
 * Fail-open on purpose: if Redis is unreachable the request is allowed and a
 * warning is logged once. A cache outage must not take the API down — the
 * ceiling simply stops being enforced, which is exactly the old behaviour.
 */

export interface ThrottlerStorageRecord {
  totalHits: number;
  timeToExpire: number;
  isBlocked: boolean;
  timeToBlockExpire: number;
}

@Injectable()
export class RedisThrottlerStorage implements ThrottlerStorage {
  private readonly logger = new Logger(RedisThrottlerStorage.name);
  private warned = false;

  constructor(private readonly redis: RedisService) {}

  async increment(key: string, ttl: number, limit: number, blockDuration: number, throttlerName: string): Promise<ThrottlerStorageRecord> {
    const hitsKey = `throttle:${throttlerName}:${key}`;
    const blockKey = `${hitsKey}:block`;

    try {
      const client = this.redis.client;
      const totalHits = await client.incr(hitsKey);
      if (totalHits === 1) await client.pexpire(hitsKey, ttl);

      let isBlocked = false;
      let timeToBlockExpire = 0;

      const blockedFor = await client.pttl(blockKey);
      if (blockedFor > 0) {
        isBlocked = true;
        timeToBlockExpire = blockedFor;
      } else if (totalHits > limit && blockDuration > 0) {
        await client.set(blockKey, '1', 'PX', blockDuration);
        isBlocked = true;
        timeToBlockExpire = blockDuration;
      }

      const timeToExpire = await client.pttl(hitsKey);
      return {
        totalHits,
        timeToExpire: timeToExpire > 0 ? timeToExpire : ttl,
        isBlocked,
        timeToBlockExpire,
      };
    } catch (error) {
      if (!this.warned) {
        this.warned = true;
        this.logger.warn(`throttler storage unavailable — allowing requests: ${(error as Error).message}`);
      }
      return { totalHits: 1, timeToExpire: ttl, isBlocked: false, timeToBlockExpire: 0 };
    }
  }
}
