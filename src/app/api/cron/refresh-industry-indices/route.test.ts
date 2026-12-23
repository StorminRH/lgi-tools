import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { silenceConsolePrefixes } from '@/lib/__tests__/console-tags';
import { createReservedConnectionMock } from '@/db/__tests__/support/reserved-connection-mock';
import { cronRequest, TEST_CRON_SECRET } from '@/lib/__tests__/route-requests';

const refreshIndustryIndicesMock = vi.fn();
const logUsageEventMock = vi.fn();
const dbMock = { handle: 'direct-database' };

const { reserved: reservedTag, reserve: reserveMock } = createReservedConnectionMock(
  () => Promise.resolve([{ got: true }]),
);

vi.mock('@/data/industry-indices/ingest', () => ({
  refreshIndustryIndices: (...args: unknown[]) =>
    refreshIndustryIndicesMock(...args),
}));

vi.mock('@/data/telemetry/log', () => ({
  logUsageEvent: (input: unknown) => logUsageEventMock(input),
}));

vi.mock('@/data/job-runs/queries', () => ({ startJobRun: async () => 1, finishJobRun: async () => {} }));

vi.mock('@/db', () => ({
  directClient: { reserve: (...args: unknown[]) => reserveMock(...args) },
}));

vi.mock('@/db/direct-database', () => ({ directDatabase: () => dbMock }));
vi.mock('next/server', () => ({ connection: () => Promise.resolve() }));

const ROUTE = '/api/cron/refresh-industry-indices';

const SUMMARY = {
  costIndices: { ok: true, written: 7, durationMs: 12 },
  adjustedPrices: { ok: true, written: 3, durationMs: 34 },
  durationMs: 46,
};

describe('GET /api/cron/refresh-industry-indices', () => {
  beforeEach(() => {
    vi.resetModules();
    refreshIndustryIndicesMock.mockReset();
    logUsageEventMock.mockReset().mockResolvedValue(undefined);
    reserveMock.mockClear();
    reservedTag.mockClear();
    vi.stubEnv('CRON_SECRET', TEST_CRON_SECRET);
    silenceConsolePrefixes('log', ['{"scope":"cron:']);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('rejects a request without the cron bearer token', async () => {
    const { GET } = await import('./route');
    const response = await GET(
      new Request('http://localhost:3000/api/cron/refresh-industry-indices'),
    );

    expect(response.status).toBe(401);
    expect(reserveMock).not.toHaveBeenCalled();
    expect(refreshIndustryIndicesMock).not.toHaveBeenCalled();
  });

  it('returns the dataset summary and records each dataset outcome', async () => {
    refreshIndustryIndicesMock.mockResolvedValue(SUMMARY);
    const { GET } = await import('./route');
    const response = await GET(cronRequest(ROUTE));

    expect(refreshIndustryIndicesMock).toHaveBeenCalledWith(dbMock, expect.objectContaining({ run: expect.any(Function) }));
    expect(await response.json()).toEqual({
      status: 'refreshed',
      costIndices: { ok: true, written: 7 },
      adjustedPrices: { ok: true, written: 3 },
    });
    expect(logUsageEventMock).toHaveBeenCalledWith({
      action: 'cron_industry_indices',
      metadata: {
        outcome: 'refreshed',
        costIndices: SUMMARY.costIndices,
        adjustedPrices: SUMMARY.adjustedPrices,
        durationMs: expect.any(Number),
      },
    });
  });

  it('fails the run when one dataset fails, and lets a repeat follow if either can recover', async () => {
    const error = { reason: 'A service answered HTTP 503', retryable: true };
    const broken = { ok: false, written: 0, error: { reason: 'Database error 42P01', retryable: false } };
    refreshIndustryIndicesMock.mockResolvedValue({ costIndices: broken, adjustedPrices: { ok: false, written: 0, error }, durationMs: 46 });
    const { GET } = await import('./route');
    expect((await GET(cronRequest(ROUTE))).status).toBe(500);
    expect(logUsageEventMock).toHaveBeenCalledWith({
      action: 'cron_industry_indices',
      metadata: expect.objectContaining({ outcome: 'partial', reason: error.reason }),
    });
  });
});
