import { expect, onTestFinished, test, vi } from 'vitest';
import { silenceConsolePrefixes } from '@/lib/__tests__/console-tags';
import { createReservedConnectionMock } from '@/db/__tests__/support/reserved-connection-mock';
import { cronRequest, TEST_CRON_SECRET } from '@/lib/__tests__/route-requests';

const h = vi.hoisted(() => ({
  purgeEligibleMaps: vi.fn(),
  logUsageEvent: vi.fn(),
}));
const lock = createReservedConnectionMock();

vi.mock('@/composition/map-purge', () => ({
  purgeEligibleMaps: (...args: unknown[]) => h.purgeEligibleMaps(...args),
}));
vi.mock('@/data/job-runs/queries', () => ({ startJobRun: async () => 1, finishJobRun: async () => {} }));

vi.mock('@/db', () => ({
  directClient: { reserve: (...args: unknown[]) => lock.reserve(...args) },
}));
vi.mock('@/data/telemetry/log', () => ({
  logUsageEvent: (...args: unknown[]) => h.logUsageEvent(...args),
}));
vi.mock('next/server', () => ({
  after: (fn: () => unknown) => fn(),
  connection: vi.fn().mockResolvedValue(undefined),
}));

const ROUTE = '/api/cron/purge-maps';

function setup() {
  vi.resetModules();
  vi.stubEnv('CRON_SECRET', TEST_CRON_SECRET);
  h.purgeEligibleMaps.mockReset().mockResolvedValue({
    selected: 2,
    tombstoned: 2,
    deletedDocuments: 300,
    failed: 0,
    deferred: 0,
  });
  lock.reserve.mockClear();
  lock.reserved.mockClear();
  lock.reserved.release.mockClear();
  h.logUsageEvent.mockReset().mockResolvedValue(undefined);
  silenceConsolePrefixes('log', ['{"scope":"cron:']);
  onTestFinished(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });
}

test('GET /api/cron/purge-maps refuses a request without the cron bearer, then runs the bounded sweep under the shared cron shell', async () => {
  setup();
  const { GET } = await import('./route');
  expect((await GET(new Request('http://localhost:3000/api/cron/purge-maps'))).status).toBe(401);
  expect(h.purgeEligibleMaps).not.toHaveBeenCalled();

  const response = await GET(cronRequest(ROUTE));
  expect(response.status).toBe(200);
  await expect(response.json()).resolves.toEqual({
    status: 'purged',
    selected: 2,
    tombstoned: 2,
    deletedDocuments: 300,
    failed: 0,
    deferred: 0,
  });
  expect(h.logUsageEvent).toHaveBeenCalledWith({
    action: 'cron_map_purge',
    metadata: expect.objectContaining({
      outcome: 'purged',
      selected: 2,
      tombstoned: 2,
    }),
  });
});

test('fails a purge-maps sweep that ran out of time, so recovery erases the maps it left', async () => {
  setup();
  h.purgeEligibleMaps.mockResolvedValue({ selected: 3, tombstoned: 1, deletedDocuments: 9, failed: 0, deferred: 2 });
  const { purgeMapsDeclaration } = await import('./declaration');
  await expect(purgeMapsDeclaration.work({} as never, undefined)).resolves.toMatchObject({
    outcome: 'partial', failure: { reason: '2 of 3 maps were not erased', retryable: true },
  });
});
