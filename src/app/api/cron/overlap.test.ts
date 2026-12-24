import { beforeEach, expect, it, onTestFinished, vi } from 'vitest';
import { silenceConsolePrefixes } from '@/lib/__tests__/console-tags';
import { cronRequest, TEST_CRON_SECRET } from '@/lib/__tests__/route-requests';

const startJobRun = vi.hoisted(() => vi.fn());
vi.mock('@/data/job-runs/queries', () => ({ startJobRun, finishJobRun: vi.fn(), readJobRuns: vi.fn() }));
vi.mock('@/data/telemetry/log', () => ({ logUsageEvent: vi.fn() }));
vi.mock('next/server', () => ({ after: vi.fn(), connection: async () => {} }));

import { GET as purgeMaps } from './purge-maps/route';
import { GET as refreshGsc } from './refresh-gsc/route';
import { GET as refreshIndustryIndices } from './refresh-industry-indices/route';
import { GET as refreshPrices } from './refresh-prices/route';
import { GET as refreshWhStatics } from './refresh-wh-statics/route';

beforeEach(() => {
  vi.stubEnv('CRON_SECRET', TEST_CRON_SECRET);
  onTestFinished(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });
  silenceConsolePrefixes('log', ['{"scope":"cron:']);
  // Another invocation holds the job's record.
  startJobRun.mockReset().mockResolvedValue(null);
});

const BUSY = { status: 'busy' };

it.each([
  ['purge-maps', purgeMaps, BUSY],
  ['refresh-prices', refreshPrices, BUSY],
  ['refresh-industry-indices', refreshIndustryIndices, BUSY],
  ['refresh-wh-statics', refreshWhStatics, BUSY],
  ['refresh-gsc', refreshGsc, {
    status: 'skipped', reason: 'busy', searchRows: 0, sitemaps: 0, urlsInspected: 0, errors: [], durationMs: expect.any(Number),
  }],
])('%s answers in its own shape when another run has the job', async (route, get, body) => {
  const response = await get(cronRequest(`/api/cron/${route}`));
  expect(response.status).toBe(200);
  await expect(response.json()).resolves.toEqual(body);
  expect(startJobRun).toHaveBeenCalledOnce();
});
