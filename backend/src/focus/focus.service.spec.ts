import { FocusService, FOCUS_MAX_PARTICIPANTS, FOCUS_TTL_SECONDS, type FocusParticipant } from './focus.service';

class FakeRedis {
  store = new Map<string, { value: string; ttl: number }>();

  client = {
    scan: async (_cursor: string, _match: string, pattern: string): Promise<[string, string[]]> => {
      const regex = new RegExp('^' + pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*') + '$');
      const keys = [...this.store.keys()].filter((key) => regex.test(key));
      return ['0', keys];
    },
  };

  async setEx(key: string, value: string, ttl: number) {
    this.store.set(key, { value, ttl });
  }

  async get(key: string) {
    return this.store.get(key)?.value ?? null;
  }

  async del(key: string) {
    this.store.delete(key);
  }
}

const prismaWith = (displayName: string | null) =>
  ({ users: { findUnique: async () => ({ display_name: displayName }) } }) as never;

describe('FocusService (v0.40, ADR-BD-001)', () => {
  it('stores presence with a 120s TTL and defaults to a 25-minute focusing session', async () => {
    const redis = new FakeRedis();
    const service = new FocusService(redis as never, prismaWith('سارا'));
    const view = await service.join('user-a', 'study-room');

    expect(view.room).toBe('study-room');
    expect(view.participants).toHaveLength(1);
    expect(view.participants[0]).toMatchObject({ name: 'سارا', state: 'focusing', minutes: 25 });
    const stored = redis.store.get(`yadavar:focus:study-room:${view.participant_id}`);
    expect(stored?.ttl).toBe(FOCUS_TTL_SECONDS);
  });

  it('gives each user an opaque, stable participant id that never contains the user id', async () => {
    const redis = new FakeRedis();
    const service = new FocusService(redis as never, prismaWith(null));
    const a = await service.join('user-a', 'study-room');
    const b = await service.join('user-b', 'study-room');

    expect(a.participant_id).not.toBe(b.participant_id);
    expect(a.participant_id).not.toContain('user-a');
    expect(service.participantId('user-a', 'study-room')).toBe(a.participant_id);
    const view = await service.room('user-a', 'study-room');
    expect(view.participants.map((p) => p.participant_id).sort()).toEqual([a.participant_id, b.participant_id].sort());
    expect(view.participants.find((p) => p.participant_id === a.participant_id)?.name).toBeNull();
  });

  it('keeps joined_at/ends_at on heartbeat and refreshes the TTL', async () => {
    const redis = new FakeRedis();
    const service = new FocusService(redis as never, prismaWith('علی'));
    const first = await service.join('user-a', 'room-1', { minutes: 50, state: 'focusing' });
    const key = `yadavar:focus:room-1:${first.participant_id}`;
    // Simulate a nearly-expired key.
    redis.store.set(key, { value: redis.store.get(key)!.value, ttl: 5 });

    const second = await service.heartbeat('user-a', 'room-1', { minutes: 50, state: 'break' });
    const before = JSON.parse(redis.store.get(key)!.value) as FocusParticipant;
    expect(redis.store.get(key)!.ttl).toBe(FOCUS_TTL_SECONDS);
    expect(second.participants[0].joined_at).toBe(first.participants[0].joined_at);
    expect(second.participants[0].ends_at).toBe(first.participants[0].ends_at);
    expect(before.state).toBe('break');
    expect(before.minutes).toBe(50);
  });

  it('removes the participant on leave and hides the room from non-members', async () => {
    const redis = new FakeRedis();
    const service = new FocusService(redis as never, prismaWith('سارا'));
    await service.join('user-a', 'room-2');
    await service.join('user-b', 'room-2');

    await expect(service.room('user-c', 'room-2')).rejects.toMatchObject({ code: 'NOT_FOUND', status: 404 });
    await expect(service.room('user-a', 'room-2')).resolves.toMatchObject({ room: 'room-2' });

    await service.leave('user-b', 'room-2');
    const view = await service.room('user-a', 'room-2');
    expect(view.participants).toHaveLength(1);
  });

  it('rejects an invalid room code', async () => {
    const service = new FocusService(new FakeRedis() as never, prismaWith('سارا'));
    await expect(service.join('user-a', 'AB')).rejects.toMatchObject({ code: 'VALIDATION_ERROR', status: 400 });
    await expect(service.join('user-a', 'has space')).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
  });

  it('refuses a thirteenth participant', async () => {
    const redis = new FakeRedis();
    const service = new FocusService(redis as never, prismaWith('سارا'));
    for (let i = 0; i < FOCUS_MAX_PARTICIPANTS; i++) await service.join(`user-${i}`, 'full-room');
    await expect(service.join('user-13', 'full-room')).rejects.toMatchObject({ code: 'CONFLICT_TIME', status: 409 });
    // A member already inside can still refresh.
    await expect(service.heartbeat('user-0', 'full-room')).resolves.toMatchObject({ room: 'full-room' });
  });

  it('truncates the display name to 40 characters', async () => {
    const redis = new FakeRedis();
    const service = new FocusService(redis as never, prismaWith('ن'.repeat(60)));
    const view = await service.join('user-a', 'room-3');
    expect(view.participants[0].name).toHaveLength(40);
  });
});
