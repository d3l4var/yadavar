import { MetricsService } from './metrics.module';

/**
 * The metrics that only exist at scrape time (#182): dependency health and the
 * backup/drill timestamps the host scripts write into Redis.
 *
 * prom-client runs a gauge's `collect` callback inside `registry.metrics()`, so
 * the test drives the same path a Prometheus scrape drives.
 */
describe('MetricsService — scrape-time gauges', () => {
  const makeService = (options: { pgOk?: boolean; redisOk?: boolean; keys?: Record<string, string> } = {}) => {
    const prisma = {
      $queryRaw: options.pgOk === false
        ? jest.fn().mockRejectedValue(new Error('pg down'))
        : jest.fn().mockResolvedValue([{ '?column?': 1 }]),
    };
    const client = {
      ping: options.redisOk === false ? jest.fn().mockRejectedValue(new Error('redis down')) : jest.fn().mockResolvedValue('PONG'),
      get: jest.fn(async (key: string) => options.keys?.[key] ?? null),
    };
    const service = new MetricsService(prisma as never, { client } as never);
    return { service, prisma, client };
  };

  it('reports both dependencies up when they answer the ping', async () => {
    const { service } = makeService();
    const text = await service.registry.metrics();
    expect(text).toContain('yadavar_dependency_up{name="postgres"} 1');
    expect(text).toContain('yadavar_dependency_up{name="redis"} 1');
  });

  it('reports 0 for a dependency that does not answer', async () => {
    const { service } = makeService({ pgOk: false, redisOk: false });
    const text = await service.registry.metrics();
    expect(text).toContain('yadavar_dependency_up{name="postgres"} 0');
    expect(text).toContain('yadavar_dependency_up{name="redis"} 0');
  });

  it('turns the backup keys into timestamps, and 0 when nothing was recorded', async () => {
    const at = '2026-12-30T09:00:00.000Z';
    const { service } = makeService({
      keys: {
        'backup:last_success': JSON.stringify({ at, file: 'yadavar_x.sql.gz' }),
        'backup:last_drill': JSON.stringify({ at, ok: true }),
      },
    });
    const text = await service.registry.metrics();
    const expected = Math.floor(new Date(at).getTime() / 1000);
    expect(text).toContain(`yadavar_backup_last_success_timestamp_seconds ${expected}`);
    expect(text).toContain(`yadavar_backup_last_failure_timestamp_seconds 0`);
    expect(text).toContain(`yadavar_backup_last_drill_timestamp_seconds{result="ok"} ${expected}`);
  });

  it('labels a failed drill and does not invent a success', async () => {
    const at = '2026-12-30T09:00:00.000Z';
    const { service } = makeService({ keys: { 'backup:last_drill': JSON.stringify({ at, ok: false }) } });
    const text = await service.registry.metrics();
    expect(text).toContain('yadavar_backup_last_drill_timestamp_seconds{result="failed"}');
    expect(text).not.toContain('yadavar_backup_last_drill_timestamp_seconds{result="ok"}');
  });

  it('survives a Redis read failure without breaking the whole scrape', async () => {
    const { service, client } = makeService();
    client.get.mockRejectedValue(new Error('redis down'));
    const text = await service.registry.metrics();
    expect(text).toContain('yadavar_backup_last_success_timestamp_seconds 0');
    expect(text).toContain('yadavar_dependency_up{name="redis"} 1');
  });
});
