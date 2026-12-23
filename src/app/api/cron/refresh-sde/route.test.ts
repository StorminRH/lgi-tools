import type { SdeAttempt } from '@/data/eve-data/sde-operations';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { silenceConsolePrefixes } from '@/lib/__tests__/console-tags';
import { SDE_CACHE_TAG, SDE_VERSION_CACHE_TAG } from '@/data/eve-data/constants';
import { cronRequest, TEST_CRON_SECRET } from '@/lib/__tests__/route-requests';

const refreshSdeMock = vi.fn();
const summarizeMarketPricesRowCountMock = vi.fn();
const logUsageEventMock = vi.fn();
const revalidateTagMock = vi.fn();
const readGenerations = vi.fn();
let attempt: SdeAttempt | null;
vi.mock('@/data/eve-data/sde-operations', async importOriginal => ({
  ...await importOriginal<typeof import('@/data/eve-data/sde-operations')>(),
  readSdeAttempt: async () => attempt,
  saveSdeAttempt: async (_db: unknown, value: SdeAttempt) => { attempt = { ...value }; },
}));
const afterMock = vi.fn();

const reserveMock = vi.fn();
vi.mock('@/db/sde-session', () => ({
  sdeLockHolder: null,
  busyIfLocked: (error: unknown) => { throw error; },
  withSdeWrite: (db: unknown, work: (tx: unknown) => unknown) => work(db),
}));

vi.mock('@/composition/pipelines/sde-refresh', () => ({
  refreshSde: (...args: unknown[]) => refreshSdeMock(...args),
}));

const ensurePlannerMock = vi.fn();
vi.mock('@/composition/pipelines/sde-publication', () => ({
  ensurePlannerAssets: (...args: unknown[]) => ensurePlannerMock(...args),
  ensureStationNames: async () => false,
}));

vi.mock('@/composition/pipelines/sde-pipeline', () => ({
  summarizeMarketPricesRowCount: (...args: unknown[]) =>
    summarizeMarketPricesRowCountMock(...args),
}));

vi.mock('@/data/telemetry/log', () => ({
  logUsageEvent: (input: unknown) => logUsageEventMock(input),
}));

// The recovery route also covers the other jobs. Here it has only the SDE to run.
vi.mock('@/app/api/cron/daily-batch/jobs', () => ({ dailyBatchJobs: [] }));
vi.mock('@/app/api/cron/refresh-gsc/declaration', () => ({
  refreshGscDeclaration: {
    name: 'cron:gsc', due: () => false,
    retry: { laterToday: { mode: 'recover', primary: '11:32', needsSeconds: 1 } },
  },
}));
vi.mock('@/data/job-runs/queries', () => ({ readJobRuns: async () => new Map() }));

// Capability metrics also use after(). Keep this queue specific to cache cleanup.
vi.mock('@/data/telemetry/cost-metrics', () => ({ emitCostMetric: vi.fn() }));

vi.mock('@/db', () => ({
  directClient: { reserve: (...args: unknown[]) => reserveMock(...args) },
}));

vi.mock('@/db/direct-database', () => ({ directDatabase: () => ({}) }));

vi.mock('@/data/eve-data/sde-state', async importOriginal => ({
  ...await importOriginal<typeof import('@/data/eve-data/sde-state')>(),
  readSdeGenerations: (...args: unknown[]) => readGenerations(...args),
}));

vi.mock('next/cache', () => ({
  revalidateTag: (...args: unknown[]) => revalidateTagMock(...args),
}));

vi.mock('next/server', () => ({
  connection: () => Promise.resolve(),
  after: (task: unknown) => afterMock(task),
}));

const ROUTE = '/api/cron/refresh-sde';
const SDE_OK = { steps: [{ name: 'cron:sde', status: 'ok' }, { name: 'cron:gsc', status: 'skipped' }] };
const CURRENT = {
  storedVersion: '3857798',
  remoteVersion: '3857798',
  manifest: { release: '20261217T111834Z' },
};

const PIPELINE_SUMMARY = {
  ingest: { typesWritten: 5500, durationMs: 30000 },
  resolve: { blueprintsResolved: 4000, skipped: false, durationMs: 60000 },
  seed: { tracked: 5500, missing: 0, inserted: 0 },
  stationNames: { carried: 2305, resolved: 1, unresolved: 0, batches: { answered: 1, failed: 0, skipped: 0 } },
  phaseMs: { download: 8000, names: 500, prepare: 83000, validate: 2500, assets: 4500, retain: 11000, replace: 18000, planner: 11000 },
  durationMs: 120000,
};

function runningAttempt(): SdeAttempt {
  return {
    trigger: 'primary', stage: 'download', startedAt: new Date().toISOString(), lastSuccess: null,
    attempts: 1, result: 'running', reason: null, releaseStatus: null,
  };
}

async function run() {
  const { GET } = await import('./route');
  return GET(cronRequest(ROUTE));
}

function expectTelemetry(fields: Record<string, unknown>) {
  expect(logUsageEventMock).toHaveBeenCalledWith({
    action: 'cron_sde',
    metadata: expect.objectContaining(fields),
  });
}

describe('/api/cron/refresh-sde', () => {
  beforeEach(() => {
    vi.resetModules();
    attempt = null;
    refreshSdeMock.mockReset();
    ensurePlannerMock.mockReset().mockResolvedValue(false);
    summarizeMarketPricesRowCountMock.mockReset();
    logUsageEventMock.mockReset();
    revalidateTagMock.mockReset();
    readGenerations.mockReset().mockResolvedValue({});
    afterMock.mockReset();
    reserveMock.mockReset();
    logUsageEventMock.mockResolvedValue(undefined);
    summarizeMarketPricesRowCountMock.mockResolvedValue({ total: 5595, priced: 4898 });
    vi.stubEnv('CRON_SECRET', TEST_CRON_SECRET);
    silenceConsolePrefixes('log', ['{"scope":"cron:']);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('expires manual publication caches without contacting CCP or claiming a run', async () => {
    const { POST } = await import('./route');
    readGenerations.mockResolvedValueOnce({ generation: '7', invalidated: '6' });
    const res = await POST(new Request(cronRequest(ROUTE), { method: 'POST' }));
    expect(await res.json()).toEqual({ status: 'cache-only' });
    expect(revalidateTagMock).toHaveBeenCalledExactlyOnceWith(SDE_CACHE_TAG, { expire: 0 });
    expect(afterMock).toHaveBeenCalledOnce();
    expect(attempt).toBeNull();
    expect(logUsageEventMock).toHaveBeenCalledExactlyOnceWith({
      action: 'cron_sde_cache', metadata: expect.objectContaining({ outcome: 'cache-only' }),
    });
    expect(refreshSdeMock).not.toHaveBeenCalled();
  });

  it('expires the displayed status on an up-to-date check after a manual acknowledgement', async () => {
    readGenerations.mockResolvedValueOnce({ statusRevision: '2', invalidatedStatus: '1' });
    refreshSdeMock.mockResolvedValue({ ...CURRENT, status: 'up-to-date' });
    await run();
    expect(revalidateTagMock).toHaveBeenCalledExactlyOnceWith(SDE_VERSION_CACHE_TAG, { expire: 0 });
    expect(afterMock).toHaveBeenCalledOnce();
  });

  it('requires cron authorization for manual expiry', async () => {
    const { POST } = await import('./route');
    const res = await POST(new Request('http://localhost/api/cron/refresh-sde', { method: 'POST' }));
    expect(res.status).toBe(401);
    expect(reserveMock).not.toHaveBeenCalled();
    expect(readGenerations).not.toHaveBeenCalled();
  });

  it.each(['up-to-date', 'acknowledged', 'held'])('leaves caches intact when %s', async (status) => {
    refreshSdeMock.mockResolvedValue({ ...CURRENT, status });
    const res = await run();
    expect(await res.json()).toEqual({ status: 'up-to-date', sdeVersion: CURRENT.storedVersion });
    expectTelemetry({ outcome: 'up-to-date', releaseStatus: status, sdeRelease: CURRENT.manifest.release });
    expect(revalidateTagMock).not.toHaveBeenCalled();
    expect(summarizeMarketPricesRowCountMock).not.toHaveBeenCalled();
    // No session lock spans the run: it takes the ingest lock itself for each write.
    expect(reserveMock).not.toHaveBeenCalled();
  });

  it('only refreshes published status when CCP withdraws an update', async () => {
    refreshSdeMock.mockImplementation(async (_db, { onPublishedChange }) => {
      onPublishedChange();
      return { ...CURRENT, status: 'up-to-date' };
    });
    const res = await run();
    expect((await res.json()).status).toBe('up-to-date');
    expect(revalidateTagMock.mock.calls).toEqual([[SDE_VERSION_CACHE_TAG, { expire: 0 }]]);
  });

  it.each(['remote-unreachable', 'held', 'up-to-date'])('recovers an interrupted invalidation before %s', async status => {
    readGenerations.mockResolvedValueOnce({ generation: '2' });
    refreshSdeMock.mockResolvedValue({ ...CURRENT, status });
    await run();
    expect(revalidateTagMock).toHaveBeenCalledExactlyOnceWith(SDE_CACHE_TAG, { expire: 0 });
    expect(revalidateTagMock).toHaveBeenCalledBefore(refreshSdeMock);
    expect(afterMock).toHaveBeenCalledOnce();
  });

  it('leaves planner repair until the check is recorded, then expires the repaired pages', async () => {
    refreshSdeMock.mockResolvedValue({ ...CURRENT, status: 'up-to-date' });
    ensurePlannerMock.mockImplementationOnce(async () => {
      expect(attempt).toMatchObject({ result: 'complete' });
      expect(revalidateTagMock).not.toHaveBeenCalled();
      // Repaired pages advance the generation, so expiry must read it afterwards.
      readGenerations.mockResolvedValueOnce({ generation: '2' });
      return true;
    });
    const started = performance.now();
    expect((await run()).status).toBe(200);
    expect(revalidateTagMock).toHaveBeenCalledExactlyOnceWith(SDE_CACHE_TAG, { expire: 0 });

    // Both rebuilds share one cutoff, a minute inside the function limit.
    const deadline = ensurePlannerMock.mock.calls[0]?.[1];
    expect(refreshSdeMock.mock.calls[0]?.[1].plannerDeadline).toBe(deadline);
    expect(deadline).toBeGreaterThanOrEqual(started + 240_000);
    expect(deadline).toBeLessThanOrEqual(performance.now() + 240_000);
  });

  it('still repairs planner pages after a failed check but not twice after an import', async () => {
    refreshSdeMock.mockRejectedValueOnce(new Error('download'));
    expect((await run()).status).toBe(500);
    expect(ensurePlannerMock).toHaveBeenCalledOnce();
    refreshSdeMock.mockResolvedValueOnce({ ...CURRENT, status: 'reingested', summary: PIPELINE_SUMMARY });
    expect((await run()).status).toBe(200);
    expect(ensurePlannerMock).toHaveBeenCalledOnce();
  });

  it('reports an unreachable manifest without invalidating the installed data', async () => {
    refreshSdeMock.mockResolvedValue({
      status: 'remote-unreachable', storedVersion: CURRENT.storedVersion, remoteVersion: null, manifest: null,
    });
    const res = await run();
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ status: 'remote-unreachable', sdeVersion: CURRENT.storedVersion });
    expectTelemetry({ outcome: 'remote-unreachable', reason: 'CCP release manifest unavailable' });
    expect(revalidateTagMock).not.toHaveBeenCalled();
  });

  it('answers busy without evaluating a manifest or changing published status', async () => {
    attempt = runningAttempt();
    const res = await run();
    expect((await res.json()).status).toBe('busy');
    expect(readGenerations).not.toHaveBeenCalled();
    expect(refreshSdeMock).not.toHaveBeenCalled();
    expect(revalidateTagMock).not.toHaveBeenCalled();
  });

  it('invalidates data after a successful same-build import and records the new release', async () => {
    refreshSdeMock.mockImplementation(async (_db, { onPublishedChange }) => {
      onPublishedChange();
      readGenerations.mockResolvedValueOnce({ generation: '1' });
      return { ...CURRENT, status: 'reingested', summary: PIPELINE_SUMMARY };
    });
    const res = await run();
    const details = {
      sdeVersionBefore: CURRENT.storedVersion,
      sdeVersionAfter: CURRENT.remoteVersion,
      summary: PIPELINE_SUMMARY,
      marketPrices: { total: 5595, priced: 4898 },
    };
    expect(await res.json()).toEqual({ status: 'reingested', ...details });
    expectTelemetry({ outcome: 'reingested', sdeRelease: CURRENT.manifest.release, ...details });
    expect(revalidateTagMock.mock.calls).toEqual([
      [SDE_VERSION_CACHE_TAG, { expire: 0 }],
      [SDE_CACHE_TAG, { expire: 0 }],
    ]);
    expect(afterMock).toHaveBeenCalledOnce();
  });

  it('leaves data cached after an import failure', async () => {
    const { InvalidSdeCandidate } = await import('@/data/eve-data/sde-failure');
    refreshSdeMock.mockImplementation(async (_db, { onPublishedChange }) => {
      onPublishedChange();
      throw new InvalidSdeCandidate('Incomplete SDE');
    });
    expect((await run()).status).toBe(500);
    expect(attempt).toMatchObject({ result: 'blocked', trigger: 'primary' });
    expectTelemetry({ outcome: 'failed' });
    expect(revalidateTagMock.mock.calls).toEqual([[SDE_VERSION_CACHE_TAG, { expire: 0 }]]);
    expect(afterMock).not.toHaveBeenCalled();
  });

  it('records the status a failed import showed, so a manual acknowledgement still expires it', async () => {
    readGenerations.mockResolvedValue({ statusRevision: '1', invalidatedStatus: '1' });
    refreshSdeMock.mockImplementation(async () => {
      readGenerations.mockResolvedValue({ statusRevision: '2', invalidatedStatus: '1' });
      throw new Error('download');
    });
    expect((await run()).status).toBe(500);
    expect(revalidateTagMock).toHaveBeenCalledExactlyOnceWith(SDE_VERSION_CACHE_TAG, { expire: 0 });
    expect(afterMock).toHaveBeenCalledOnce();
  });

  it('requires the cron secret for recovery and leaves a run in progress alone', async () => {
    const { GET } = await import('../recover/route');
    expect((await GET(new Request('http://localhost/api/cron/recover'))).status).toBe(401);
    expect(reserveMock).not.toHaveBeenCalled();
    const running = runningAttempt();
    attempt = running;
    const response = await GET(cronRequest('/api/cron/recover'));
    expect(await response.json()).toEqual(SDE_OK);
    expect(attempt).toBe(running);
    expect(refreshSdeMock).not.toHaveBeenCalled();
  });

  it('recovers a missed primary once and leaves successful telemetry intact on later scans', async () => {
    const { GET } = await import('../recover/route');
    const recover = () => GET(cronRequest('/api/cron/recover'));
    vi.setSystemTime('2026-12-20T11:45:01Z');
    refreshSdeMock.mockResolvedValue({ ...CURRENT, status: 'up-to-date' });
    expect(await (await recover()).json()).toEqual(SDE_OK);
    expect(refreshSdeMock).toHaveBeenCalledOnce();
    expectTelemetry({ trigger: 'recovery', attempts: 1, stage: 'complete', result: 'complete' });
    vi.setSystemTime('2026-12-20T12:15:04Z');
    readGenerations.mockResolvedValueOnce({ generation: '9' });
    expect(await (await recover()).json()).toEqual(SDE_OK);
    expect(revalidateTagMock).toHaveBeenCalledWith(SDE_CACHE_TAG, { expire: 0 });
    expect(logUsageEventMock).toHaveBeenCalledOnce();
    expect(refreshSdeMock).toHaveBeenCalledOnce();
  });

  it('recovers unreachable and failed downloads in later windows and reports a late publication', async () => {
    const { GET } = await import('../recover/route');
    const recover = () => GET(cronRequest('/api/cron/recover'));
    vi.setSystemTime('2026-12-20T11:30:02Z');
    refreshSdeMock.mockResolvedValueOnce({ ...CURRENT, status: 'remote-unreachable' });
    await run();
    expect(attempt).toMatchObject({ trigger: 'primary', result: 'retryable' });

    vi.setSystemTime('2026-12-20T11:45:00Z');
    refreshSdeMock.mockImplementationOnce(async (_db, options) => {
      await options.onStage('download');
      expect(attempt).toMatchObject({ stage: 'download', result: 'running' });
      throw new DOMException('sensitive', 'TimeoutError');
    });
    expect((await recover()).status).toBe(500);
    expectTelemetry({ trigger: 'recovery', stage: 'download', retryState: 'Retry pending', attempts: 2 });
    expect(JSON.stringify(attempt)).not.toContain('sensitive');
    expect(await (await recover()).json()).toEqual(SDE_OK);
    expect(refreshSdeMock).toHaveBeenCalledTimes(2);

    vi.setSystemTime('2026-12-20T12:15:03Z');
    refreshSdeMock.mockResolvedValueOnce({ ...CURRENT, status: 'reingested', summary: PIPELINE_SUMMARY });
    expect(await (await recover()).json()).toEqual(SDE_OK);
    expectTelemetry({ outcome: 'reingested', summary: PIPELINE_SUMMARY, attempts: 3, nextOpportunity: '2026-12-21T11:30:00.000Z', retryState: 'Complete' });
    expect(refreshSdeMock).toHaveBeenCalledTimes(3);
  });

  it('rejects a request without the cron bearer token before claiming a run', async () => {
    const { GET } = await import('./route');
    const res = await GET(new Request('http://localhost:3000/api/cron/refresh-sde'));
    expect(res.status).toBe(401);
    expect(reserveMock).not.toHaveBeenCalled();
    expect(refreshSdeMock).not.toHaveBeenCalled();
  });
});
