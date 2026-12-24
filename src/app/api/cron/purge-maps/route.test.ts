import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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

beforeEach(() => {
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
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('GET /api/cron/purge-maps', () => {
  it('rejects a request without the cron bearer', async () => {
    const { GET } = await import('./route');
    expect((await GET(new Request('http://localhost:3000/api/cron/purge-maps'))).status).toBe(401);
    expect(h.purgeEligibleMaps).not.toHaveBeenCalled();
  });

  it('runs the bounded sweep under the shared cron shell', async () => {
    const { GET } = await import('./route');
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

  it('fails a sweep that ran out of time, so recovery erases the maps it left', async () => {
    h.purgeEligibleMaps.mockResolvedValue({ selected: 3, tombstoned: 1, deletedDocuments: 9, failed: 0, deferred: 2 });
    const { purgeMapsDeclaration } = await import('./declaration');
    await expect(purgeMapsDeclaration.work({} as never, undefined)).resolves.toMatchObject({
      outcome: 'partial', failure: { reason: '2 of 3 maps were not erased', retryable: true },
    });
  });
});
