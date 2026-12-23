import { beforeEach, expect, it } from 'vitest';
import { createDbTestHarness } from '@/db/__tests__/support/db-test-harness';
import { finishJobRun, readJobRuns, recordJobWaiting, startJobRun, type JobStart } from './queries';
import { jobRuns } from './schema';

const harness = await createDbTestHarness({ schema: 'test_job_runs', tables: ['job_runs'], steerDbProxy: true });

const start = (time: string, trigger: JobStart['trigger'] = 'primary'): JobStart =>
  ({ job: 'cron:prices', trigger, startedAt: new Date(time) });
const stored = async () => (await readJobRuns()).get('cron:prices');

beforeEach(async () => {
  await harness.db.delete(jobRuns);
});

it('counts the runs of one UTC day and starts again the next', async () => {
  const first = start('2026-12-23T12:28:00Z');
  expect(await startJobRun(first)).toBe(1);
  expect(await stored()).toMatchObject({ result: 'running', attempts: 1, finishedAt: null, lastSuccessAt: null });
  await finishJobRun(first, { result: 'retryable', reason: 'A request timed out' });
  expect(await stored()).toMatchObject({ result: 'retryable', reason: 'A request timed out', attempts: 1 });

  const second = start('2026-12-23T13:16:00Z', 'recovery');
  expect(await startJobRun(second)).toBe(2);
  expect(await stored()).toMatchObject({ result: 'running', reason: null, finishedAt: null, trigger: 'recovery' });
  await finishJobRun(second, { result: 'complete', reason: null });
  const { lastSuccessAt } = (await stored())!;
  expect(lastSuccessAt).toBeInstanceOf(Date);

  expect(await startJobRun(start('2026-12-24T12:07:00Z'))).toBe(1);
  expect((await stored())?.lastSuccessAt).toEqual(lastSuccessAt);
});

it('refuses a second start while a run is going, and lets one replace a run that died', async () => {
  await startJobRun(start('2026-12-23T12:28:00Z'));
  expect(await startJobRun(start('2026-12-23T12:32:59Z', 'recovery'))).toBeNull();
  // A retried write of the same start is the same run.
  expect(await startJobRun(start('2026-12-23T12:28:00Z'))).toBe(1);
  expect(await startJobRun(start('2026-12-23T12:33:00Z', 'recovery'))).toBe(2);
});

it('ignores the late end of a run that a newer one replaced', async () => {
  const died = start('2026-12-23T12:28:00Z');
  await startJobRun(died);
  await startJobRun(start('2026-12-23T12:45:00Z', 'recovery'));
  await finishJobRun(died, { result: 'complete', reason: null });
  expect(await stored()).toMatchObject({ result: 'running', trigger: 'recovery' });
});

it('keeps an end whose start was never written', async () => {
  await finishJobRun(start('2026-12-23T12:28:00Z'), { result: 'complete', reason: null });
  expect(await stored()).toMatchObject({ result: 'complete', attempts: 1 });
});

it('records a job waiting for another without using up an attempt', async () => {
  await recordJobWaiting(start('2026-12-23T12:28:00Z'), 'cron:prices');
  expect(await stored()).toMatchObject({ result: 'retryable', reason: 'Waiting for cron:prices', attempts: 0 });
  expect(await startJobRun(start('2026-12-23T13:15:00Z', 'recovery'))).toBe(1);
});
