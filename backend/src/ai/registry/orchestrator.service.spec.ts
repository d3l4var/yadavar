import { AiOrchestratorService } from './orchestrator.service';
import { ModelAdapterError } from './adapter';

describe('AiOrchestratorService provider health telemetry', () => {
  const request = {
    capability: 'SUMMARIZE',
    data_class: 'PUBLIC',
    input: { text: 'A short input' },
  } as never;

  const makeHarness = (options?: {
    revisionId?: string;
    invoke?: jest.Mock;
    healthRecord?: jest.Mock;
    useV2?: boolean;
  }) => {
    const invoke = options?.invoke ?? jest.fn().mockResolvedValue({
      output: { summary: 'ok' },
      confidence: 0.9,
      usage: { tokens_in: 4, tokens_out: 2, cost_usd: 0 },
    });
    const healthRecord = options?.healthRecord ?? jest.fn().mockResolvedValue(undefined);
    const resolved = {
      model: {
        model_id: '00000000-0000-4000-8000-000000000010',
        model_code: 'local-test',
        provider_id: '00000000-0000-4000-8000-000000000011',
        provider_code: 'LOCAL',
      },
      adapter: { invoke },
      entitlement: { funding_source: 'SUBSCRIPTION' },
      reason: 'test selection',
      ...(options?.revisionId ? { revision_id: options.revisionId } : {}),
    };
    const prisma = { ai_model_invocations: { create: jest.fn().mockResolvedValue({}) } };
    const resolver = { resolve: jest.fn().mockResolvedValue(resolved) };
    const resolverV2 = { resolve: jest.fn().mockResolvedValue(resolved) };
    const config = { get: jest.fn().mockReturnValue(options?.useV2 ? 'true' : 'false') };
    const service = new AiOrchestratorService(
      prisma as never,
      resolver as never,
      resolverV2 as never,
      {} as never,
      config as never,
      { record: healthRecord } as never,
    );
    return { service, invoke, healthRecord, resolver, resolverV2, prisma };
  };

  it('records HEALTHY for the immutable revision after a successful invocation', async () => {
    const { service, healthRecord } = makeHarness({ revisionId: '00000000-0000-4000-8000-000000000012', useV2: true });
    await expect(service.run('user-1', request)).resolves.toMatchObject({ output: { summary: 'ok' } });
    expect(healthRecord).toHaveBeenCalledWith(expect.objectContaining({
      state: 'HEALTHY',
      reason: 'INVOCATION_SUCCEEDED',
      provider_id: '00000000-0000-4000-8000-000000000011',
      model_revision_id: '00000000-0000-4000-8000-000000000012',
    }));
  });

  it('records DEGRADED when the adapter invocation fails', async () => {
    const invoke = jest.fn().mockRejectedValue(new ModelAdapterError('PROVIDER_ERROR', 'private provider detail'));
    const { service, healthRecord } = makeHarness({
      revisionId: '00000000-0000-4000-8000-000000000012',
      useV2: true,
      invoke,
    });
    await expect(service.run('user-1', request)).rejects.toBeDefined();
    expect(healthRecord).toHaveBeenCalledWith(expect.objectContaining({
      state: 'DEGRADED',
      reason: 'PROVIDER_ERROR',
    }));
  });

  it('does not create a health row when the legacy resolver has no revision identity', async () => {
    const { service, healthRecord, resolver, resolverV2 } = makeHarness({ useV2: false });
    await expect(service.run('user-1', request)).resolves.toBeDefined();
    expect(resolver.resolve).toHaveBeenCalledTimes(1);
    expect(resolverV2.resolve).not.toHaveBeenCalled();
    expect(healthRecord).not.toHaveBeenCalled();
  });

  it('does not wait for health persistence on the successful response path', async () => {
    const pendingWrite = new Promise<void>(() => undefined);
    const healthRecord = jest.fn().mockReturnValue(pendingWrite);
    const { service } = makeHarness({
      revisionId: '00000000-0000-4000-8000-000000000012',
      useV2: true,
      healthRecord,
    });
    await expect(service.run('user-1', request)).resolves.toBeDefined();
    expect(healthRecord).toHaveBeenCalledTimes(1);
  });

  it('does not wait for health persistence on the adapter failure path', async () => {
    const pendingWrite = new Promise<void>(() => undefined);
    const healthRecord = jest.fn().mockReturnValue(pendingWrite);
    const invoke = jest.fn().mockRejectedValue(new ModelAdapterError('TIMEOUT', 'timeout'));
    const { service } = makeHarness({
      revisionId: '00000000-0000-4000-8000-000000000012',
      useV2: true,
      invoke,
      healthRecord,
    });
    await expect(service.run('user-1', request)).rejects.toBeDefined();
    expect(healthRecord).toHaveBeenCalledTimes(1);
  });
});
