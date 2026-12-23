import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { JobRun } from '@/data/job-runs/queries';
import { silenceConsolePrefixes } from '@/lib/__tests__/console-tags';
import { cronRequest, TEST_CRON_SECRET } from '@/lib/__tests__/route-requests';

const readJobRuns = vi.hoisted(() => vi.fn());
vi.mock('@/data/job-runs/queries', () => ({ readJobRuns }));
const alertJobStopped = vi.hoisted(() => vi.fn());
vi.mock('@/lib/alerts', () => ({ alertJobStopped }));
vi.mock('@/db', () => ({ directClient: {} }));
vi.mock('@/data/telemetry/log', () => ({ logUsageEvent: vi.fn() }));
vi.mock('next/server', () => ({ after: vi.fn(), connection: async () => {} }));

import type { CronBatchResponse } from './api-contract';
import type { CronJob } from './cron-gate';
import { defineRecoveryRoute } from './job-recovery';

const ROUTE = '/api/cron/recover';
const runs = new Map<string, JobRun>();
let order: string[];

function record(job: string, result: JobRun['result'], clock = '12:28') {
  runs.set(job, {
    job, result, startedAt: new Date(`2026-12-23T${clock}:00Z`), trigger: 'primary',
    finishedAt: null, attempts: 1, reason: null, lastSuccessAt: null,
  });
}

/** A job that records what it did, as the gate does. */
function job(name: string, options: { requires?: string; needsSeconds?: number; due?: boolean; work?: () => void } = {}): CronJob {
  return {
    name,
    due: () => options.due ?? true,
    requires: options.requires,
    laterToday: { mode: 'recover', primary: '11:36', needsSeconds: options.needsSeconds ?? 60 },
    run: async (trigger) => {
      expect(trigger).toBe('recovery');
      order.push(name);
      options.work?.();
      record(name, 'complete', '13:15');
      return new Response();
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

it('reruns failed, dead and missing jobs and leaves the rest alone', async () => {
  record('failed', 'retryable');
  record('dead', 'running');
  record('done', 'complete');
  record('blocked', 'blocked');
  const { status, steps } = await recover(
    job('failed'), job('dead'), job('done'), job('blocked'), job('missing'), job('not today', { due: false }),
  );
  expect(order).toEqual(['failed', 'dead', 'missing']);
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
