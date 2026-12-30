import { Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { PrismaService } from '../common/prisma/prisma.service';
import { RedisService } from '../common/redis/redis.service';
import { AppError } from '../common/http/app-error';

/**
 * v0.40 (A) — body-doubling presence, per ADR-BD-001.
 *
 * Only presence is shared: an opaque participant id, a display name (or null),
 * the state, the chosen length and the timestamps. Nothing from the user's
 * tasks, notes or calendar ever leaves the server, and nothing is persisted:
 * presence lives in Redis with a 120s TTL refreshed by the client's heartbeat,
 * so closing the tab removes the person within two minutes.
 */

export const FOCUS_ROOM_CODE = /^[a-z0-9-]{3,32}$/;
export const FOCUS_TTL_SECONDS = 120;
export const FOCUS_MAX_PARTICIPANTS = 12;
export const FOCUS_MINUTES = [25, 50] as const;
export type FocusState = 'focusing' | 'break';
export type FocusMinutes = (typeof FOCUS_MINUTES)[number];

export interface FocusParticipant {
  participant_id: string;
  name: string | null;
  state: FocusState;
  minutes: FocusMinutes;
  joined_at: string;
  ends_at: string;
}

export interface FocusRoomView {
  room: string;
  participant_id: string;
  participants: FocusParticipant[];
}

@Injectable()
export class FocusService {
  constructor(
    private readonly redis: RedisService,
    private readonly prisma: PrismaService,
  ) {}

  private key(code: string, participantId: string): string {
    return `yadavar:focus:${code}:${participantId}`;
  }

  private pattern(code: string): string {
    return `yadavar:focus:${code}:*`;
  }

  /** Opaque and stable per user+room: the room never learns a user id. */
  participantId(userId: string, code: string): string {
    return createHash('sha256').update(`${userId}:${code}`).digest('hex').slice(0, 12);
  }

  private assertCode(code: string): void {
    if (!FOCUS_ROOM_CODE.test(code)) {
      throw AppError.validation('room code must match [a-z0-9-]{3,32}', { code });
    }
  }

  private async scanKeys(pattern: string): Promise<string[]> {
    const client = this.redis.client;
    const keys: string[] = [];
    let cursor = '0';
    do {
      const [next, batch] = await client.scan(cursor, 'MATCH', pattern, 'COUNT', 200);
      cursor = next;
      keys.push(...batch);
    } while (cursor !== '0');
    return keys;
  }

  private async readRoom(code: string): Promise<FocusParticipant[]> {
    const keys = await this.scanKeys(this.pattern(code));
    if (keys.length === 0) return [];
    const values = await Promise.all(keys.map((key) => this.redis.get(key)));
    const participants: FocusParticipant[] = [];
    for (const raw of values) {
      if (!raw) continue;
      try {
        const parsed = JSON.parse(raw) as FocusParticipant;
        if (parsed && typeof parsed.participant_id === 'string') participants.push(parsed);
      } catch {
        // A malformed value is ignored rather than failing the room.
      }
    }
    return participants.sort((a, b) => a.joined_at.localeCompare(b.joined_at));
  }

  async join(userId: string, code: string, input: { state?: FocusState; minutes?: FocusMinutes } = {}): Promise<FocusRoomView> {
    this.assertCode(code);
    const state: FocusState = input.state === 'break' ? 'break' : 'focusing';
    const minutes: FocusMinutes = input.minutes === 50 ? 50 : 25;
    const participantId = this.participantId(userId, code);
    const key = this.key(code, participantId);
    const existingRaw = await this.redis.get(key);

    let joinedAt = new Date().toISOString();
    let endsAt = new Date(Date.now() + minutes * 60_000).toISOString();
    if (existingRaw) {
      try {
        const existing = JSON.parse(existingRaw) as FocusParticipant;
        if (typeof existing.joined_at === 'string') joinedAt = existing.joined_at;
        if (typeof existing.ends_at === 'string') endsAt = existing.ends_at;
      } catch {
        // fall through with fresh timestamps
      }
    } else {
      const current = await this.readRoom(code);
      if (current.length >= FOCUS_MAX_PARTICIPANTS) {
        throw AppError.conflictTime('focus room is full', { room: code, max: FOCUS_MAX_PARTICIPANTS });
      }
    }

    const user = await this.prisma.users.findUnique({ where: { id: userId }, select: { display_name: true } });
    const name = (user?.display_name ?? '').trim().slice(0, 40) || null;

    const record: FocusParticipant = { participant_id: participantId, name, state, minutes, joined_at: joinedAt, ends_at: endsAt };
    await this.redis.setEx(key, JSON.stringify(record), FOCUS_TTL_SECONDS);

    return { room: code, participant_id: participantId, participants: await this.readRoom(code) };
  }

  /** A heartbeat refreshes the TTL; it is the same write as join (idempotent). */
  async heartbeat(userId: string, code: string, input: { state?: FocusState; minutes?: FocusMinutes } = {}): Promise<FocusRoomView> {
    return this.join(userId, code, input);
  }

  async leave(userId: string, code: string): Promise<{ left: true }> {
    this.assertCode(code);
    await this.redis.del(this.key(code, this.participantId(userId, code)));
    return { left: true };
  }

  /** Only a present member may read the room; others get 404 (no existence leak). */
  async room(userId: string, code: string): Promise<FocusRoomView> {
    this.assertCode(code);
    const participantId = this.participantId(userId, code);
    const present = await this.redis.get(this.key(code, participantId));
    if (!present) throw AppError.notFound('FocusRoom', code);
    return { room: code, participant_id: participantId, participants: await this.readRoom(code) };
  }
}
