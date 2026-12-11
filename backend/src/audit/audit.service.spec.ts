import { AuditService } from './audit.service';
import type { AiAuditService, AuditEntry as CanonicalEntry } from '../ai/audit.service';

/**
 * The adapter exists so there is one audit writer, not two. These tests pin the
 * mapping and the defaults, because a silent change here would make discovery
 * and integration rows look different from AI rows in the user's own trail.
 */
function fakeWriter() {
  const written: CanonicalEntry[] = [];
  const writer = {
    record: async (entry: CanonicalEntry) => {
      written.push(entry);
    },
  };
  return { writer: writer as unknown as AiAuditService, written };
}

describe('AuditService (adapter over the canonical writer)', () => {
  it('maps the camelCase entry onto the canonical one', async () => {
    const { writer, written } = fakeWriter();
    const service = new AuditService(writer);

    await service.log({
      actorType: 'DISCOVERY',
      actorId: 'connector-1',
      userId: 'user-1',
      action: 'WRITE',
      targetEntity: 'suggested_events',
      targetId: 'event-1',
      privacyLevel: 'STANDARD',
      autonomyLevel: 'PENDING',
      reason: 'ingested',
      metadata: { source: 'ics' },
    });

    expect(written).toHaveLength(1);
    expect(written[0]).toMatchObject({
      user_id: 'user-1',
      actor_type: 'DISCOVERY',
      actor_id: 'connector-1',
      action: 'WRITE',
      target_entity: 'suggested_events',
      target_id: 'event-1',
      privacy_level: 'STANDARD',
      autonomy_level: 'PENDING',
      reason: 'ingested',
      metadata: { source: 'ics' },
    });
  });

  it('applies the same defaults the canonical writer uses', async () => {
    const { writer, written } = fakeWriter();
    const service = new AuditService(writer);

    await service.log({ actorType: 'EXTERNAL', userId: 'user-2', action: 'READ' });

    expect(written[0]).toMatchObject({
      actor_id: null,
      target_entity: 'unknown',
      target_id: null,
      privacy_level: 'NA',
      autonomy_level: 'NA',
      reason: null,
      metadata: null,
    });
  });

  it('never throws when the writer fails', async () => {
    const writer = {
      record: async () => {
        throw new Error('db down');
      },
    } as unknown as AiAuditService;
    const service = new AuditService(writer);

    await expect(service.log({ actorType: 'DISCOVERY', userId: 'user-3', action: 'DENIED' })).resolves.toBeUndefined();
  });
});
