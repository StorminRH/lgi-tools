import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { DateRange } from '@/data/telemetry/types';
import { silenceConsolePrefixes } from '@/lib/__tests__/console-tags';

const m = vi.hoisted(() => ({
  lastCronRuns: vi.fn(),
  cronOutcomes: vi.fn(),
  lastSyncedAt: vi.fn(),
  outcomeStats: vi.fn(),
  latency: vi.fn(),
  jobRuns: vi.fn(),
  convexRuns: vi.fn(),
  sde: vi.fn(),
}));

vi.mock('next/navigation', () => ({ unstable_rethrow: () => undefined }));
vi.mock('./shared-reads', () => ({
  getLastCronRunsShared: m.lastCronRuns,
  getCronOutcomesShared: m.cronOutcomes,
  getLastSyncedAtShared: m.lastSyncedAt,
  getCapabilityOutcomeStatsShared: m.outcomeStats,
  getCapabilityLatencyShared: m.latency,
  readJobRunsShared: m.jobRuns,
  readConvexJobRunsShared: m.convexRuns,
  getSdeOperationsShared: m.sde,
}));

import { SECTION_LOAD_FAILED } from './load-section';
import { loadCronSignals, loadSliReads } from './load-signals';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  for (const fn of Object.values(m)) fn.mockReset();
});

beforeEach(() => {
  m.jobRuns.mockResolvedValue(new Map());
  m.convexRuns.mockResolvedValue([]);
  m.sde.mockResolvedValue({ startedAt: null });
});

const RANGE: DateRange = { from: new Date('2026-09-20T00:00:00Z'), to: new Date('2026-09-27T00:00:00Z') };
const PRICE_RUNS = [{ outcome: 'refreshed', count: 7, avgDurationMs: 900 }];
const GSC_RUNS = [{ outcome: 'synced', count: 1, avgDurationMs: 4_000 }];
const SYNCED_AT = new Date('2026-09-26T06:00:00Z');

test('reads the Search Console sync time only when Search Console is configured', async () => {
  m.lastCronRuns.mockResolvedValue([]);
  const outcomes = { cron_prices: PRICE_RUNS, cron_gsc: GSC_RUNS };
  m.cronOutcomes.mockResolvedValue(outcomes);
  m.lastSyncedAt.mockResolvedValue(SYNCED_AT);
  vi.stubEnv('GSC_SITE_URL', '');

  const unconfigured = await loadCronSignals(RANGE);

  expect(m.cronOutcomes).toHaveBeenCalledWith(RANGE);
  expect(m.lastSyncedAt).not.toHaveBeenCalled();
  expect(unconfigured).toEqual({
    lastRuns: [],
    outcomes,
    records: new Map(),
    gscConfigured: false,
    gscLastSyncedAt: null,
  });

  vi.stubEnv('GSC_SERVICE_ACCOUNT_JSON', '{}');
  vi.stubEnv('GSC_SITE_URL', 'sc-domain:lgi.tools');

  const configured = await loadCronSignals(RANGE);

  expect(m.lastSyncedAt).toHaveBeenCalledTimes(1);
  expect(configured).toMatchObject({ gscConfigured: true, gscLastSyncedAt: SYNCED_AT });
});

test('fails the cron bundle as a whole when one read fails, for its section to catch', async () => {
  m.lastCronRuns.mockResolvedValue([]);
  m.cronOutcomes.mockRejectedValue(new Error('db down'));
  vi.stubEnv('GSC_SITE_URL', '');

  await expect(loadCronSignals(RANGE)).rejects.toThrow('db down');
});

test('marks only the capability read that failed', async () => {
  const error = silenceConsolePrefixes('error', ['[admin] capability-latency section unavailable']);
  m.outcomeStats.mockResolvedValue([]);
  m.latency.mockRejectedValue(new Error('offline'));

  expect(await loadSliReads(RANGE)).toEqual({ outcomes: [], latency: SECTION_LOAD_FAILED });
  expect(m.outcomeStats).toHaveBeenCalledWith(RANGE);
  expect(error).toHaveBeenCalledWith('[admin] capability-latency section unavailable', expect.any(Error));
});

test("collects each job's own record, and leaves out only those whose read fails", async () => {
  vi.stubEnv('GSC_SITE_URL', '');
  m.lastCronRuns.mockResolvedValue([]);
  m.cronOutcomes.mockResolvedValue({});
  const startedAt = new Date('2026-09-26T12:00:00Z');
  const run = { trigger: 'primary', result: 'retryable', reason: 'A request timed out', attempts: 1, startedAt };
  m.jobRuns.mockResolvedValue(new Map([['cron:prices', { job: 'cron:prices', ...run }], ['cron:retired', { job: 'cron:retired', ...run }]]));
  m.sde.mockResolvedValue({
    startedAt: '2026-09-26T11:30:00.000Z', retryState: 'Exhausted', attempts: 5,
    lastCheck: { startedAt: '2026-09-26T11:30:00.000Z', result: 'retryable', reason: 'Download timed out' },
    nextOpportunity: '2026-09-27T11:30:00.000Z',
  });

  const { records } = await loadCronSignals(RANGE);
  expect([...records.keys()]).toEqual(['cron:prices', 'cron:sde']);
  expect(records.get('cron:prices')).toMatchObject({ reason: 'A request timed out', attempts: 1, startedAt });
  expect(records.get('cron:sde')).toMatchObject({ state: 'Exhausted', reason: 'Download timed out', attempts: 5 });

  silenceConsolePrefixes('error', ['[admin] admin-signals.job-records section unavailable', '[admin] admin-signals.sde-record section unavailable']);
  m.sde.mockRejectedValue(new Error('offline'));
  expect([...(await loadCronSignals(RANGE)).records.keys()]).toEqual(['cron:prices']);

  m.jobRuns.mockRejectedValue(new Error('relation "job_runs" does not exist'));
  const withoutRecords = await loadCronSignals(RANGE);
  expect(withoutRecords).toMatchObject({ lastRuns: [], outcomes: {} });
  expect(withoutRecords.records.size).toBe(0);
});
