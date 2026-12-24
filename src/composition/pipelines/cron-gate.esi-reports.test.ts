import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { silenceConsolePrefixes } from '@/lib/__tests__/console-tags';
import { cronRequest, TEST_CRON_SECRET } from '@/lib/__tests__/route-requests';
import { __resetEsiGateForTests, __setScoreboardForTests, esiFetch, esiUrl } from '@/platform/esi';
import type { EsiReport } from '@/platform/esi/scoreboard';
import { createMemoryScoreboard } from '@/platform/esi/scoreboard/memory';

const after = vi.hoisted(() => vi.fn());
vi.mock('next/server', () => ({ after, connection: async () => {} }));
vi.mock('@/db', () => ({ directClient: {} }));
vi.mock('@/data/telemetry/log', () => ({ logUsageEvent: vi.fn() }));
vi.mock('@/data/telemetry/capability', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/data/telemetry/capability')>()),
  recordCapabilityOutcome: vi.fn(),
}));
vi.mock('@/data/job-runs/queries', () => ({
  startJobRun: async () => 1, finishJobRun: vi.fn(), recordJobNotRun: vi.fn(),
}));

import { deferAfterResponse } from '@/lib/after-response';
import { setWorkDeferrer } from '@/lib/deferred-work';
import { cronJob, defineCronBatchRoute, defineCronRoute, type CronRouteDeclaration } from './cron-gate';

const reportMany = vi.fn(async (_reports: readonly EsiReport[]) => {});
let afterResponse: (() => Promise<void>)[] = [];

beforeEach(() => {
  vi.stubEnv('CRON_SECRET', TEST_CRON_SECRET);
  vi.stubGlobal('fetch', async () => new Response(null, { status: 304 }));
  silenceConsolePrefixes('log', ['{"scope":"cron:']);
  reportMany.mockClear();
  afterResponse = [];
  after.mockImplementation((task: () => Promise<void>) => { afterResponse.push(task); });
  __setScoreboardForTests(Object.assign(createMemoryScoreboard(), { reportMany }));
  // As a deployed server does at startup.
  setWorkDeferrer(deferAfterResponse);
});

afterEach(() => {
  setWorkDeferrer(null);
  __resetEsiGateForTests();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const declaration = (id: number): CronRouteDeclaration<object> => ({
  name: `cron:test-${id}`,
  action: 'cron_prices',
  capability: 'cron.refresh-prices',
  wakeClass: 'batch',
  retry: {
    requests: { mode: 'none', justification: 'test' },
    laterToday: { mode: 'self', primary: '11:36', justification: 'test' },
  },
  record: { policy: 'noteworthy' },
  lock: { mode: 'none', justification: 'test' },
  work: async () => {
    const url = esiUrl(`/markets/10000002/orders/?type_id=${id}`);
    await esiFetch(url);
    await esiFetch(url);
    return { outcome: 'done', workDone: false, body: {} };
  },
});

it.each([
  ['routes', (id: number) => defineCronRoute(declaration(id))],
  ['batches', (id: number) => defineCronBatchRoute([cronJob(declaration(id))])],
])('keeps the ESI reports of one of two overlapping cron %s when the other is cut off', async (_kind, route) => {
  const requests = [34, 35].map((id) => route(id)(cronRequest('/api/cron/test')));
  const responses = await Promise.all(requests);
  expect(responses.map(({ status }) => status)).toEqual([200, 200]);
  expect(afterResponse).toHaveLength(2);
  expect(reportMany).not.toHaveBeenCalled();

  // The first request runs out of time, so nothing it left for after its response runs.
  await afterResponse[1]!();
  const reported = reportMany.mock.calls.map(([rows]) => rows.map(({ url }) => url.split('=').at(-1)));
  expect(reported).toHaveLength(1);
  expect([['34', '34'], ['35', '35']]).toContainEqual(reported[0]);
});
