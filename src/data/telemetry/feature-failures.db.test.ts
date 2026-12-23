import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createDbTestHarness } from '@/db/__tests__/support/db-test-harness';
import type { FailureReport } from '@/lib/failure-report';
import { createFailureSink, getFeatureFailures } from './feature-failures';
import { usageLogs } from './schema';

const harness = await createDbTestHarness({
  schema: 'test_feature_failures',
  tables: ['usage_logs'],
  steerDbProxy: true,
});

const NOW = new Date('2033-05-10T18:00:00Z');
const RANGE = { from: new Date('2033-05-10T00:00:00Z'), to: new Date('2033-05-11T00:00:00Z') };
const REPORT: FailureReport = {
  scope: 'cron:prices', step: 'run', service: 'esi.evetech.net', errorClass: 'TimeoutError',
  reason: 'A request timed out', retryable: true, attempts: 2,
};

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: NOW });
  await harness.db.delete(usageLogs);
});

afterEach(() => {
  vi.useRealTimers();
});

const stored = async () => (await harness.db.select().from(usageLogs)).map((row) => row.metadata);

it('stores a failure once a minute and counts the repeats on the next row', async () => {
  const sink = createFailureSink();
  await sink(REPORT);
  await sink(REPORT);
  await sink({ ...REPORT, attempts: 3 });
  expect(await stored()).toEqual([{ ...REPORT, count: 1, appVersion: expect.any(String) }]);

  vi.setSystemTime(NOW.getTime() + 60_000);
  await sink(REPORT);
  await sink({ ...REPORT, step: 'other' });
  expect((await stored()).map((metadata) => (metadata as { count: number }).count).sort()).toEqual([1, 1, 3]);
});

it('groups the failures in a range by what failed and why, latest first', async () => {
  const row = (hour: number, changes: object = {}, action = 'feature_failure' as const) => ({
    action, timestamp: new Date(RANGE.from.getTime() + hour * 3_600_000), metadata: { ...REPORT, count: 1, ...changes },
  });
  await harness.db.insert(usageLogs).values([
    row(1), row(5, { count: 4, attempts: 3 }),
    row(9, { scope: 'station-names', service: null, reason: 'Database error 42P01' }),
    row(-1), row(24),
    { ...row(6), action: 'cron_prices' },
  ]);
  const { scope, step, service, errorClass, reason } = REPORT;
  expect(await getFeatureFailures(RANGE)).toEqual([
    { scope: 'station-names', step, service: null, errorClass, reason: 'Database error 42P01', count: 1, lastSeen: new Date('2033-05-10T09:00:00Z') },
    { scope, step, service, errorClass, reason, count: 5, lastSeen: new Date('2033-05-10T05:00:00Z') },
  ]);
});
