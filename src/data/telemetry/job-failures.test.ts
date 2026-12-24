import { expect, it, onTestFinished, vi } from 'vitest';
import { silenceConsolePrefixes } from '@/lib/__tests__/console-tags';

const logUsageEvent = vi.hoisted(() => vi.fn());
vi.mock('./log', () => ({ logUsageEvent }));
vi.mock('@/db', () => ({ db: {} }));
vi.mock('next/server', () => ({ after: () => { throw new Error('outside a request scope'); } }));

import { createFailureSink } from './job-failures';

it('still stores a new failure when its earlier repeats cannot be written', async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2033-05-10T18:00:00Z') });
  onTestFinished(() => { vi.useRealTimers(); });
  silenceConsolePrefixes('error', ['[failure-report] write failed']);
  const report = {
    scope: 'cron:prices', step: 'run', service: null, errorClass: 'TimeoutError',
    reason: 'A request timed out', retryable: true, attempts: 1,
  };
  const sink = createFailureSink();
  await sink(report);
  await sink(report);
  vi.setSystemTime(new Date('2033-05-10T18:02:00Z'));
  logUsageEvent.mockReset().mockRejectedValueOnce(new Error('offline'));
  await sink({ ...report, attempts: 2 });
  expect(logUsageEvent).toHaveBeenCalledTimes(2);
  expect(logUsageEvent).toHaveBeenLastCalledWith(expect.objectContaining({
    timestamp: new Date('2033-05-10T18:02:00Z'), metadata: expect.objectContaining({ attempts: 2, count: 1 }),
  }));
});
