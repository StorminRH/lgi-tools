import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { createDbTestHarness } from '@/db/__tests__/support/db-test-harness';
import { silenceConsolePrefixes } from '@/lib/__tests__/console-tags';
import { cronRequest, TEST_CRON_SECRET } from '@/lib/__tests__/route-requests';

const alertJobStopped = vi.hoisted(() => vi.fn());
vi.mock('@/lib/alerts', () => ({ alertJobStopped }));
vi.mock('@/data/telemetry/log', () => ({ logUsageEvent: vi.fn() }));
vi.mock('next/server', () => ({ after: vi.fn(), connection: async () => {} }));
/** Run after each delivery reads the records, before it acts on them. */
const afterRead = vi.hoisted(() => ({ wait: async () => {} }));
vi.mock('@/data/job-runs/queries', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/data/job-runs/queries')>();
  return {
    ...actual,
    readJobRuns: async () => {
      const runs = await actual.readJobRuns();
      await afterRead.wait();
      return runs;
    },
  };
});

import { readJobRuns, recordJobNotRun, startJobRun, finishJobRun } from '@/data/job-runs/queries';
import { jobRuns } from '@/data/job-runs/schema';
import type { FailureReason } from '@/lib/failure-reason';
import { cronJob, type CronRouteDeclaration } from './cron-gate';
import { defineRecoveryRoute } from './job-recovery';

const harness = await createDbTestHarness({
  schema: 'test_job_recovery', tables: ['job_runs'], steerDbProxy: true, env: { CRON_SECRET: TEST_CRON_SECRET },
});

const declaration = (name: string, work: () => Promise<FailureReason | void>, requires?: { name: string }): CronRouteDeclaration<object> => ({
  name, requires,
  action: 'cron_prices',
  capability: 'cron.refresh-prices',
  wakeClass: 'batch',
  retry: {
    requests: { mode: 'none', justification: 'test' },
    laterToday: { mode: 'recover', primary: '11:36', needsSeconds: 60 },
  },
  record: { policy: 'always', justification: 'test' },
  lock: { mode: 'none', justification: 'test' },
  work: async () => {
    const failure = await work();
    return { outcome: failure ? 'failed' : 'done', workDone: true, body: {}, failure: failure ?? undefined };
  },
});

/** Both deliveries of the day's last slot run this, as two invocations of one deployment. */
function recovery(prices: () => Promise<FailureReason | void>) {
  const revalue = vi.fn(async () => {});
  const sweep = declaration('cron:prices', prices);
  const route = defineRecoveryRoute([cronJob(sweep), cronJob(declaration('cron:net-worth', revalue, sweep))]);
  return { revalue, deliver: async () => (await route(cronRequest('/api/cron/recover'))).json() };
}

const at = (clock: string) => new Date(`2033-05-10T${clock}Z`);

describe.skipIf(!harness.reachable)('two deliveries of the last recovery slot (real Postgres)', () => {
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: at('11:39:00') });
    silenceConsolePrefixes('log', ['{"scope":"cron:']);
    alertJobStopped.mockReset().mockResolvedValue(undefined);
    await harness.db.delete(jobRuns);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  /** The primary's price sweep ended like this, and net worth waits for it. */
  async function primaryFailed(result: 'retryable' | 'blocked') {
    await startJobRun('cron:prices', at('11:39:00'), { trigger: 'primary' });
    await finishJobRun({ job: 'cron:prices', trigger: 'primary', startedAt: at('11:39:00') }, { result, reason: 'A request timed out' });
    await recordJobNotRun({ job: 'cron:net-worth', trigger: 'primary', startedAt: at('11:39:30') }, 'Waiting for cron:prices');
  }

  it('revalues net worth once, with no alert, when the second arrives while the first is sweeping prices', async () => {
    await primaryFailed('retryable');
    let finishSweep = () => {};
    const sweeping = new Promise<void>((resolve) => { finishSweep = resolve; });
    const prices = vi.fn(() => sweeping);
    const { revalue, deliver } = recovery(prices);

    vi.setSystemTime(at('15:05:00'));
    const first = deliver();
    await vi.waitFor(() => expect(prices).toHaveBeenCalledOnce());
    vi.setSystemTime(at('15:06:00'));
    await expect(deliver()).resolves.toEqual({
      steps: [{ name: 'cron:prices', status: 'skipped' }, { name: 'cron:net-worth', status: 'skipped' }],
    });
    finishSweep();
    await expect(first).resolves.toEqual({
      steps: [{ name: 'cron:prices', status: 'ok' }, { name: 'cron:net-worth', status: 'ok' }],
    });

    expect(prices).toHaveBeenCalledOnce();
    expect(revalue).toHaveBeenCalledOnce();
    expect(alertJobStopped).not.toHaveBeenCalled();
    expect((await readJobRuns()).get('cron:net-worth')).toMatchObject({ result: 'complete', attempts: 1 });
  });

  it('alerts once for each job when that sweep fails', async () => {
    await primaryFailed('retryable');
    let failSweep = () => {};
    const sweeping = new Promise<FailureReason>((resolve) => {
      failSweep = () => resolve({ reason: 'A request timed out', retryable: true });
    });
    const prices = vi.fn(() => sweeping);
    const { revalue, deliver } = recovery(prices);
    vi.setSystemTime(at('15:05:00'));
    const first = deliver();
    await vi.waitFor(() => expect(prices).toHaveBeenCalledOnce());
    await deliver();
    failSweep();
    await first;
    expect(revalue).not.toHaveBeenCalled();
    expect(alertJobStopped.mock.calls.map(([{ job }]) => job).toSorted()).toEqual(['Net worth', 'Price cron']);
  });

  it('alerts once when both find net worth waiting for prices that cannot succeed', async () => {
    await primaryFailed('blocked');
    const { revalue, deliver } = recovery(async () => {});
    vi.setSystemTime(at('15:15:00'));
    let reads = 0;
    let bothRead = () => {};
    const together = new Promise<void>((resolve) => { bothRead = resolve; });
    afterRead.wait = async () => {
      reads += 1;
      if (reads === 2) bothRead();
      await together;
    };
    onTestFinished(() => { afterRead.wait = async () => {}; });
    await Promise.all([deliver(), deliver()]);
    expect(reads).toBe(2);
    await deliver();
    expect(revalue).not.toHaveBeenCalled();
    expect(alertJobStopped).toHaveBeenCalledOnce();
    expect(alertJobStopped).toHaveBeenCalledWith(expect.objectContaining({ job: 'Net worth' }));
  });
});
