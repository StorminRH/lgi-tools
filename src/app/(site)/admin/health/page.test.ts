import type { ReactNode } from 'react';
import { prerender } from 'react-dom/static';
import { expect, onTestFinished, test, vi } from 'vitest';
import { silenceConsolePrefixes } from '@/lib/__tests__/console-tags';
import { postedForms } from '@/lib/__tests__/posted-forms';
import { sdeAdminFormSchema } from '@/data/eve-data/api-contract';
import { CONVEX_JOBS } from '@/data/job-runs/convex-jobs';
import { DAILY_JOBS } from '@/config/daily-jobs';
import { splitCronOutcomes } from '@/data/telemetry/cron-stats';
import type { SdeOperations } from '@/data/eve-data/sde-operations';
import { adminSessionFixture } from '@/composition/__tests__/session-fixture';

const m = vi.hoisted(() => ({
  lastCronRuns: vi.fn(),
  cronOutcomes: vi.fn(),
  priceRefreshDays: vi.fn(),
  outcomeStats: vi.fn(),
  latency: vi.fn(),
  clientErrors: vi.fn(),
  events: vi.fn(),
  operations: vi.fn(),
  jobRuns: vi.fn(),
  convexRuns: vi.fn(),
  failures: vi.fn(),
}));

vi.mock('@/composition/route-guards', () => ({ requireAdminPage: async () => adminSessionFixture() }));
vi.mock('next/navigation', () => ({
  unstable_rethrow: () => undefined,
  usePathname: () => '/admin/health',
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
}));
vi.mock('next/dynamic', () => ({ default: () => () => null }));
vi.mock('../shared-reads', () => ({
  getLastCronRunsShared: m.lastCronRuns,
  getCronOutcomesShared: m.cronOutcomes,
  getLastSyncedAtShared: async () => null,
  getPriceRefreshDaysShared: m.priceRefreshDays,
  getCapabilityOutcomeStatsShared: m.outcomeStats,
  getCapabilityLatencyShared: m.latency,
  getEsiClientErrorsShared: m.clientErrors,
  getSdeOperationsShared: m.operations,
  readJobRunsShared: m.jobRuns,
  readConvexJobRunsShared: m.convexRuns,
  getJobFailuresShared: m.failures,
}));
vi.mock('@/data/domain-events/queries', () => ({ listRecentDomainEvents: m.events }));

import AdminHealthPage from './page';

const NOW = Date.now();
const hoursAgo = (h: number) => new Date(NOW - h * 3_600_000);

async function render(element: ReactNode): Promise<string> {
  const { prelude } = await prerender(element, { onError: () => undefined });
  return new Response(prelude).text();
}

const operations: SdeOperations = {
  holder: null, plannerPending: false,
  installed: '20261217T111834Z', build: '3857798', previous: 'zip',
  published: '20261218T113009Z', latest: '3857801',
  blocked: null, held: false, generation: '9', cachePending: false,
  lastSuccess: '2026-12-17T11:30:00Z', stage: 'download', reason: 'Download timed out',
  retryState: 'Retry pending', nextOpportunity: '2026-12-18T11:45:00Z',
  lastCheck: { startedAt: '2026-12-18T11:30:00Z', result: 'retryable', reason: 'Download timed out' },
  startedAt: '2026-12-18T11:30:00Z', trigger: 'primary', releaseStatus: 'failed', attempts: 1,
};

function page(sde?: string): Promise<string> {
  return render(AdminHealthPage({ searchParams: Promise.resolve({ range: '7d', sde }) }));
}

function stubReads() {
  vi.stubEnv('GSC_SITE_URL', '');
  onTestFinished(() => {
    vi.unstubAllEnvs();
  });
  m.operations.mockResolvedValue(operations);
  m.lastCronRuns.mockResolvedValue([
    { action: 'cron_prices', timestamp: hoursAgo(3), outcome: 'refreshed' },
    { action: 'cron_sde', timestamp: hoursAgo(5), outcome: 'remote-unreachable' },
  ]);
  m.cronOutcomes.mockResolvedValue(splitCronOutcomes([
    { action: 'cron_prices', outcome: 'refreshed', count: 7, avgDurationMs: 900 },
  ]));
  m.jobRuns.mockResolvedValue(new Map());
  m.convexRuns.mockResolvedValue([]);
  m.failures.mockResolvedValue([]);
  m.priceRefreshDays.mockResolvedValue([]);
  m.outcomeStats.mockResolvedValue([]);
  m.latency.mockResolvedValue({ p95: 420, slowest: [] });
  m.clientErrors.mockResolvedValue([]);
  m.events.mockResolvedValue([
    {
      id: 1,
      occurredAt: new Date('2026-09-20T18:04:00Z'),
      eventType: 'price_refresh_finished',
      metadata: {
        outcome: 'degraded', fetched: 200, written: 180, esiCount: 150,
        fuzzworkFallbackCount: 30, budgetExhausted: true, durationMs: 1500,
      },
    },
  ]);
}

test('admin health renders each titled card, scheduled tasks at #scheduled, with verdicts and empty details', async () => {
  stubReads();

  const html = await page();

  for (const [name, title] of [
    ['service-levels', 'Service levels'],
    ['scheduled-tasks', 'Scheduled tasks'],
    ['sde-recovery', 'SDE recovery'],
    ['event-log', 'Event log'],
  ]) {
    expect(html).toContain(`data-admin-card="${name}"`);
    expect(html).toContain(`>${title}</h3>`);
  }
  expect(html).toMatch(/data-admin-card="scheduled-tasks" id="scheduled"/);
  expect(html).toContain('2026-09-20 18:04');
  expect(html).toContain('Price refresh degraded: 180/200 rows written');

  // Scheduled tasks read like the overview's Jobs card.
  expect(html).toMatch(/>SDE cron<\/span><span[^>]*>Download timed out · 1 attempt · next try 2026-12-18 11:45 UTC<\/span>/);
  expect(html).toContain('text-tone-orange">retrying</span>');
  expect(html).toContain('text-tone-red">never ran</span>');
  expect(html).toContain('<span class="sr-only">Critical</span>');
  expect(html).toContain('aria-label="Price cron runs: 7 refreshed"');

  // Each empty detail says why.
  expect(html).toContain('No price refreshes recorded this period.');
  expect(html).toContain('No runs in this period.');
  expect(html).toContain('Search Console not connected.');
  expect(html).toContain('No failures in this period.');
  expect(html).toContain('No operations in this period.');
  expect(html).toContain('No failures recorded this period.');
});

test('a missed price update is visible even when yesterday’s sweep succeeded', async () => {
  stubReads();
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-23T14:30:00Z') });
  onTestFinished(() => { vi.useRealTimers(); });
  const yesterday = new Date('2026-12-22T12:07:00Z');
  m.lastCronRuns.mockResolvedValue([{ action: 'cron_prices', timestamp: yesterday, outcome: 'refreshed' }]);
  m.jobRuns.mockResolvedValue(new Map([['cron:prices', {
    job: 'cron:prices', startedAt: yesterday, finishedAt: yesterday, trigger: 'primary',
    result: 'complete', reason: null, attempts: 1, lastSuccessAt: yesterday,
  }]]));
  const html = await page();
  expect(html).toMatch(/>Price cron<\/span><span[^>]*>next run 2026-12-23 15:15 UTC<\/span>/);
  expect(html).toContain('text-tone-orange">missed</span>');
});

test('admin health marks only the failed detail of a service level unavailable', async () => {
  stubReads();
  const error = silenceConsolePrefixes('error', ['[admin] sli-details.esi-4xx section unavailable']);
  onTestFinished(() => {
    error.mockRestore();
  });
  m.clientErrors.mockRejectedValue(new Error('offline'));

  const html = await page();

  expect(html.match(/Details unavailable\./g)).toHaveLength(1);
  expect(html).not.toContain('Unable to load this section.');
});

test('admin health blanks only the card whose read failed', async () => {
  stubReads();
  const error = silenceConsolePrefixes('error', ['[admin] event-log section unavailable']);
  onTestFinished(() => {
    error.mockRestore();
  });
  m.events.mockRejectedValue(new Error('offline'));

  const html = await page();

  expect(html.match(/Unable to load this section\./g)).toHaveLength(1);
  expect(html).toContain('>Price cron</span>');
});

test('shows live SDE state and submits the generation and exact rollback target', async () => {
  stubReads();
  const html = await page('stale');
  for (const value of [
    '20261217T111834Z', '3857798', 'zip', '20261218T113009Z', '3857801', 'Retry pending',
    '2026-12-17 11:30 UTC', '2026-12-18 11:45 UTC', 'Download timed out', 'The installation changed.',
  ]) expect(html).toContain(value);
  const forms = postedForms(html).filter(form => form.action === '/api/admin/sde');
  expect(forms.map(form => sdeAdminFormSchema.parse(form.fields))).toEqual([
    { action: 'retry', generation: '9' },
    { action: 'rollback', generation: '9', previous: 'zip' },
  ]);
});

test('identifies the live SDE lock holder without displaying SQL', async () => {
  stubReads();
  m.operations.mockResolvedValue({ ...operations, holder: {
    pid: 813, state: 'idle', backend_start: '2026-12-18T11:28:00Z', state_change: '2026-12-18T11:31:00Z',
  } });
  const html = await page('busy');
  for (const field of ['PID 813', 'idle', 'Connected 2026-12-18 11:28 UTC', 'State changed 2026-12-18 11:31 UTC']) {
    expect(html).toContain(field);
  }
});

test('shows a blocked candidate check on the live recovery card', async () => {
  stubReads();
  const reason = 'Invalid SDE candidate: gate pairs';
  m.operations.mockResolvedValue({ ...operations, retryState: 'Needs attention', reason, stage: 'publish' });
  const html = await page();
  expect(html).toContain('Needs attention');
  expect(html).toContain(reason);
});

test('displays the stored hold, pending cache expiry and no rollback control after restoration', async () => {
  stubReads();
  const blocked = 'a'.repeat(64);
  m.operations.mockResolvedValue({ ...operations, held: true, blocked, previous: null, cachePending: true, plannerPending: true, reason: null });
  const html = await page('expiry-pending');
  expect(html).toContain('The next scheduled run will expire caches automatically. Retry is optional.');
  expect(html).toContain('Rollback hold active');
  expect(html).toContain(blocked);
  expect(html).toContain('Expiry pending');
  expect(html).toContain('Preparation pending');
  expect(html).toContain('Retry SDE check');
  expect(html).not.toContain('Roll back SDE');
  expect(await page('unknown-notice')).not.toContain('unknown-notice');
});

test('keeps the scheduled task history available if the live SDE read fails', async () => {
  stubReads();
  const error = silenceConsolePrefixes('error', [
    '[admin] sde-recovery section unavailable', '[admin] admin-signals.sde-record section unavailable',
  ]);
  onTestFinished(() => { error.mockRestore(); });
  m.operations.mockRejectedValue(new Error('offline'));
  const html = await page();
  expect(html).toContain('Unable to load this section.');
  expect(html).toContain('>SDE cron</span>');
  expect(html).not.toContain('Retry SDE check');
});

test('names every job, and shows a failure under its own job', async () => {
  stubReads();
  const failure = {
    step: 'run', service: 'esi.evetech.net', errorClass: 'TimeoutError', lastSeen: new Date('2026-12-23T12:28:00Z'),
  };
  m.failures.mockResolvedValue([
    { ...failure, scope: 'cron:prices', reason: 'A request timed out', count: 2 },
    { ...failure, scope: 'cron:sde', reason: 'Database error 42P01', count: 1_200 },
  ]);
  const html = await page();
  for (const { label } of [...DAILY_JOBS, ...CONVEX_JOBS]) expect(html).toContain(`>${label}</span>`);
  expect(html).toContain('>A request timed out</span>');
  expect(html).toContain('run · esi.evetech.net · TimeoutError · last 2026-12-23 12:28');
  expect(html).toContain('>Database error 42P01</span>');
  expect(html).toContain('1,200×');
});

test('keeps job statuses when only the failure history cannot be read', async () => {
  stubReads();
  const error = silenceConsolePrefixes('error', ['[admin] job-failures section unavailable']);
  onTestFinished(() => { error.mockRestore(); });
  m.failures.mockRejectedValue(new Error('offline'));
  const html = await page();
  expect(html).toContain('Failure history unavailable.');
  expect(html).toContain('>Price cron</span>');
});

test.each([
  ['the run history', () => m.cronOutcomes, 'scheduled-jobs', 'Run history unavailable.'],
  ['the price refresh days', () => m.priceRefreshDays, 'price-refresh-days', 'Refresh volume unavailable.'],
])('keeps the Convex statuses when %s cannot be read', async (_label, read, section, caption) => {
  stubReads();
  const error = silenceConsolePrefixes('error', [`[admin] ${section} section unavailable`]);
  onTestFinished(() => { error.mockRestore(); });
  read().mockRejectedValue(new Error('offline'));
  m.convexRuns.mockResolvedValue(CONVEX_JOBS.map(({ name }) => ({
    job: name, startedAt: NOW - 60_000, failedAttempts: 0, reason: null, retryAt: null,
  })));
  const html = await page();
  expect(html).toContain(caption);
  expect(html.match(/>healthy<\/span>/g)?.length).toBeGreaterThanOrEqual(CONVEX_JOBS.length);
  expect(html).not.toContain('Unable to load this section.');
});

test('marks only the Convex jobs unavailable when Convex cannot be asked', async () => {
  stubReads();
  const error = silenceConsolePrefixes('error', ['[admin] convex-jobs section unavailable']);
  onTestFinished(() => { error.mockRestore(); });
  m.convexRuns.mockRejectedValue(new Error('offline'));
  const html = await page();
  expect(html).toContain('>Map chain purge</span>');
  expect(html).toContain('>unavailable</span>');
  expect(html).toContain('aria-label="Price cron runs: 7 refreshed"');
});
