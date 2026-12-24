import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDbTestHarness } from '@/db/__tests__/support/db-test-harness';
import type { FailureReport } from '@/lib/failure-report';
import { createFailureSink, getJobFailures } from './job-failures';
import { usageLogs } from './schema';

const harness = await createDbTestHarness({
  schema: 'test_job_failures',
  tables: ['usage_logs'],
  steerDbProxy: true,
});

const NOW = new Date('2033-05-10T18:00:00Z');
const RANGE = { from: new Date('2033-05-10T00:00:00Z'), to: new Date('2033-05-11T00:00:00Z') };
const REPORT: FailureReport = {
  scope: 'cron:prices', step: 'run', service: 'esi.evetech.net', errorClass: 'TimeoutError',
  reason: 'A request timed out', retryable: true, attempts: 2,
};

describe.skipIf(!harness.reachable)('stored job failures (real Postgres)', () => {
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: NOW });
    await harness.db.delete(usageLogs);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  const stored = async () => (await harness.db.select().from(usageLogs)).map((row) => row.metadata);

  it('stores a failure once a minute, then its repeats at the time of the last one', async () => {
    const sink = createFailureSink();
    await sink(REPORT);
    vi.setSystemTime(NOW.getTime() + 1_000);
    await sink(REPORT);
    vi.setSystemTime(NOW.getTime() + 30_000);
    await sink({ ...REPORT, attempts: 3 });
    expect(await stored()).toEqual([{ ...REPORT, count: 1, appVersion: expect.any(String) }]);

    // The next one is a day later. The repeats still belong to the day they happened.
    vi.setSystemTime(NOW.getTime() + 24 * 3_600_000);
    await sink({ ...REPORT, attempts: 1 });
    const rows = await harness.db.select().from(usageLogs).orderBy(usageLogs.timestamp);
    const appVersion = expect.any(String);
    expect(rows.map(({ timestamp, metadata }) => [timestamp?.getTime(), metadata])).toEqual([
      [NOW.getTime(), { ...REPORT, count: 1, appVersion }],
      [NOW.getTime() + 30_000, { ...REPORT, attempts: 3, count: 2, appVersion }],
      [NOW.getTime() + 24 * 3_600_000, { ...REPORT, attempts: 1, count: 1, appVersion }],
    ]);
  });

  it('counts two hosts, steps or kinds of error apart', async () => {
    const sink = createFailureSink();
    for (const change of [{}, { service: 'anoik.is' }, { step: 'other' }, { errorClass: 'ECONNRESET' }]) await sink({ ...REPORT, ...change });
    expect(await stored()).toHaveLength(4);
  });

  it("keeps a quiet job's failure however many another job has", async () => {
    const at = (seconds: number) => new Date(RANGE.from.getTime() + seconds * 1_000);
    await harness.db.insert(usageLogs).values([
      { action: 'job_failure', timestamp: at(0), metadata: { ...REPORT, scope: 'cron:gsc', count: 1 } },
      ...Array.from({ length: 120 }, (_, index) => ({
        action: 'job_failure' as const, timestamp: at(index + 1), metadata: { ...REPORT, step: `step ${index}`, count: 1 },
      })),
    ]);
    const failures = await getJobFailures(RANGE);
    expect(failures.filter(({ scope }) => scope === 'cron:gsc')).toHaveLength(1);
    expect(failures[0]).toMatchObject({ scope: 'cron:prices', step: 'step 119' });
    expect(failures).toHaveLength(26);
  });

  it('groups the failures in a range by what failed and why, latest first', async () => {
    const row = (hour: number, changes: object = {}, action = 'job_failure' as const) => ({
      action, timestamp: new Date(RANGE.from.getTime() + hour * 3_600_000), metadata: { ...REPORT, count: 1, ...changes },
    });
    await harness.db.insert(usageLogs).values([
      row(1), row(5, { count: 4, attempts: 3 }),
      row(9, { scope: 'station-names', service: null, reason: 'Database error 42P01' }),
      row(-1), row(24),
      { ...row(6), action: 'cron_prices' },
    ]);
    const { scope, step, service, errorClass, reason } = REPORT;
    expect(await getJobFailures(RANGE)).toEqual([
      { scope: 'station-names', step, service: null, errorClass, reason: 'Database error 42P01', count: 1, lastSeen: new Date('2033-05-10T09:00:00Z') },
      { scope, step, service, errorClass, reason, count: 5, lastSeen: new Date('2033-05-10T05:00:00Z') },
    ]);
  });
});
