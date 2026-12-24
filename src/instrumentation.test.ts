import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, test, vi } from 'vitest';

const afterMock = vi.hoisted(() => vi.fn());
vi.mock('next/server', () => ({ after: afterMock }));
const logUsageEvent = vi.hoisted(() => vi.fn());
vi.mock('@/data/telemetry/log', () => ({ logUsageEvent }));

import { register } from '@/instrumentation';
import { deferWork, setWorkDeferrer } from '@/lib/deferred-work';
import { recordFailure, setFailureSink } from '@/lib/failure-report';
import { configureNeonColdStartMetricSink, withColdStartRetry } from '@/lib/neon-cold-start-retry';

afterEach(() => {
  setWorkDeferrer(null);
  setFailureSink(null);
  configureNeonColdStartMetricSink(null);
  vi.useRealTimers();
  vi.restoreAllMocks();
  logUsageEvent.mockReset();
  afterMock.mockReset();
  vi.unstubAllEnvs();
});

test('register installs a deferrer that hands work to after() in a request and runs it now outside one', async () => {
  vi.stubEnv('NEXT_RUNTIME', 'nodejs');
  await register();
  const deferred = vi.fn(async () => {});

  await deferWork(deferred);

  expect(afterMock).toHaveBeenCalledWith(deferred);
  expect(deferred).not.toHaveBeenCalled();

  afterMock.mockReset();
  afterMock.mockImplementation(() => {
    throw new Error('`after` was called outside a request scope.');
  });
  const immediate = vi.fn(async () => {});

  await deferWork(immediate);

  expect(immediate).toHaveBeenCalledOnce();
});

test('register installs the store for job failures', async () => {
  vi.stubEnv('NEXT_RUNTIME', 'nodejs');
  afterMock.mockImplementation(() => { throw new Error('`after` was called outside a request scope.'); });
  logUsageEvent.mockResolvedValue(undefined);
  await register();
  await recordFailure('cron:prices', 'run', Object.assign(new Error('select secret'), { name: 'PostgresError', code: '42P01' }));
  expect(logUsageEvent).toHaveBeenCalledExactlyOnceWith({
    action: 'job_failure',
    timestamp: expect.any(Date),
    metadata: expect.objectContaining({
      scope: 'cron:prices', step: 'run', service: 'database', errorClass: '42P01', reason: 'Database error 42P01',
    }),
  });
  expect(JSON.stringify(logUsageEvent.mock.calls)).not.toContain('secret');
});

test('register spells out the runtime check, which a deployed server cannot look up', () => {
  const source = readFileSync(new URL('./instrumentation.ts', import.meta.url), 'utf8');
  expect(source).toContain("if (process.env.NEXT_RUNTIME === 'nodejs') {");
});

describe('the count of cold-start retries', () => {
  const coldStart = Object.assign(new Error('Connection terminated'), { name: 'NeonDbError', code: '08006' });

  /** A read that fails this many times first, answered after its backoff and the second it gives the count. */
  async function readAfter(failures: number, backoffMs: number) {
    vi.stubEnv('NEXT_RUNTIME', 'nodejs');
    vi.useFakeTimers();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    await register();
    const read = vi.fn().mockResolvedValue('rows');
    for (let i = 0; i < failures; i++) read.mockRejectedValueOnce(coldStart);
    const settled = vi.fn();
    void Promise.allSettled([withColdStartRetry(read)]).then(([result]) => settled(result));
    await vi.advanceTimersByTimeAsync(backoffMs + 1_000);
    return settled;
  }

  const recovered = { status: 'fulfilled', value: 'rows' };
  const gaveUp = { status: 'rejected', reason: coldStart };

  test.each([
    ['a recovered read', 1, 500, recovered, 'stored'],
    ['a recovered read', 1, 500, recovered, 'refused'],
    ['a read that gave up', 4, 3_500, gaveUp, 'stored'],
    ['a read that gave up', 4, 3_500, gaveUp, 'refused'],
  ])('%s (%i failed, %ims backoff) answers in time, and its request holds the one write until it is settled', async (_read, failures, backoffMs, answer, end) => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    const insert = Promise.withResolvers<void>();
    logUsageEvent.mockReturnValue(insert.promise);
    const settled = await readAfter(failures, backoffMs);
    expect(settled).toHaveBeenCalledExactlyOnceWith(answer);

    // Next holds a promise apart from its queued callbacks, whose cache expiries wait for each other.
    expect(afterMock).toHaveBeenCalledExactlyOnceWith(expect.any(Promise));
    const held = vi.fn();
    const task = (afterMock.mock.calls[0]![0] as Promise<void>).then(held);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(held).not.toHaveBeenCalled();
    if (end === 'stored') insert.resolve();
    else insert.reject(new Error('database is down'));
    await task;

    expect(logged).toHaveBeenCalledTimes(end === 'stored' ? 0 : 1);
    expect(settled).toHaveBeenCalledOnce();
    expect(logUsageEvent).toHaveBeenCalledExactlyOnceWith({
      action: 'neon_cold_start_retry', metadata: expect.objectContaining({ attempts: failures === 1 ? 2 : 4 }),
    });
  });

  test('is still written once outside a request, where nothing can hold it', async () => {
    afterMock.mockImplementation(() => { throw new Error('`after` was called outside a request scope.'); });
    logUsageEvent.mockResolvedValue(undefined);
    const settled = await readAfter(1, 500);
    expect(settled).toHaveBeenCalledExactlyOnceWith(recovered);
    expect(logUsageEvent).toHaveBeenCalledOnce();
  });
});
