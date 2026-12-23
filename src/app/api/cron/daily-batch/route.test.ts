import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { silenceConsolePrefixes } from '@/lib/__tests__/console-tags';

const h = vi.hoisted(() => {
  const order: string[] = [];
  const workByName = new Map<string, () => Promise<void | { failure: { reason: string; retryable: boolean } }>>();
  const declaration = (name: string, extra: object = {}) => ({
    name,
    action: 'cron_prices',
    capability: 'cron.refresh-prices',
    wakeClass: 'batch',
    retry: {
      requests: { mode: 'none', justification: 'test' },
      laterToday: { mode: 'recover', primary: '11:36', needsSeconds: 60 },
    },
    ...extra,
    record: { policy: 'noteworthy' },
    lock: { mode: 'none', justification: 'test step is lock-free' },
    work: async () => {
      order.push(name);
      const result = await workByName.get(name)?.();
      return { outcome: 'idle', workDone: false, body: {}, ...result };
    },
  });
  return { order, workByName, declaration, logUsageEvent: vi.fn(), recordJobNotRun: vi.fn(async () => {}) };
});

vi.mock('../housekeeping/declaration', () => ({ housekeepingDeclaration: h.declaration('cron:housekeeping') }));
vi.mock('../purge-maps/declaration', () => ({ purgeMapsDeclaration: h.declaration('cron:purge-maps') }));
vi.mock('../refresh-prices/declaration', () => ({ refreshPricesDeclaration: h.declaration('cron:prices') }));
vi.mock('../refresh-industry-indices/declaration', () => ({
  refreshIndustryIndicesDeclaration: h.declaration('cron:industry-indices'),
}));
vi.mock('../revalue-net-worth/declaration', () => ({ revalueNetWorthDeclaration: h.declaration('cron:net-worth', { requires: { name: 'cron:prices' } }) }));
vi.mock('../refresh-wh-statics/declaration', () => ({ refreshWhStaticsDeclaration: h.declaration('cron:wh-statics', { due: (now: Date) => now.getUTCDay() === 1 }) }));
vi.mock('@/db', () => ({ directClient: {} }));
vi.mock('@/data/job-runs/queries', () => ({
  startJobRun: async () => 1,
  finishJobRun: async () => {},
  recordJobNotRun: h.recordJobNotRun,
}));
vi.mock('@/data/telemetry/log', () => ({
  logUsageEvent: (...args: unknown[]) => h.logUsageEvent(...args),
}));
vi.mock('next/server', () => ({
  after: (fn: () => unknown) => fn(),
  connection: vi.fn().mockResolvedValue(undefined),
}));

import { cronRequest, TEST_CRON_SECRET } from '@/lib/__tests__/route-requests';
import { GET } from './route';
import { purgeEligibleMaps } from '@/composition/map-purge';

const ROUTE = '/api/cron/daily-batch';

describe('GET /api/cron/daily-batch', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubEnv('CRON_SECRET', TEST_CRON_SECRET);
    h.order.length = 0;
    h.workByName.clear();
    h.logUsageEvent.mockReset().mockResolvedValue(undefined);
    silenceConsolePrefixes('log', ['{"scope":"cron:']);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('revalues net worth after the price sweeps, wormhole statics only on Mondays and housekeeping last', async () => {
    vi.setSystemTime(new Date('2026-09-28T12:20:00Z'));
    expect((await GET(cronRequest(ROUTE))).status).toBe(200);
    expect(h.order).toEqual(['cron:purge-maps', 'cron:prices', 'cron:industry-indices', 'cron:net-worth', 'cron:wh-statics', 'cron:housekeeping']);

    h.order.length = 0;
    vi.setSystemTime(new Date('2026-09-29T12:20:00Z'));
    const response = await GET(cronRequest(ROUTE));
    expect(h.order).toEqual(['cron:purge-maps', 'cron:prices', 'cron:industry-indices', 'cron:net-worth', 'cron:housekeeping']);
    await expect(response.json()).resolves.toMatchObject({
      steps: expect.arrayContaining([{ name: 'cron:wh-statics', status: 'skipped' }]),
    });
  });

  it('skips the net-worth revalue when a maintenance pause cut the price sweep short', async () => {
    vi.setSystemTime(new Date('2026-09-29T12:20:00Z'));
    h.workByName.set('cron:prices', async () => ({ failure: { reason: 'ESI was in maintenance', retryable: true } }));
    await GET(cronRequest(ROUTE));
    expect(h.order).toEqual(['cron:purge-maps', 'cron:prices', 'cron:industry-indices', 'cron:housekeeping']);
    expect(h.recordJobNotRun).toHaveBeenCalledWith(expect.objectContaining({ job: 'cron:net-worth' }), 'Waiting for cron:prices');
  });

  it('skips the net-worth revalue when the price sweep fails', async () => {
    vi.setSystemTime(new Date('2026-09-29T12:20:00Z'));
    silenceConsolePrefixes('error', ['[cron:prices] batch step failed', '[cost-metrics] telemetry write failed']);
    h.workByName.set('cron:prices', async () => { throw new Error('prices down'); });

    const response = await GET(cronRequest(ROUTE));

    expect(h.order).toEqual(['cron:purge-maps', 'cron:prices', 'cron:industry-indices', 'cron:housekeeping']);
    await expect(response.json()).resolves.toMatchObject({
      steps: expect.arrayContaining([
        { name: 'cron:prices', status: 'failed' },
        { name: 'cron:net-worth', status: 'skipped' },
      ]),
    });
  });

  it('starts later jobs within the invocation window after a slow purge backlog', async () => {
    vi.setSystemTime(new Date('2026-09-28T12:20:00Z'));
    const started = Date.now();
    let pricesStartedAt: number | null = null;
    const tombstoned: string[] = [];
    h.workByName.set('cron:purge-maps', async () => {
      await purgeEligibleMaps({
        claimMaps: async () => Array.from({ length: 25 }, (_, i) => ({ id: `map-${i}` })),
        purgeChain: async () => {
          vi.advanceTimersByTime(6_000);
          return { deleted: 1, remaining: false };
        },
        fenceAccess: async () => {
          vi.advanceTimersByTime(6_000);
        },
        tombstoneMap: async (mapId) => {
          tombstoned.push(mapId);
          return true;
        },
      });
    });
    h.workByName.set('cron:prices', async () => { pricesStartedAt = Date.now(); });

    const response = await GET(cronRequest(ROUTE));

    expect(response.status).toBe(200);
    expect(tombstoned).toEqual(['map-0', 'map-1', 'map-2', 'map-3', 'map-4']);
    expect(pricesStartedAt).toBe(started + 60_000);
    expect(h.order).toEqual(['cron:purge-maps', 'cron:prices', 'cron:industry-indices', 'cron:net-worth', 'cron:wh-statics', 'cron:housekeeping']);
    await expect(response.json()).resolves.toEqual({ steps: [
      { name: 'cron:purge-maps', status: 'ok' },
      { name: 'cron:prices', status: 'ok' },
      { name: 'cron:industry-indices', status: 'ok' },
      { name: 'cron:net-worth', status: 'ok' },
      { name: 'cron:wh-statics', status: 'ok' },
      { name: 'cron:housekeeping', status: 'ok' },
    ] });
  });
});
