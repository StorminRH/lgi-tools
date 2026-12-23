import { readFileSync } from 'node:fs';
import { afterEach, expect, test, vi } from 'vitest';

const afterMock = vi.hoisted(() => vi.fn());
vi.mock('next/server', () => ({ after: afterMock }));
const logUsageEvent = vi.hoisted(() => vi.fn());
vi.mock('@/data/telemetry/log', () => ({ logUsageEvent }));

import { register } from '@/instrumentation';
import { deferWork, setWorkDeferrer } from '@/lib/deferred-work';
import { recordFailure, setFailureSink } from '@/lib/failure-report';

afterEach(() => {
  setWorkDeferrer(null);
  setFailureSink(null);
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
