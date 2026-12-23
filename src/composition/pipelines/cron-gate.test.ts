import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { silenceConsolePrefixes } from '@/lib/__tests__/console-tags';
import { createReservedConnectionMock } from '@/db/__tests__/support/reserved-connection-mock';
import { setFailureSink } from '@/lib/failure-report';
import { cronRequest, TEST_CRON_SECRET } from '@/lib/__tests__/route-requests';

const withAdvisoryLockMock = vi.fn();
const logUsageEventMock = vi.fn();
const connectionMock = vi.fn();
const directDatabaseFake = { handle: 'direct-database' };
const directDatabaseMock = vi.fn(() => directDatabaseFake);

const { reserved: reservedTag, reserve: reserveMock } = createReservedConnectionMock();

vi.mock('@/db', () => ({
  directClient: { reserve: (...args: unknown[]) => reserveMock(...args) },
}));
vi.mock('@/db/direct-database', () => ({
  directDatabase: () => directDatabaseMock(),
}));
vi.mock('@/db/advisory-lock', () => ({
  withAdvisoryLock: (...args: unknown[]) => withAdvisoryLockMock(...args),
}));
vi.mock('@/data/telemetry/log', () => ({
  logUsageEvent: (input: unknown) => logUsageEventMock(input),
}));
const jobRuns = vi.hoisted(() => ({
  startJobRun: vi.fn(),
  finishJobRun: vi.fn(),
  recordJobNotRun: vi.fn(),
}));
vi.mock('@/data/job-runs/queries', () => jobRuns);
const alertJobStopped = vi.hoisted(() => vi.fn());
vi.mock('@/lib/alerts', () => ({ alertJobStopped }));
vi.mock('next/server', () => ({
  connection: (...args: unknown[]) => connectionMock(...args),
  after: (fn: () => unknown) => fn(),
}));

import {
  cronJob,
  defineCronBatchRoute,
  defineCronRoute,
  type CronRouteDeclaration,
} from './cron-gate';
import type { JobRetryPolicy } from './job-tracking';

const ROUTE = '/api/cron/example';

const SELF_MANAGED: JobRetryPolicy = {
  requests: { mode: 'none', justification: 'test' },
  laterToday: { mode: 'self', primary: '11:36', justification: 'test' },
};
const RECOVERED: JobRetryPolicy = {
  requests: { retries: 1, withinMs: 1_000 },
  laterToday: { mode: 'recover', primary: '11:36', needsSeconds: 60 },
};

describe('defineCronRoute', () => {
  beforeEach(() => {
    withAdvisoryLockMock.mockReset();
    directDatabaseMock.mockClear();
    logUsageEventMock.mockReset().mockResolvedValue(undefined);
    connectionMock.mockReset().mockResolvedValue(undefined);
    vi.stubEnv('CRON_SECRET', TEST_CRON_SECRET);
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('rejects an unauthenticated request before any declared stage', async () => {
    const work = vi.fn();
    const GET = defineCronRoute<{ status: string }>({
      name: 'cron:test',
      action: 'cron_prices',
      capability: 'cron.refresh-prices' as const,
      wakeClass: 'batch',
      retry: SELF_MANAGED,
      record: { policy: 'noteworthy' },
      lock: { mode: 'none', justification: 'test route is lock-free' },
      work,
    });

    const response = await GET(
      new Request('http://localhost/api/cron/example'),
    );

    expect(response.status).toBe(401);
    expect(work).not.toHaveBeenCalled();
    expect(withAdvisoryLockMock).not.toHaveBeenCalled();
    expect(logUsageEventMock).not.toHaveBeenCalled();
  });

  it('orders auth, pre-lock work, lock acquisition, work, and telemetry', async () => {
    const order: string[] = [];
    connectionMock.mockImplementation(async () => {
      order.push('auth');
    });
    withAdvisoryLockMock.mockImplementation(
      async (
        _client: unknown,
        _key: number,
        work: (reserved: typeof reservedTag) => Promise<unknown>,
      ) => {
        order.push('lock');
        return { busy: false, result: await work(reservedTag) };
      },
    );
    logUsageEventMock.mockImplementation(async (input: { action: string }) => {
      order.push(input.action === 'capability_outcome' ? 'capability' : 'telemetry');
    });
    const GET = defineCronRoute<{ status: string }, string>({
      name: 'cron:test',
      action: 'cron_prices',
      capability: 'cron.refresh-prices' as const,
      wakeClass: 'batch',
      retry: SELF_MANAGED,
      record: {
        policy: 'always',
        justification: 'daily test batch records every run',
      },
      lock: {
        key: 17,
        busyBody: () => ({ status: 'busy' as const }),
      },
      preLock: async () => {
        order.push('preLock');
        return { proceed: 'prepared' };
      },
      work: async (ctx, pre) => {
        order.push('work');
        expect(ctx.reserved).toBe(reservedTag);
        expect(pre).toBe('prepared');
        return {
          outcome: 'completed',
          workDone: true,
          telemetry: { count: 2 },
          body: { status: 'completed' as const },
        };
      },
    });

    const response = await GET(cronRequest(ROUTE));

    expect(await response.json()).toEqual({ status: 'completed' });
    expect(order).toEqual([
      'auth',
      'preLock',
      'lock',
      'work',
      'capability',
      'telemetry',
    ]);
    expect(directDatabaseMock).not.toHaveBeenCalled();
  });

  it('returns the declared busy body and records busy under always', async () => {
    withAdvisoryLockMock.mockResolvedValue({ busy: true });
    const GET = defineCronRoute<{
      status: string;
      durationMs: number;
    }>({
      name: 'cron:test',
      action: 'cron_prices',
      capability: 'cron.refresh-prices' as const,
      wakeClass: 'batch',
      retry: SELF_MANAGED,
      record: {
        policy: 'always',
        justification: 'daily test batch records every run',
      },
      lock: {
        key: 17,
        busyBody: (durationMs) => ({ status: 'busy' as const, durationMs }),
      },
      work: async () => ({
        outcome: 'completed',
        workDone: true,
        body: { status: 'completed' as const, durationMs: 0 },
      }),
    });

    const response = await GET(cronRequest(ROUTE));
    const body = await response.json();

    expect(body).toEqual({
      status: 'busy',
      durationMs: expect.any(Number),
    });
    expect(logUsageEventMock).toHaveBeenCalledWith({
      action: 'cron_prices',
      metadata: {
        outcome: 'busy',
        durationMs: body.durationMs,
      },
    });
  });

  it('keeps a noteworthy busy run durable-silent', async () => {
    withAdvisoryLockMock.mockResolvedValue({ busy: true });
    const GET = defineCronRoute<{ status: string }>({
      name: 'cron:test',
      action: 'cron_map_purge',
      capability: 'cron.purge-maps' as const,
      wakeClass: 'idle-silent',
      retry: SELF_MANAGED,
      record: { policy: 'noteworthy' },
      lock: {
        key: 17,
        busyBody: () => ({ status: 'busy' as const }),
      },
      work: async () => ({
        outcome: 'completed',
        workDone: true,
        body: { status: 'completed' as const },
      }),
    });

    await GET(cronRequest(ROUTE));

    expect(logUsageEventMock).not.toHaveBeenCalled();
  });

  it('runs a lock-free declaration without reserving a connection', async () => {
    const GET = defineCronRoute<{ status: string }>({
      name: 'cron:test',
      action: 'cron_prices',
      capability: 'cron.refresh-prices' as const,
      wakeClass: 'batch',
      retry: SELF_MANAGED,
      record: { policy: 'noteworthy' },
      lock: { mode: 'none', justification: 'test route is lock-free' },
      work: async (ctx) => {
        expect(ctx.database).toBe(directDatabaseFake);
        expect(ctx.reserved).toBeUndefined();
        return {
          outcome: 'idle',
          workDone: false,
          body: { status: 'idle' as const },
        };
      },
    });

    const response = await GET(cronRequest(ROUTE));

    expect(await response.json()).toEqual({ status: 'idle' });
    expect(withAdvisoryLockMock).not.toHaveBeenCalled();
  });

  it('returns a pre-lock short-circuit without touching the lock or work', async () => {
    const work = vi.fn();
    const GET = defineCronRoute<{ status: string }>({
      name: 'cron:test',
      action: 'cron_sde',
      capability: 'cron.refresh-sde' as const,
      wakeClass: 'batch',
      retry: SELF_MANAGED,
      record: {
        policy: 'always',
        justification: 'daily test batch records every run',
      },
      lock: {
        key: 17,
        busyBody: () => ({ status: 'busy' as const }),
      },
      preLock: async () => ({
        done: {
          outcome: 'up-to-date',
          workDone: false,
          telemetry: { version: '2026-07-17' },
          body: { status: 'up-to-date' as const },
        },
      }),
      work,
    });

    const response = await GET(cronRequest(ROUTE));

    expect(await response.json()).toEqual({ status: 'up-to-date' });
    expect(withAdvisoryLockMock).not.toHaveBeenCalled();
    expect(work).not.toHaveBeenCalled();
    expect(logUsageEventMock).toHaveBeenCalledWith({
      action: 'cron_sde',
      metadata: {
        version: '2026-07-17',
        outcome: 'up-to-date',
        durationMs: expect.any(Number),
      },
    });
  });

  it('logs a boundary line for a healthy no-op without recording it, then records noteworthy completed work', async () => {
    let workDone = false;
    const GET = defineCronRoute({
      name: 'cron:test',
      action: 'cron_map_purge',
      capability: 'cron.purge-maps' as const,
      wakeClass: 'idle-silent',
      retry: SELF_MANAGED,
      record: { policy: 'noteworthy' },
      lock: { mode: 'none', justification: 'watchdog has no Neon lock' },
      work: async () => ({
        outcome: workDone ? 'rearmed' : 'idle',
        workDone,
        telemetry: { dispatched: workDone ? 2 : 0 },
        body: { status: 'ok' as const },
      }),
    });

    await GET(cronRequest(ROUTE));
    expect(console.log).toHaveBeenCalledOnce();
    expect(JSON.parse(vi.mocked(console.log).mock.calls[0]?.[0] as string)).toEqual({
      scope: 'cron:test',
      dispatched: 0,
      outcome: 'idle',
      durationMs: expect.any(Number),
    });
    expect(logUsageEventMock).not.toHaveBeenCalled();

    workDone = true;
    await GET(cronRequest(ROUTE));
    expect(logUsageEventMock).toHaveBeenCalledWith({
      action: 'cron_map_purge',
      metadata: {
        dispatched: 2,
        outcome: 'rearmed',
        durationMs: expect.any(Number),
      },
    });
  });

  it('records a failed run and its mapped failure category before rethrowing the work error', async () => {
    const error = new Error('work failed');
    const GET = defineCronRoute({
      name: 'cron:test',
      action: 'cron_map_purge',
      capability: 'cron.purge-maps' as const,
      wakeClass: 'idle-silent',
      retry: SELF_MANAGED,
      record: { policy: 'noteworthy' },
      lock: { mode: 'none', justification: 'watchdog has no Neon lock' },
      work: async () => {
        throw error;
      },
    });

    await expect(GET(cronRequest(ROUTE))).rejects.toBe(error);
    expect(logUsageEventMock).toHaveBeenCalledWith({
      action: 'cron_map_purge',
      metadata: {
        outcome: 'failed',
        reason: 'Unexpected Error',
        durationMs: expect.any(Number),
      },
    });
    expect(logUsageEventMock).toHaveBeenCalledWith({
      action: 'capability_outcome',
      metadata: expect.objectContaining({ outcome: 'unexpected', code: 'unexpected' }),
    });
  });

  it('swallows route-specific ctx.record failures', async () => {
    logUsageEventMock.mockRejectedValue(new Error('telemetry unavailable'));
    const GET = defineCronRoute({
      name: 'cron:test',
      action: 'cron_prices',
      capability: 'cron.refresh-prices' as const,
      wakeClass: 'batch',
      retry: SELF_MANAGED,
      record: { policy: 'noteworthy' },
      lock: { mode: 'none', justification: 'test route is lock-free' },
      work: async (ctx) => {
        await ctx.record('price_source_degraded', { caller: 'cron' });
        return {
          outcome: 'idle',
          workDone: false,
          body: { status: 'idle' as const },
        };
      },
    });

    const response = await GET(cronRequest(ROUTE));

    expect(response.status).toBe(200);
    expect(logUsageEventMock).toHaveBeenCalledOnce();
    expect(console.error).toHaveBeenCalledWith(
      '[cron:test] telemetry write failed',
      expect.any(Error),
    );
  });
});

describe('defineCronRoute capability recording', () => {
  beforeEach(() => {
    withAdvisoryLockMock.mockReset();
    logUsageEventMock.mockReset().mockResolvedValue(undefined);
    connectionMock.mockReset().mockResolvedValue(undefined);
    vi.stubEnv('CRON_SECRET', TEST_CRON_SECRET);
    silenceConsolePrefixes('log', ['{"scope":"cron']);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  function capabilityRows() {
    return logUsageEventMock.mock.calls
      .map(([input]) => input as { action: string; metadata: Record<string, unknown> })
      .filter((input) => input.action === 'capability_outcome');
  }

  it('records a work-completing run as succeeded', async () => {
    const GET = defineCronRoute<{ status: string }>({
      name: 'cron/prices',
      action: 'cron_prices',
      capability: 'cron.refresh-prices' as const,
      wakeClass: 'batch',
      retry: SELF_MANAGED,
      record: { policy: 'noteworthy' },
      lock: { mode: 'none', justification: 'test' },
      work: async () => ({ outcome: 'refreshed', workDone: true, body: { status: 'ok' } }),
    });

    await GET(cronRequest(ROUTE));

    const rows = capabilityRows();
    expect(rows).toHaveLength(1);
    expect(rows[0]?.metadata).toMatchObject({
      feature: 'cron',
      operation: 'refresh-prices',
      outcome: 'succeeded',
      code: 'ok',
      retry: null,
    });
    expect(rows[0]?.metadata.durationMs).toEqual(expect.any(Number));
  });

  it('records a partly failed run once with its telemetry and answers 500', async () => {
    const GET = defineCronRoute<{ status: string }>({
      name: 'cron:housekeeping',
      action: 'cron_housekeeping',
      capability: 'cron.housekeeping' as const,
      wakeClass: 'batch',
      retry: SELF_MANAGED,
      record: { policy: 'noteworthy' },
      lock: { mode: 'none', justification: 'test' },
      work: async () => ({
        outcome: 'partial',
        workDone: false,
        failure: { reason: 'Unfinished cleanup: session', retryable: true },
        telemetry: { failedTasks: 1 },
        body: { status: 'partial' },
      }),
    });

    const response = await GET(cronRequest(ROUTE));

    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ status: 'partial' });
    expect(capabilityRows()[0]?.metadata).toMatchObject({ outcome: 'unexpected', code: 'partial_failure' });
    expect(logUsageEventMock).toHaveBeenCalledWith({
      action: 'cron_housekeeping',
      metadata: expect.objectContaining({ outcome: 'partial', failedTasks: 1 }),
    });
  });
});

describe('defineCronBatchRoute', () => {
  beforeEach(() => {
    withAdvisoryLockMock.mockReset();
    logUsageEventMock.mockReset().mockResolvedValue(undefined);
    connectionMock.mockReset().mockResolvedValue(undefined);
    vi.stubEnv('CRON_SECRET', TEST_CRON_SECRET);
    silenceConsolePrefixes('log', ['{"scope":"cron:']);
    silenceConsolePrefixes('error', [/^\[cron:\w+\] batch step failed$/]);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  function step(
    name: string,
    work: () => Promise<void>,
  ): CronRouteDeclaration<{ status: string }> {
    return {
      name,
      action: 'cron_prices',
      capability: 'cron.refresh-prices' as const,
      wakeClass: 'batch',
      retry: SELF_MANAGED,
      record: { policy: 'always', justification: 'test batch records every run' },
      lock: { mode: 'none', justification: 'test step is lock-free' },
      work: async () => {
        await work();
        return { outcome: 'refreshed', workDone: true, body: { status: 'ok' } };
      },
    };
  }

  it('rejects an unauthenticated request before any step', async () => {
    const work = vi.fn(async () => {});
    const GET = defineCronBatchRoute([cronJob(step('cron:a', work))]);

    const response = await GET(new Request('http://localhost/api/cron/example'));

    expect(response.status).toBe(401);
    expect(work).not.toHaveBeenCalled();
  });

  it('runs steps in order and keeps going past a failed step', async () => {
    const order: string[] = [];
    const GET = defineCronBatchRoute([
      cronJob(step('cron:a', async () => { order.push('a'); })),
      cronJob(step('cron:b', async () => {
        order.push('b');
        throw new Error('step exploded');
      })),
      cronJob(step('cron:c', async () => { order.push('c'); })),
    ]);

    const response = await GET(cronRequest(ROUTE));

    expect(order).toEqual(['a', 'b', 'c']);
    expect(response.status).toBe(500);
    await expect(response.json()).resolves.toEqual({
      steps: [
        { name: 'cron:a', status: 'ok' },
        { name: 'cron:b', status: 'failed' },
        { name: 'cron:c', status: 'ok' },
      ],
    });
    const recorded = logUsageEventMock.mock.calls
      .map(([input]) => input as { action: string; metadata: { outcome?: string } })
      .filter((input) => input.action === 'cron_prices')
      .map((input) => input.metadata.outcome);
    expect(recorded).toEqual(['refreshed', 'failed', 'refreshed']);
  });

  it('skips a step whose required step failed, and runs it when that step succeeds', async () => {
    const work = vi.fn(async () => {});
    const a = step('cron:a', async () => { throw new Error('a failed'); });
    const GET = defineCronBatchRoute([cronJob(a), cronJob({ ...step('cron:b', work), requires: a })]);

    const response = await GET(cronRequest(ROUTE));

    expect(work).not.toHaveBeenCalled();
    expect(jobRuns.recordJobNotRun).toHaveBeenCalledWith(
      { job: 'cron:b', trigger: 'primary', startedAt: expect.any(Date) }, 'Waiting for cron:a',
    );
    await expect(response.json()).resolves.toEqual({
      steps: [
        { name: 'cron:a', status: 'failed' },
        { name: 'cron:b', status: 'skipped' },
      ],
    });

    const passing = step('cron:a', async () => {});
    const next = defineCronBatchRoute([cronJob(passing), cronJob({ ...step('cron:b', work), requires: passing })]);
    await expect((await next(cronRequest(ROUTE))).json()).resolves.toEqual({
      steps: [
        { name: 'cron:a', status: 'ok' },
        { name: 'cron:b', status: 'ok' },
      ],
    });
    expect(work).toHaveBeenCalledTimes(1);
  });

  it('skips a step that is not due', async () => {
    const work = vi.fn(async () => {});
    const GET = defineCronBatchRoute([
      cronJob({ ...step('cron:a', work), due: () => false }),
    ]);

    const response = await GET(cronRequest(ROUTE));

    expect(response.status).toBe(200);
    expect(work).not.toHaveBeenCalled();
    await expect(response.json()).resolves.toEqual({
      steps: [{ name: 'cron:a', status: 'skipped' }],
    });
  });
});

describe('job records', () => {
  const start = { job: 'cron:test', trigger: 'primary', startedAt: expect.any(Date) };

  beforeEach(() => {
    withAdvisoryLockMock.mockReset();
    logUsageEventMock.mockReset().mockResolvedValue(undefined);
    connectionMock.mockReset().mockResolvedValue(undefined);
    jobRuns.startJobRun.mockReset().mockResolvedValue(2);
    jobRuns.finishJobRun.mockReset().mockResolvedValue(undefined);
    alertJobStopped.mockReset().mockResolvedValue(undefined);
    vi.stubEnv('CRON_SECRET', TEST_CRON_SECRET);
    silenceConsolePrefixes('log', ['{"scope":"cron:']);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  function declaration(
    overrides: Partial<CronRouteDeclaration<{ status: string }>> = {},
  ): CronRouteDeclaration<{ status: string }> {
    return {
      name: 'cron:test',
      action: 'cron_prices',
      capability: 'cron.refresh-prices',
      wakeClass: 'batch',
      retry: RECOVERED,
      record: { policy: 'always', justification: 'test' },
      lock: { mode: 'none', justification: 'test' },
      work: async () => ({ outcome: 'refreshed', workDone: true, body: { status: 'ok' } }),
      ...overrides,
    };
  }
  const job = (overrides?: Parameters<typeof declaration>[0]) => defineCronRoute(declaration(overrides));

  it('records the start before the work and the end after it, with the attempt in telemetry', async () => {
    const GET = job({
      work: async ({ retry }) => {
        expect(jobRuns.startJobRun).toHaveBeenCalledWith('cron:test', expect.any(Date), { trigger: 'primary' });
        expect(jobRuns.finishJobRun).not.toHaveBeenCalled();
        expect([retry.take(), retry.take()]).toEqual([true, false]);
        return { outcome: 'refreshed', workDone: true, body: { status: 'ok' } };
      },
    });
    expect((await GET(cronRequest(ROUTE))).status).toBe(200);
    expect(jobRuns.finishJobRun).toHaveBeenCalledExactlyOnceWith(start, { result: 'complete', reason: null });
    expect(logUsageEventMock).toHaveBeenCalledWith({
      action: 'capability_outcome',
      metadata: expect.objectContaining({ retry: { attempt: 2, maxAttempts: 5, rateLimited: false } }),
    });
  });

  it('records why a thrown or partial failure happened and whether a repeat can help', async () => {
    const thrown = job({ work: async () => { throw new DOMException('https://secret', 'TimeoutError'); } });
    await expect(thrown(cronRequest(ROUTE))).rejects.toThrow('https://secret');
    expect(jobRuns.finishJobRun).toHaveBeenLastCalledWith(start, { result: 'retryable', reason: 'A request timed out' });

    const failure = { reason: 'Access refused (HTTP 403)', retryable: false };
    const partial = job({ work: async () => ({ outcome: 'partial', workDone: true, failure, body: { status: 'x' } }) });
    expect((await partial(cronRequest(ROUTE))).status).toBe(500);
    expect(jobRuns.finishJobRun).toHaveBeenLastCalledWith(start, { result: 'blocked', reason: failure.reason });
  });

  it('stores each failure, and alerts only when nothing will retry the job today', async () => {
    const sink = vi.fn().mockResolvedValue(undefined);
    setFailureSink(sink);
    onTestFinished(() => setFailureSink(null));
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-23T12:28:00Z') });
    onTestFinished(() => { vi.useRealTimers(); });
    const timeout = () => cronJob(declaration({
      name: 'cron:prices', work: async () => { throw new DOMException('https://secret', 'TimeoutError'); },
    })).run({ trigger: 'recovery', replaces: null }).catch(() => {});

    await timeout();
    expect(sink).toHaveBeenLastCalledWith({
      scope: 'cron:prices', step: 'run', attempts: 2, service: null,
      errorClass: 'TimeoutError', reason: 'A request timed out', retryable: true,
    });
    expect(alertJobStopped).not.toHaveBeenCalled();

    vi.setSystemTime(new Date('2026-12-23T15:20:00Z'));
    await timeout();
    expect(alertJobStopped).toHaveBeenLastCalledWith({
      job: 'Price cron', attempts: 2, reason: 'A request timed out', retryable: true,
    });

    vi.setSystemTime(new Date('2026-12-23T12:28:00Z'));
    const failure = { reason: 'Access refused (HTTP 403)', retryable: false };
    await job({ work: async () => ({ outcome: 'partial', workDone: true, failure, body: { status: 'x' } }) })(cronRequest(ROUTE));
    expect(sink).toHaveBeenLastCalledWith({
      scope: 'cron:test', step: 'run', attempts: 2, service: null, errorClass: 'partial_failure', ...failure,
    });
    expect(alertJobStopped).toHaveBeenCalledTimes(2);
    expect(alertJobStopped).toHaveBeenLastCalledWith({ job: 'cron:test', attempts: 2, ...failure });
  });

  it('leaves the job owed when another run holds its lock', async () => {
    withAdvisoryLockMock.mockResolvedValue({ busy: true });
    await job({ lock: { key: 17, busyBody: () => ({ status: 'busy' }) } })(cronRequest(ROUTE));
    expect(jobRuns.finishJobRun).toHaveBeenCalledWith(start, {
      result: 'retryable', reason: 'Another run was still in progress',
    });
  });

  it('alerts when the last delivery finds the lock held, because nothing will try again today', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-23T15:20:00Z') });
    onTestFinished(() => { vi.useRealTimers(); });
    withAdvisoryLockMock.mockResolvedValue({ busy: true });
    const held = cronJob(declaration({ lock: { key: 17, busyBody: () => ({ status: 'busy' }) } }));
    await expect(held.run({ trigger: 'recovery', replaces: null })).resolves.toBe('skipped');
    expect(alertJobStopped).toHaveBeenCalledExactlyOnceWith({
      job: 'cron:test', attempts: 2, reason: 'Another run was still in progress', retryable: true,
    });
  });

  it("does no work, and leaves the record alone, when another run has the job", async () => {
    const work = vi.fn();
    jobRuns.startJobRun.mockResolvedValue(null);
    const response = await job({ work })(cronRequest(ROUTE));
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ status: 'busy' });
    expect(work).not.toHaveBeenCalled();
    expect(jobRuns.finishJobRun).not.toHaveBeenCalled();
    expect(logUsageEventMock).not.toHaveBeenCalled();
  });

  it('answers an overlap in the shape the job declares for a held lock', async () => {
    jobRuns.startJobRun.mockResolvedValue(null);
    const GET = job({ lock: { key: 17, busyBody: () => ({ status: 'skipped', searchRows: 0 }) } });
    await expect((await GET(cronRequest(ROUTE))).json()).resolves.toEqual({ status: 'skipped', searchRows: 0 });
  });

  it('does not let an overlapped job stand in for the success a later job needs', async () => {
    jobRuns.recordJobNotRun.mockReset().mockResolvedValue(undefined);
    jobRuns.startJobRun.mockResolvedValueOnce(null);
    const work = vi.fn();
    const first = declaration({ name: 'cron:a' });
    const batch = defineCronBatchRoute([cronJob(first), cronJob(declaration({ name: 'cron:b', requires: first, work }))]);
    await expect((await batch(cronRequest(ROUTE))).json()).resolves.toEqual({
      steps: [{ name: 'cron:a', status: 'skipped' }, { name: 'cron:b', status: 'skipped' }],
    });
    expect(work).not.toHaveBeenCalled();
  });

  it('takes the word of a job that plans its own reruns on whether it is tried again', async () => {
    const failure = { reason: 'Unexpected format', retryable: false };
    const early = (retriesToday: boolean) => job({
      retry: SELF_MANAGED, work: async () => ({ outcome: 'failed', workDone: true, failure, retriesToday, body: { status: 'x' } }),
    })(cronRequest(ROUTE));
    await early(true);
    expect(alertJobStopped).not.toHaveBeenCalled();
    await early(false);
    expect(alertJobStopped).toHaveBeenCalledOnce();
  });

  it('still runs the job and records its end when the start cannot be written', async () => {
    silenceConsolePrefixes('error', ['[cron:test] job start record failed']);
    jobRuns.startJobRun.mockRejectedValue(new Error('no database'));
    expect((await job()(cronRequest(ROUTE))).status).toBe(200);
    expect(jobRuns.finishJobRun).toHaveBeenCalledOnce();
  });
});
