import { SchedulerService } from './scheduler.service';
import { tokensMatch } from './scheduler.controller';

/** A5 — the tick: every job once, under its own lock, one failure does not stop the rest. */
describe('SchedulerService (A5 background tick)', () => {
  const makeJobs = () => ({
    retention: { sweep: jest.fn().mockResolvedValue({ expired: 1, deleted: 2 }) },
    outbox: { drain: jest.fn().mockResolvedValue({ sent: 0, failed: 0 }) },
    webhooks: { drain: jest.fn().mockResolvedValue({ attempted: 0, delivered: 0, failed: 0 }) },
    proactive: { runOnce: jest.fn().mockResolvedValue({ emitted: 0, skipped: 0 }) },
    execution: { runDueScheduled: jest.fn().mockResolvedValue({ due: 0, executed: 0, skipped: 0, failed: 0 }) },
    followups: { sweep: jest.fn().mockResolvedValue({ entities: 0, created: 0, notifications: 0 }) },
  });

  const makeService = (store = new Map<string, string>()) => {
    const jobs = makeJobs();
    const client = {
      set: jest.fn(async (key: string, value: string) => {
        if (store.has(key)) return null;
        store.set(key, value);
        return 'OK';
      }),
      get: jest.fn(async (key: string) => store.get(key) ?? null),
      eval: jest.fn(async (_script: string, _num: number, key: string, value: string) => {
        if (store.get(key) === value) {
          store.delete(key);
          return 1;
        }
        return 0;
      }),
    };
    const metrics = {
      schedulerJobRuns: { inc: jest.fn() },
      schedulerJobDuration: { observe: jest.fn() },
      schedulerLastSuccess: { set: jest.fn() },
    };
    const service = new SchedulerService(
      { client } as never,
      jobs.retention as never,
      jobs.outbox as never,
      jobs.webhooks as never,
      jobs.proactive as never,
      jobs.execution as never,
      jobs.followups as never,
      metrics as never,
    );
    return { service, jobs, client, store, metrics };
  };

  it('runs all four jobs once and reports their counts', async () => {
    const { service, jobs } = makeService();

    const report = await service.tick();

    expect(jobs.retention.sweep).toHaveBeenCalledTimes(1);
    expect(jobs.outbox.drain).toHaveBeenCalledTimes(1);
    expect(jobs.webhooks.drain).toHaveBeenCalledTimes(1);
    expect(jobs.proactive.runOnce).toHaveBeenCalledTimes(1);
    expect(jobs.execution.runDueScheduled).toHaveBeenCalledTimes(1);
    expect(jobs.followups.sweep).toHaveBeenCalledTimes(1);
    expect(report.jobs.retention).toEqual({ ran: true, result: { expired: 1, deleted: 2 } });
    expect(report.jobs.proactive).toEqual({ ran: true, result: { emitted: 0, skipped: 0 } });
  });

  it('skips a job whose lock is already held and leaves the other jobs alone', async () => {
    const store = new Map([['scheduler:tick:webhooks', 'someone-else']]);
    const { service, jobs } = makeService(store);

    const report = await service.tick();

    expect(report.jobs.webhooks).toEqual({ ran: false });
    expect(jobs.webhooks.drain).not.toHaveBeenCalled();
    expect(report.jobs.retention.ran).toBe(true);
  });

  it('reports a failed job without stopping the next one', async () => {
    const { service, jobs } = makeService();
    jobs.retention.sweep.mockRejectedValue(new Error('db down'));

    const report = await service.tick();

    expect(report.jobs.retention).toEqual({ ran: true, error: 'db down' });
    expect(jobs.proactive.runOnce).toHaveBeenCalledTimes(1);
  });

  it('releases its own lock after the run so the next tick can start', async () => {
    const { service, store } = makeService();

    await service.tick();

    expect([...store.keys()].filter((key) => key.startsWith('scheduler:tick:'))).toEqual([]);
  });

  it('records a metric per outcome and marks the last success only when the job succeeded', async () => {
    const { service, jobs, metrics } = makeService();
    jobs.retention.sweep.mockRejectedValue(new Error('db down'));

    await service.tick();

    const outcomes = Object.fromEntries(
      (metrics.schedulerJobRuns.inc.mock.calls as Array<[{ job: string; outcome: string }]>).map(([labels]) => [labels.job, labels.outcome]),
    );
    expect(outcomes.retention).toBe('failed');
    expect(outcomes.outbox).toBe('ran');
    expect(metrics.schedulerLastSuccess.set).toHaveBeenCalledWith({ job: 'outbox' }, expect.any(Number));
    expect(metrics.schedulerLastSuccess.set).not.toHaveBeenCalledWith({ job: 'retention' }, expect.anything());
    expect(metrics.schedulerJobDuration.observe).toHaveBeenCalledTimes(6);
  });

  it('records a skipped outcome when the lock is held by another tick', async () => {
    const store = new Map([['scheduler:tick:webhooks', 'someone-else']]);
    const { service, metrics } = makeService(store);

    await service.tick();

    expect(metrics.schedulerJobRuns.inc).toHaveBeenCalledWith({ job: 'webhooks', outcome: 'skipped' });
  });

  it('remembers the last run per job and reports it with the lock state', async () => {
    const { service, jobs, store } = makeService();
    jobs.retention.sweep.mockRejectedValue(new Error('db down'));

    await service.tick();
    store.set('scheduler:tick:webhooks', 'a-run-that-died-mid-sweep');
    const status = await service.status();

    expect(status.jobs.retention.last).toMatchObject({ ran: true, error: 'db down' });
    expect(status.jobs.retention.last?.duration_ms).toBeGreaterThanOrEqual(0);
    expect(status.jobs.outbox.last).toMatchObject({ ran: true, result: { sent: 0, failed: 0 } });
    expect(status.jobs.webhooks.locked).toBe(true);
    expect(status.jobs.retention.locked).toBe(false);
  });

  it('reports a job with no recorded run as null instead of inventing one', async () => {
    const { service } = makeService();
    const status = await service.status();
    expect(status.jobs.retention).toEqual({ last: null, locked: false });
  });

  it('runs the job even when Redis refuses the lock', async () => {
    const { service, jobs, client } = makeService();
    client.set.mockRejectedValue(new Error('redis down'));
    client.get.mockRejectedValue(new Error('redis down'));

    const report = await service.tick();

    expect(report.jobs.retention.ran).toBe(true);
    expect(jobs.retention.sweep).toHaveBeenCalledTimes(1);
  });
});

describe('scheduler token comparison', () => {
  it('accepts the exact token and rejects a different or longer one', () => {
    expect(tokensMatch('abc123', 'abc123')).toBe(true);
    expect(tokensMatch('abc124', 'abc123')).toBe(false);
    expect(tokensMatch('abc123-extra', 'abc123')).toBe(false);
  });
});
