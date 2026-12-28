import { expect, test } from 'vitest';
import { CONVEX_JOBS } from '@/data/job-runs/convex-jobs';
import { DAILY_JOBS } from '@/config/daily-jobs';
import type { JobRecord } from '@/data/job-runs/records';
import type { CronLastRun, UsageAction } from '@/data/telemetry/types';
import { healthyCrons } from './__tests__/healthy-crons';
import {
  deriveAttention,
  deriveBudgetStatus,
  deriveSliSignals,
  deriveStatusGroups,
  mapLoaded,
  sliLevel,
  type AdminSignals,
  type CronSignals,
  withJobRecord,
  deriveConvexJobStatus,
  deriveJobStatus,
} from './signals';
import { SECTION_LOAD_FAILED } from './load-section';

const NOW = new Date('2026-09-26T12:00:00Z');
const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 3_600_000);

const HEALTHY = healthyCrons(NOW);
const job = (name: string) => DAILY_JOBS.find((entry) => entry.name === name)!;
/** The healthy jobs with one job's latest run replaced, or removed. */
const withLastRun = (action: UsageAction, run: Omit<CronLastRun, 'action'> | null): CronSignals => ({
  ...HEALTHY,
  lastRuns: HEALTHY.lastRuns.flatMap((last) => (last.action !== action ? [last] : run ? [{ action, ...run }] : [])),
});

function signals(overrides: Partial<AdminSignals> = {}): AdminSignals {
  return {
    now: NOW,
    crons: HEALTHY,
    convexJobs: [],
    budget: { effectiveRemaining: 87, selfCount: 2, echo: 90, source: 'shared' },
    fallback: { esi: 100, fallback: 0, perDay: [] },
    budgetExhaustions: 0,
    sli: { readSuccess: 0.999, mutationSuccess: 1, latencyP95: 420, esiSuccess: 0.99 },
    statics: null,
    releases: [
      { date: '2026-09-20', label: 'v4.1.2' },
      { date: '2026-09-24', label: 'v4.1.3' },
    ],
    ...overrides,
  };
}

const attention = (s: AdminSignals) => deriveAttention(s, deriveStatusGroups(s));
const line = (s: AdminSignals, id: string) =>
  deriveStatusGroups(s).flatMap((group) => group.lines).find((l) => l.id === id)!;

test('deriveSliSignals derives every headline from the two capability reads, marking only the lines whose read failed', () => {
  const outcome = (operation: string, outcome: string, count: number, esi = false) => ({
    operation, outcome, esi, feature: null, code: null, errorClass: null, day: null, count, lastSeen: NOW,
    esiCalls: 0, esiErrors: 0, lastEsiError: null,
  });
  const outcomes = [
    outcome('read-owned-assets', 'succeeded', 3, true),
    outcome('read-owned-assets', 'rate_limited', 1, true),
    outcome('save-preferences', 'succeeded', 1),
    outcome('save-preferences', 'validation', 5),
  ];
  expect(deriveSliSignals({ outcomes, latency: { p95: 420, slowest: [] } })).toEqual({
    readSuccess: 0.75,
    mutationSuccess: 1,
    latencyP95: 420,
    esiSuccess: 0.75,
  });

  expect(deriveSliSignals({ outcomes: SECTION_LOAD_FAILED, latency: { p95: null, slowest: [] } })).toEqual({
    readSuccess: SECTION_LOAD_FAILED,
    mutationSuccess: SECTION_LOAD_FAILED,
    latencyP95: null,
    esiSuccess: SECTION_LOAD_FAILED,
  });
  expect(deriveSliSignals({ outcomes: [], latency: SECTION_LOAD_FAILED })).toEqual({
    readSuccess: null,
    mutationSuccess: null,
    latencyP95: SECTION_LOAD_FAILED,
    esiSuccess: null,
  });
  expect(mapLoaded(2, (value) => value * 2)).toBe(4);
});

test('sliLevel grades each signal against its own target, latency as a ceiling, and is neutral without data', () => {
  expect(sliLevel('readSuccess', 0.995)).toBe('green');
  expect(sliLevel('readSuccess', 0.97)).toBe('amber');
  expect(sliLevel('readSuccess', 0.9)).toBe('red');
  expect(sliLevel('esiSuccess', 0.9)).toBe('amber');
  expect(sliLevel('latencyP95', 800)).toBe('green');
  expect(sliLevel('latencyP95', 2000)).toBe('amber');
  expect(sliLevel('latencyP95', 4000)).toBe('red');
  expect(sliLevel('mutationSuccess', null)).toBe('neutral');
  expect(sliLevel('mutationSuccess', Number.NaN)).toBe('neutral');
});

test('deriveBudgetStatus fails closed without a scoreboard, flags a budget below the dispatch floor, and is green from the floor up', () => {
  expect(deriveBudgetStatus(null)).toEqual({
    level: 'red',
    value: 'unavailable',
    note: 'scoreboard unavailable · dispatch paused',
  });
  expect(deriveBudgetStatus({ effectiveRemaining: 5, selfCount: 0, echo: 5, source: 'shared' }))
    .toEqual({ level: 'red', value: '5 left', note: 'floor 20 · dispatch paused' });
  expect(deriveBudgetStatus({ effectiveRemaining: 20, selfCount: 0, echo: null, source: 'shared' }))
    .toEqual({ level: 'green', value: '20 left', note: 'floor 20 · live' });
  expect(deriveBudgetStatus({ effectiveRemaining: 1_087, selfCount: 0, echo: null, source: 'shared' }).value)
    .toBe('1,087 left');
});

test('deriveJobStatus derives each scheduled job from its latest run', () => {
  for (const entry of DAILY_JOBS) {
    expect(deriveJobStatus(HEALTHY, entry, NOW).level, entry.name).toBe(entry.name === 'cron:gsc' ? 'neutral' : 'green');
  }
  expect(deriveStatusGroups(signals())[2]!.lines[0]).toMatchObject({
    value: 'healthy',
    note: 'last run 3h ago',
  });
  const partial = withLastRun('cron_housekeeping', { timestamp: hoursAgo(2), outcome: 'partial' });
  expect(deriveJobStatus(partial, job('cron:housekeeping'), NOW).level).toBe('red');
});

test('deriveJobStatus gives a weekly job a week before it is late', () => {
  const fourDays = { timestamp: hoursAgo(96), outcome: 'unchanged' };
  expect(deriveJobStatus(withLastRun('cron_wh_statics', fourDays), job('cron:wh-statics'), NOW).level).toBe('green');
  const daily = { timestamp: hoursAgo(96), outcome: 'purged' };
  expect(deriveJobStatus(withLastRun('cron_map_purge', daily), job('cron:purge-maps'), NOW).value).toBe('stale');
});

test("deriveJobStatus says why a job's latest run failed, and leaves a disconnected Search Console alone", () => {
  const record: JobRecord = {
    state: 'Exhausted', reason: 'A request timed out', attempts: 3, startedAt: hoursAgo(1), next: hoursAgo(-20),
  };
  const crons: CronSignals = { ...HEALTHY, records: new Map([['cron:prices', record], ['cron:gsc', record]]) };
  expect(deriveJobStatus(crons, job('cron:prices'), NOW)).toEqual({
    level: 'red', value: 'failing', note: 'A request timed out · 3 attempts · 1h ago',
  });
  expect(deriveJobStatus(crons, job('cron:gsc'), NOW).value).toBe('not connected');
  expect(deriveJobStatus({ ...crons, gscConfigured: true }, job('cron:gsc'), NOW).value).toBe('failing');
});

test('deriveStatusGroups reports a healthy budget and lists only the scheduled tasks under jobs', () => {
  const groups = deriveStatusGroups(signals());
  expect(groups[1]!.lines[0]).toMatchObject({ label: 'Error budget', value: '87 left', level: 'green' });
  expect(groups[1]!.lines.map((line) => line.id)).toEqual(['budget', 'esiSuccess', 'price-source']);
  expect(groups[2]!.lines.map((line) => line.id)).toEqual([
    'cron-prices', 'cron-sde', 'cron-gsc', 'cron-net-worth',
    'cron-industry-indices', 'cron-wh-statics', 'cron-purge-maps', 'cron-housekeeping',
    'convex-sync-engine-retention', 'convex-map-chain-purge', 'convex-map-signature-purge', 'convex-map-ceiling-collapse',
  ]);
});

test('deriveAttention is empty when every system is healthy', () => {
  expect(attention(signals())).toEqual([]);
});

test('deriveAttention asks for a statics review with a link to the review page', () => {
  const items = attention(signals({ statics: { feedVersion: '42', totalDifferences: 1234 } }));
  expect(items).toEqual([
    expect.objectContaining({
      id: 'statics',
      level: 'amber',
      action: expect.objectContaining({ href: '/admin/statics' }),
    }),
  ]);
  expect(items[0]!.detail).toContain('1,234');
});

test('deriveAttention routes each unhealthy status line to its page, red first', () => {
  const items = attention(
    signals({
      budget: null,
      budgetExhaustions: 2,
      fallback: { esi: 90, fallback: 10, perDay: [] },
      sli: { readSuccess: 0.97, mutationSuccess: 1, latencyP95: 420, esiSuccess: 0.99 },
      crons: withLastRun('cron_prices', null),
    }),
  );
  expect(items.map((i) => [i.id, i.level, i.action.href])).toEqual([
    ['budget', 'red', '/admin/esi'],
    ['cron-prices', 'red', '/admin/health#scheduled'],
    ['readSuccess', 'amber', '/admin/health'],
  ]);
});

test('deriveAttention keeps informational amber off the list', () => {
  const recovered = signals({
    crons: {
      ...HEALTHY,
      outcomes: {
        ...HEALTHY.outcomes,
        cron_prices: [
          { outcome: 'refreshed', count: 29, avgDurationMs: 900 },
          { outcome: 'failed', count: 1, avgDurationMs: 900 },
        ],
      },
    },
    fallback: { esi: 95, fallback: 5, perDay: [] },
  });
  const lines = deriveStatusGroups(recovered).flatMap((group) => group.lines);
  expect(lines.filter((line) => line.level === 'amber').map((line) => line.id)).toEqual([
    'price-source',
    'cron-prices',
  ]);
  // The recovered cron stays quiet because its status says so, not because of its wording.
  expect(lines.find((line) => line.id === 'cron-prices')).toMatchObject({
    value: 'recovered',
    note: '1 failed run this period, latest healthy 3h ago',
    quiet: true,
  });
  expect(attention(recovered)).toEqual([]);
});

test('deriveAttention raises a majority price-source fallback', () => {
  const items = attention(signals({ fallback: { esi: 20, fallback: 80, perDay: [] } }));
  expect(items.map((i) => [i.id, i.level])).toEqual([['price-source', 'red']]);
});

test('the release line shows the newest changelog release and its age, or none', () => {
  expect(line(signals(), 'release')).toMatchObject({
    value: 'v4.1.3',
    note: '2026-09-24 · 2d ago',
    level: 'neutral',
  });
  expect(line(signals({ releases: [{ date: '2026-09-26', label: 'v5' }] }), 'release').note).toBe(
    '2026-09-26 · today',
  );
  expect(line(signals({ releases: [] }), 'release')).toEqual({
    id: 'release',
    label: 'Latest release',
    value: 'none',
    level: 'neutral',
  });
});

test('a source that failed to load marks only its own lines unavailable, as does one failed latency reading', () => {
  const failed = signals({ crons: SECTION_LOAD_FAILED, statics: SECTION_LOAD_FAILED });
  const byId = new Map(deriveStatusGroups(failed).flatMap((group) => group.lines.map((l) => [l.id, l])));
  for (const id of ['cron-prices', 'cron-sde', 'cron-gsc', 'cron-housekeeping']) {
    expect(byId.get(id)).toEqual({ id, label: expect.any(String), value: 'unavailable', level: 'neutral' });
  }
  expect(byId.get('readSuccess')).toMatchObject({ value: '99.9%', level: 'green' });
  expect(byId.get('budget')).toMatchObject({ value: '87 left', level: 'green' });

  const latencyFailed = signals({ sli: {
    readSuccess: 1, mutationSuccess: 1, latencyP95: SECTION_LOAD_FAILED, esiSuccess: 0.99,
  } });
  expect(line(latencyFailed, 'latencyP95').value).toBe('unavailable');
  expect(line(latencyFailed, 'readSuccess').value).toBe('100.0%');
  expect(line(latencyFailed, 'esiSuccess').value).toBe('99.0%');
});

test('a failed source raises one attention item per page, linked to it, even when both of its reads fail', () => {
  const failed = signals({ crons: SECTION_LOAD_FAILED, statics: SECTION_LOAD_FAILED });
  expect(attention(failed).map((i) => [i.id, i.level, i.action.href])).toEqual([
    ['unavailable:/admin/health#scheduled', 'amber', '/admin/health#scheduled'],
    ['unavailable:/admin/statics', 'amber', '/admin/statics'],
  ]);

  const esiFailed = signals({ fallback: SECTION_LOAD_FAILED, budgetExhaustions: SECTION_LOAD_FAILED });
  expect(attention(esiFailed).map((i) => i.action.href)).toEqual(['/admin/esi']);
});

test('a missed update shows its next opportunity instead of the previous day’s result', () => {
  const missed: JobRecord = {
    state: 'Missed', reason: null, attempts: 1, startedAt: hoursAgo(24), next: new Date('2026-09-26T13:15:00Z'),
  };
  const crons = withLastRun('cron_prices', { outcome: 'refreshed', timestamp: missed.startedAt });
  const records = new Map([['cron:prices', missed]] as const);
  expect(deriveJobStatus({ ...crons, records }, job('cron:prices'), NOW)).toEqual({
    level: 'amber', value: 'missed', note: 'next run 2026-09-26 13:15 UTC',
  });
  const previous = { ...missed, reason: 'A request timed out', attempts: 4 };
  expect(withJobRecord({ level: 'red', value: 'stale' }, previous, NOW)).toEqual({
    level: 'red', value: 'missed', note: 'next run 2026-09-26 13:15 UTC',
  });
});

test('withJobRecord explains a failed latest run and says whether it will be tried again', () => {
  const status = { level: 'green', value: 'healthy', note: 'last run 2h ago' } as const;
  const record = {
    state: 'Retry pending', reason: 'A request timed out', attempts: 2,
    startedAt: hoursAgo(1), next: new Date('2026-12-23T13:15:00Z'),
  } as const;
  const described = (changes: Partial<JobRecord>) => withJobRecord(status, { ...record, ...changes }, NOW);

  expect(withJobRecord(status, null, NOW)).toBe(status);
  expect(described({ state: 'Complete', reason: null })).toBe(status);
  expect(described({ state: 'Running', reason: null })).toEqual({ level: 'neutral', value: 'running', note: 'started 1h ago' });
  expect(described({})).toEqual({
    level: 'amber', value: 'retrying', note: 'A request timed out · 2 attempts · next try 2026-12-23 13:15 UTC',
  });
  // Tomorrow's run is not a retry, so a failure still showing as Scheduled is not retrying.
  for (const state of ['Exhausted', 'Needs attention', 'Scheduled'] as const) {
    expect(described({ state })).toEqual({
      level: 'red', value: 'failing', note: 'A request timed out · 2 attempts · 1h ago',
    });
  }
  expect(described({ attempts: 0, reason: 'Waiting for cron:prices' }).note).toBe('Waiting for cron:prices · next try 2026-12-23 13:15 UTC');
});

test("deriveConvexJobStatus reads a Convex job's latest run, and the overview lists it with the other jobs", () => {
  const collapse = CONVEX_JOBS.find(({ everyHours }) => everyHours === 1)!;
  const run = (hours: number, over: { failedAttempts?: number; reason?: string; retryAt?: number } = {}) => ({
    job: collapse.name, startedAt: hoursAgo(hours).getTime(), failedAttempts: 0, reason: null, retryAt: null, ...over,
  });
  const failed = { failedAttempts: 2, reason: 'A request timed out' };
  const statusOf = (runs: Parameters<typeof deriveConvexJobStatus>[0]) => deriveConvexJobStatus(runs, collapse, NOW);
  expect(statusOf([])).toEqual({ level: 'neutral', value: 'no runs yet' });
  expect(statusOf([run(0.5)])).toMatchObject({ level: 'green', value: 'healthy' });
  expect(statusOf([run(30)])).toMatchObject({ level: 'red', value: 'stale' });
  expect(statusOf([run(0.1, { ...failed, retryAt: NOW.getTime() + 60_000 })])).toMatchObject({ level: 'amber', value: 'retrying' });
  expect(statusOf([run(1, failed)])).toEqual({
    level: 'red', value: 'failing', note: 'A request timed out · 2 attempts · 1h ago',
  });
  // A retry Convex lost: hours past its time, the job is stale and not about to run.
  expect(statusOf([run(5.1, { ...failed, retryAt: hoursAgo(5).getTime() })])).toEqual({
    level: 'red', value: 'stale', note: 'A request timed out · the retry due 2026-09-26 07:00 UTC never ran',
  });

  const alerts = signals({ convexJobs: [run(1, failed)] });
  expect(attention(alerts).map((item) => item.title)).toEqual([`${collapse.label}: failing`]);
  expect(line(signals({ convexJobs: SECTION_LOAD_FAILED }), 'convex-map-chain-purge').value).toBe('unavailable');
});
