import { ProviderHealthWriter } from './provider-health.writer';
import type { PrismaService } from '../../common/prisma/prisma.service';

describe('ProviderHealthWriter', () => {
  let executeRaw: jest.Mock;
  let writer: ProviderHealthWriter;

  beforeEach(() => {
    executeRaw = jest.fn().mockResolvedValue(1);
    writer = new ProviderHealthWriter({ $executeRaw: executeRaw } as unknown as PrismaService);
  });

  it('upserts a revision-scoped health observation', async () => {
    await writer.record({
      provider_id: '00000000-0000-4000-8000-000000000001',
      model_revision_id: '00000000-0000-4000-8000-000000000002',
      state: 'HEALTHY',
      reason: 'INVOCATION_SUCCEEDED',
      observed_at: new Date('2026-12-31T12:00:00.000Z'),
    });

    expect(executeRaw).toHaveBeenCalledTimes(1);
    const [query, providerId, revisionId, state, observedAt, reason] = executeRaw.mock.calls[0];
    expect(query.join(' ')).toContain('ON CONFLICT (provider_id, model_revision_id)');
    expect(providerId).toBe('00000000-0000-4000-8000-000000000001');
    expect(revisionId).toBe('00000000-0000-4000-8000-000000000002');
    expect(state).toBe('HEALTHY');
    expect(observedAt).toEqual(new Date('2026-12-31T12:00:00.000Z'));
    expect(query.join(' ')).toContain('WHERE ai_provider_health.observed_at <= EXCLUDED.observed_at');
    expect(reason).toBe('INVOCATION_SUCCEEDED');
  });

  it('bounds the reason to the database column length', async () => {
    await writer.record({
      provider_id: '00000000-0000-4000-8000-000000000001',
      model_revision_id: '00000000-0000-4000-8000-000000000002',
      state: 'DEGRADED',
      reason: 'x'.repeat(400),
      observed_at: new Date('2026-12-31T12:00:00.000Z'),
    });
    expect(executeRaw.mock.calls[0][5]).toHaveLength(300);
  });

  it('does not throw when health telemetry persistence fails', async () => {
    executeRaw.mockRejectedValueOnce(new Error('database unavailable'));
    await expect(writer.record({
      provider_id: '00000000-0000-4000-8000-000000000001',
      model_revision_id: '00000000-0000-4000-8000-000000000002',
      state: 'DEGRADED',
      reason: 'PROVIDER_ERROR',
      observed_at: new Date('2026-12-31T12:00:00.000Z'),
    })).resolves.toBeUndefined();
  });
});
