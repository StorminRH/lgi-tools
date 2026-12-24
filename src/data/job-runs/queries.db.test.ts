import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { createDbTestHarness } from '@/db/__tests__/support/db-test-harness';
import * as retry from '@/lib/neon-cold-start-retry';
import {
  finishJobRun, readJobRuns, recordJobGivenUp, recordJobNotRun, startJobRun, type JobRun, type JobStart, type RunClaim,
} from './queries';
import { jobRuns } from './schema';

const harness = await createDbTestHarness({ schema: 'test_job_runs', tables: ['job_runs'], steerDbProxy: true });

const JOB = 'cron:prices';
const PRIMARY: RunClaim = { trigger: 'primary' };
const start = (time: string, trigger: JobStart['trigger'] = 'primary'): JobStart =>
  ({ job: JOB, trigger, startedAt: new Date(time) });
const stored = async () => (await readJobRuns()).get(JOB);
const claim = (time: string, how: RunClaim = PRIMARY) => startJobRun(JOB, new Date(time), how);
/** A recovery run planned from the record as it is now, or as it was. */
const recover = async (time: string, replaces?: JobRun | null) =>
  claim(time, { trigger: 'recovery', replaces: replaces === undefined ? (await stored()) ?? null : replaces });

describe.skipIf(!harness.reachable)('job run records (real Postgres)', () => {
  beforeEach(async () => {
    await harness.db.delete(jobRuns);
  });

  it('counts the runs of one UTC day and starts again the next', async () => {
    const first = start('2026-12-23T12:28:00Z');
    expect(await claim('2026-12-23T12:28:00Z')).toBe(1);
    expect(await stored()).toMatchObject({ result: 'running', attempts: 1, finishedAt: null, lastSuccessAt: null });
    await finishJobRun(first, { result: 'retryable', reason: 'A request timed out' });
    expect(await stored()).toMatchObject({ result: 'retryable', reason: 'A request timed out', attempts: 1 });

    expect(await recover('2026-12-23T13:16:00Z')).toBe(2);
    expect(await stored()).toMatchObject({ result: 'running', reason: null, finishedAt: null, trigger: 'recovery' });
    await finishJobRun(start('2026-12-23T13:16:00Z', 'recovery'), { result: 'complete', reason: null });
    const { lastSuccessAt } = (await stored())!;
    expect(lastSuccessAt).toBeInstanceOf(Date);

    expect(await claim('2026-12-24T12:07:00Z')).toBe(1);
    expect((await stored())?.lastSuccessAt).toEqual(lastSuccessAt);
  });

  it('refuses a second start while a run is going, and lets one replace a run that died', async () => {
    await claim('2026-12-23T12:28:00Z');
    expect(await claim('2026-12-23T12:32:59Z')).toBeNull();
    // Even a second primary can arrive in the same millisecond.
    expect(await claim('2026-12-23T12:28:00Z')).toBeNull();
    expect(await recover('2026-12-23T12:28:00Z', null)).toBeNull();
    expect(await claim('2026-12-23T12:33:00Z')).toBe(2);
  });

  it('keeps a claim when the database accepted the write but its reply was lost', async () => {
    const repeat = vi.spyOn(retry, 'withColdStartRetry').mockImplementationOnce(async (write) => {
      await write();
      return write();
    });
    onTestFinished(() => { repeat.mockRestore(); });
    expect(await claim('2026-12-23T12:28:00Z')).toBe(1);
    expect(repeat).toHaveBeenCalledOnce();
    expect(await stored()).toMatchObject({ attempts: 1, result: 'running' });
  });

  it('lets only one of two simultaneous recoveries claim the same failed run', async () => {
    await finishJobRun(start('2026-12-23T12:28:00Z'), { result: 'retryable', reason: 'A request timed out' });
    const planned = (await stored())!;
    const deliver = () => recover('2026-12-23T13:15:00Z', planned);
    expect((await Promise.all([deliver(), deliver()])).toSorted()).toEqual([2, null]);
  });

  it('refuses a recovery run when the job has moved on since it was planned', async () => {
    const run = start('2026-12-23T12:28:00Z');
    expect(await recover('2026-12-23T12:45:00Z', null)).toBe(1);
    await harness.db.delete(jobRuns);

    await claim('2026-12-23T12:28:00Z');
    const planned = (await stored())!;
    for (const result of ['complete', 'blocked'] as const) {
      await finishJobRun(run, { result, reason: null });
      expect(await recover('2026-12-23T12:45:00Z', planned)).toBeNull();
      expect(await recover('2026-12-23T12:45:00Z', null)).toBeNull();
      expect(await stored()).toMatchObject({ result, attempts: 1 });
    }
  });

  it('ignores the late end of a run that a newer one replaced', async () => {
    await claim('2026-12-23T12:28:00Z');
    await recover('2026-12-23T12:45:00Z');
    await finishJobRun(start('2026-12-23T12:28:00Z'), { result: 'complete', reason: null });
    expect(await stored()).toMatchObject({ result: 'running', trigger: 'recovery' });
  });

  it('keeps an end whose start was never written', async () => {
    await finishJobRun(start('2026-12-23T12:28:00Z'), { result: 'complete', reason: null });
    expect(await stored()).toMatchObject({ result: 'complete', attempts: 1 });
  });

  it('records a job that was held back without an end or an attempt', async () => {
    await recordJobNotRun(start('2026-12-23T12:28:00Z'), 'Waiting for cron:prices');
    expect(await stored()).toMatchObject({
      result: 'retryable', reason: 'Waiting for cron:prices', attempts: 0, finishedAt: null,
    });
    expect(await recover('2026-12-23T13:15:00Z')).toBe(1);
  });

  it('lets one of two deliveries that read the same record give up on a job', async () => {
    const giveUp = (planned: JobRun | null, clock = '15:15:00') =>
      recordJobGivenUp(start(`2026-12-23T${clock}Z`, 'recovery'), 'Not run', planned);
    // Nothing was recorded yet, and both arrive in the same millisecond.
    expect((await Promise.all([giveUp(null), giveUp(null)])).toSorted()).toEqual([false, true]);

    await harness.db.delete(jobRuns);
    await recordJobNotRun(start('2026-12-23T12:28:00Z'), 'Waiting for cron:prices');
    const planned = (await stored())!;
    expect((await Promise.all([giveUp(planned), giveUp(planned)])).toSorted()).toEqual([false, true]);
    // A stale read cannot take the record back, nor replace a run that has started since.
    expect(await giveUp(planned, '15:16:00')).toBe(false);
    await claim('2026-12-23T15:17:00Z');
    expect(await giveUp(planned, '15:18:00')).toBe(false);
    expect(await stored()).toMatchObject({ result: 'running' });
  });

  it('never puts that note over a run that is going or has settled the day', async () => {
    const run = start('2026-12-23T12:28:00Z', 'recovery');
    const waiting = () => recordJobNotRun(start('2026-12-23T12:29:00Z'), 'Waiting for cron:prices');
    await recover('2026-12-23T12:28:00Z');
    await waiting();
    expect(await stored()).toMatchObject({ result: 'running', trigger: 'recovery' });
    await finishJobRun(run, { result: 'complete', reason: null });
    await waiting();
    expect(await stored()).toMatchObject({ result: 'complete', reason: null });

    await recordJobNotRun(start('2026-12-24T12:07:00Z'), 'Waiting for cron:prices');
    expect(await stored()).toMatchObject({ result: 'retryable', attempts: 0, lastSuccessAt: expect.any(Date) });
  });
});
