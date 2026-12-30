import { RetryAfterThrottlerGuard } from './retry-after-throttler.guard';

describe('RetryAfterThrottlerGuard', () => {
  const guard = new RetryAfterThrottlerGuard({} as never, {} as never, {} as never);

  const contextWith = (headers: Record<string, string>) =>
    ({
      switchToHttp: () => ({
        getResponse: () => ({
          setHeader: (name: string, value: string) => {
            headers[name] = value;
          },
        }),
      }),
    }) as never;

  const detail = (over: Partial<{ timeToExpire: number; timeToBlockExpire: number }> = {}) =>
    ({ totalHits: 31, timeToExpire: 42_000, isBlocked: true, timeToBlockExpire: 0, ...over }) as never;

  it('sets Retry-After from the remaining window (rounded up to seconds)', async () => {
    const headers: Record<string, string> = {};
    await expect((guard as unknown as { throwThrottlingException: (c: never, d: never) => Promise<void> }).throwThrottlingException(contextWith(headers), detail())).rejects.toThrow();
    expect(headers['Retry-After']).toBe('42');
  });

  it('prefers the block expiry when a block is active', async () => {
    const headers: Record<string, string> = {};
    await expect(
      (guard as unknown as { throwThrottlingException: (c: never, d: never) => Promise<void> }).throwThrottlingException(
        contextWith(headers),
        detail({ timeToExpire: 42_000, timeToBlockExpire: 5_500 }),
      ),
    ).rejects.toThrow();
    expect(headers['Retry-After']).toBe('6');
  });

  it('never emits a non-positive value', async () => {
    const headers: Record<string, string> = {};
    await expect(
      (guard as unknown as { throwThrottlingException: (c: never, d: never) => Promise<void> }).throwThrottlingException(
        contextWith(headers),
        detail({ timeToExpire: 0, timeToBlockExpire: 0 }),
      ),
    ).rejects.toThrow();
    expect(headers['Retry-After']).toBeUndefined();
  });
});
