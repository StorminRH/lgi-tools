import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { JobRun, RunClaim } from '@/data/job-runs/queries';
import { silenceConsolePrefixes } from '@/lib/__tests__/console-tags';
import { cronRequest, TEST_CRON_SECRET } from '@/lib/__tests__/route-requests';

const { readJobRuns, recordJobGivenUp } = vi.hoisted(() => ({ readJobRuns: vi.fn(), recordJobGivenUp: vi.fn() }));
vi.mock('@/data/job-runs/queries', () => ({ readJobRuns, recordJobGivenUp }));
const alertJobStopped = vi.hoisted(() => vi.fn());
vi.mock('@/lib/alerts', () => ({ alertJobStopped }));
vi.mock('@/db', () => ({ directClient: {} }));
vi.mock('@/data/telemetry/log', () => ({ logUsageEvent: vi.fn() }));
vi.mock('next/server', () => ({ after: vi.fn(), connection: async () => {} }));

import type { CronBatchResponse } from './api-contract';
import type { CronJob, JobStep } from './cron-gate';
import { defineRecoveryRoute } from './job-recovery';

const ROUTE = '/api/cron/recover';
const runs = new Map<string, JobRun>();
let order: string[];
let claims: (RunClaim | undefined)[];

function record(job: string, result: JobRun['result'], clock = '12:28') {
  runs.set(job, {
    job, claimId: null, result, startedAt: new Date(`2026-12-23T${clock}:00Z`), trigger: 'primary',
    finishedAt: result === 'running' ? null : new Date(`2026-12-23T${clock}:00Z`), attempts: 1, reason: null, lastSuccessAt: null,
  });
}

/** A job that records what it did, as the gate does. */
function job(name: string, options: { requires?: string; needsSeconds?: number; due?: boolean; work?: () => void; step?: JobStep } = {}): CronJob {
  return {
    name,
    due: () => options.due ?? true,
    requires: options.requires,
    laterToday: { mode: 'recover', primary: '11:36', needsSeconds: options.needsSeconds ?? 60 },
    run: async (claim) => {
      claims.push(claim);
      order.push(name);
      options.work?.();
      if (options.step) return options.step;
      record(name, 'complete', new Date().toISOString().slice(11, 16));
      return 'ok';
    },
  };
}

const recover = async (...jobs: CronJob[]) => {
  const response = await defineRecoveryRoute(jobs)(cronRequest(ROUTE));
  const { steps }: CronBatchResponse = await response.json();
  return { status: response.status, steps: Object.fromEntries(steps.map((step) => [step.name, step.status])) };
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime('2026-12-23T13:15:00Z');
  vi.stubEnv('CRON_SECRET', TEST_CRON_SECRET);
  runs.clear();
  order = [];
  claims = [];
  recordJobGivenUp.mockReset().mockImplementation(async ({ job, trigger, startedAt }, reason) => {
    runs.set(job, { job, claimId: null, trigger, startedAt, result: 'retryable', finishedAt: null, attempts: 0, reason, lastSuccessAt: null });
    return true;
  });
  alertJobStopped.mockReset().mockResolvedValue(undefined);
  readJobRuns.mockReset().mockImplementation(async () => new Map(runs));
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

it('requires the cron secret', async () => {
  const response = await defineRecoveryRoute([job('a')])(new Request('http://localhost/api/cron/recover'));
  expect(response.status).toBe(401);
  expect(readJobRuns).not.toHaveBeenCalled();
});

it('leaves a late batch time to start its remaining steps before recovering them', async () => {
  record('prices', 'running', '12:35');
  vi.setSystemTime('2026-12-23T12:36:00Z');
  const indices = job('indices');
  expect((await recover(job('prices'), indices)).steps).toEqual({ prices: 'skipped', indices: 'skipped' });
  vi.setSystemTime('2026-12-23T12:41:00Z');
  expect((await recover(indices)).steps).toEqual({ indices: 'ok' });
});

it('reruns failed, dead and missing jobs and leaves the rest alone', async () => {
  record('failed', 'retryable');
  record('dead', 'running');
  record('done', 'complete');
  record('blocked', 'blocked');
  const { status, steps } = await recover(
    job('failed'), job('dead'), job('done'), job('blocked'), job('missing'), job('not today', { due: false }),
  );
  expect(order).toEqual(['failed', 'dead', 'missing']);
  // Each run names the record it was planned from, so it cannot replace a newer one.
  expect(claims.map((claim) => claim?.trigger === 'recovery' && claim.replaces?.result)).toEqual(['retryable', 'running', undefined]);
  expect(steps).toEqual({
    failed: 'ok', dead: 'ok', done: 'skipped', blocked: 'skipped', missing: 'ok', 'not today': 'skipped',
  });
  expect(status).toBe(200);
});

it('runs a job that was waiting once the job it needs succeeds in the same delivery', async () => {
  record('prices', 'retryable');
  record('net worth', 'retryable');
  await recover(job('prices'), job('net worth', { requires: 'prices' }));
  expect(order).toEqual(['prices', 'net worth']);
});

it('runs a waiting job in the first delivery that gets its price sweep through, minutes after it began to wait', async () => {
  vi.setSystemTime(new Date('2026-12-23T11:49:30Z'));
  record('prices', 'retryable', '11:39');
  record('net worth', 'retryable', '11:39');
  runs.set('net worth', { ...runs.get('net worth')!, finishedAt: null, attempts: 0, reason: 'Waiting for prices', startedAt: new Date('2026-12-23T11:47:00Z') });
  await recover(job('prices'), job('net worth', { requires: 'prices' }));
  expect(order).toEqual(['prices', 'net worth']);
});

it('reads the records again after a job another run had already taken', async () => {
  const taken = job('prices', { step: 'skipped', work: () => record('prices', 'complete', '13:14') });
  record('prices', 'retryable');
  await recover(taken, job('net worth', { requires: 'prices' }));
  expect(order).toEqual(['prices', 'net worth']);
});

it.each(['15:02', '15:15', '16:10'])('says once, on the last delivery at %s, that a job never got the one it needs', async (clock) => {
  vi.setSystemTime(new Date(`2026-12-23T${clock}:00Z`));
  record('prices', 'blocked');
  await recover(job('prices'), job('net worth', { requires: 'prices' }));
  const reason = 'Not run: it needs prices, which has not succeeded today';
  expect(alertJobStopped).toHaveBeenCalledExactlyOnceWith({ job: 'net worth', attempts: null, reason, retryable: true });
  expect(runs.get('net worth')).toMatchObject({ trigger: 'recovery', reason });
  // Vercel can deliver a cron twice.
  await recover(job('prices'), job('net worth', { requires: 'prices' }));
  expect(alertJobStopped).toHaveBeenCalledOnce();
});

it.each(['15:02', '15:15', '16:10'])('alerts for every job the last delivery at %s has no time for, without waiting on each alert', async (clock) => {
  vi.setSystemTime(new Date(`2026-12-23T${clock}:00Z`));
  let release = () => {};
  alertJobStopped.mockReturnValue(new Promise<void>((resolve) => { release = resolve; }));
  const jobs = [
    job('slow', { work: () => void vi.advanceTimersByTime(240_000) }),
    job('long', { needsSeconds: 120 }), job('longer', { needsSeconds: 160 }),
  ];
  const delivery = recover(...jobs);
  await vi.waitFor(() => expect(alertJobStopped).toHaveBeenCalledTimes(2));
  release();
  expect((await delivery).steps).toEqual({ slow: 'ok', long: 'deferred', longer: 'deferred' });
  await recover(...jobs);
  expect(alertJobStopped).toHaveBeenCalledTimes(2);
});

it("does not quote an earlier day's failure or count its attempts", async () => {
  vi.setSystemTime(new Date('2026-12-24T15:15:00Z'));
  record('long', 'retryable');
  runs.set('long', { ...runs.get('long')!, reason: 'A request timed out', attempts: 5 });
  await recover(job('slow', { work: () => void vi.advanceTimersByTime(240_000) }), job('long', { needsSeconds: 120 }));
  expect(alertJobStopped).toHaveBeenCalledExactlyOnceWith({
    job: 'long', attempts: null, reason: 'Recovery had no time left to run it', retryable: true,
  });
});

it('leaves a waiting job to the delivery that is running the one it needs', async () => {
  vi.setSystemTime(new Date('2026-12-23T15:06:00Z'));
  record('prices', 'running', '15:05');
  record('net worth', 'retryable', '11:39');
  await recover(job('prices'), job('net worth', { requires: 'prices' }));
  expect(recordJobGivenUp).not.toHaveBeenCalled();
  expect(alertJobStopped).not.toHaveBeenCalled();
});

it('alerts only when its own last word was kept, or when none could be written', async () => {
  vi.setSystemTime(new Date('2026-12-23T15:15:00Z'));
  silenceConsolePrefixes('error', ['[net worth] job not-run record failed']);
  record('prices', 'blocked');
  const deliver = () => recover(job('prices'), job('net worth', { requires: 'prices' }));
  recordJobGivenUp.mockResolvedValueOnce(false);
  await deliver();
  expect(alertJobStopped).not.toHaveBeenCalled();
  recordJobGivenUp.mockRejectedValueOnce(new Error('offline'));
  await deliver();
  expect(alertJobStopped).toHaveBeenCalledOnce();
});

it('keeps a job waiting while the job it needs still fails, and answers 500', async () => {
  silenceConsolePrefixes('error', ['[prices] batch step failed']);
  record('prices', 'retryable');
  record('net worth', 'retryable');
  const down = job('prices', { work: () => { throw new Error('still down'); } });
  expect(await recover(down, job('net worth', { requires: 'prices' }))).toEqual({
    status: 500, steps: { prices: 'failed', 'net worth': 'skipped' },
  });
});

it('leaves a job owed when too little of the invocation is left to finish it', async () => {
  const { steps } = await recover(
    job('slow', { work: () => void vi.advanceTimersByTime(240_000) }),
    job('long', { needsSeconds: 120 }),
    job('short', { needsSeconds: 30 }),
  );
  expect(steps).toEqual({ slow: 'ok', long: 'deferred', short: 'ok' });
  expect(alertJobStopped).not.toHaveBeenCalled();
});

it('alerts when the last delivery of the day has no time for a job', async () => {
  vi.setSystemTime(new Date('2026-12-23T15:15:00Z'));
  record('long', 'retryable', '13:15');
  runs.set('long', { ...runs.get('long')!, reason: 'A request timed out', attempts: 3 });
  await recover(
    job('slow', { work: () => void vi.advanceTimersByTime(240_000) }),
    job('long', { needsSeconds: 120 }),
  );
  expect(alertJobStopped).toHaveBeenCalledExactlyOnceWith({
    job: 'long', attempts: 3, retryable: true,
    reason: 'Not retried for lack of time. It last failed with: A request timed out',
  });
});

it('always runs a job that keeps its own record, even when the records cannot be read', async () => {
  readJobRuns.mockRejectedValue(new Error('no database'));
  const own: CronJob = { ...job('sde'), laterToday: { mode: 'self', primary: '11:30', justification: 'test' } };
  await expect(recover(own, job('prices'))).rejects.toThrow('no database');
  expect(order).toEqual(['sde']);
});
