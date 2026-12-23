import { afterEach, expect, test, vi } from 'vitest';

const afterMock = vi.hoisted(() => vi.fn());
vi.mock('next/server', () => ({ after: afterMock }));
const logUsageEvent = vi.hoisted(() => vi.fn());
vi.mock('@/data/telemetry/log', () => ({ logUsageEvent }));

import { onRequestError, register } from '@/instrumentation';
import { deferWork, setWorkDeferrer } from '@/lib/deferred-work';
import { setFailureSink } from '@/lib/failure-report';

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

test('stores an unhandled error under its route pattern, without the request, and only on the server', async () => {
  const request = { path: '/maps/secret-id?token=x', method: 'GET', headers: { cookie: 'secret' } };
  const context = {
    routerKind: 'App Router', routePath: '/maps/[id]', routeType: 'render', revalidateReason: undefined,
  } as const;
  const failure = Object.assign(new Error('select secret'), { name: 'PostgresError', code: '42P01' });

  await register();
  await onRequestError(failure, request, context);
  expect(logUsageEvent).not.toHaveBeenCalled();

  vi.stubEnv('NEXT_RUNTIME', 'nodejs');
  afterMock.mockImplementation(() => { throw new Error('`after` was called outside a request scope.'); });
  logUsageEvent.mockResolvedValue(undefined);
  await register();
  await onRequestError(failure, request, context);

  expect(logUsageEvent).toHaveBeenCalledExactlyOnceWith({
    action: 'feature_failure',
    metadata: expect.objectContaining({
      scope: '/maps/[id]', step: 'unhandled render error', service: 'database', errorClass: '42P01', reason: 'Database error 42P01',
    }),
  });
  expect(JSON.stringify(logUsageEvent.mock.calls)).not.toContain('secret');
});
