import { expect, test } from 'vitest';
import type { JobRun } from './queries';
import { describeJobRun, describeSdeRun } from './records';

const startedAt = new Date('2026-12-23T12:07:00Z');
const NOW = new Date('2026-12-23T12:30:00Z').getTime();
const run = (changes: Partial<JobRun>): JobRun => ({
  job: 'cron:prices', trigger: 'primary', result: 'complete', reason: null, attempts: 1,
  startedAt, finishedAt: null, lastSuccessAt: null, ...changes,
});

test('describes a failed run with a try still due, and one that died without a reason of its own', () => {
  expect(describeJobRun(run({ result: 'retryable', reason: 'A request timed out' }), '11:36', NOW)).toEqual({
    state: 'Retry pending', reason: 'A request timed out', attempts: 1, startedAt, next: new Date(NOW),
  });
  expect(describeJobRun(run({ result: 'running' }), '11:36', NOW).reason).toBe('The run stopped before it finished');
  expect(describeJobRun(run({ result: 'running' }), '11:36', startedAt.getTime() + 1_000)).toMatchObject({ state: 'Running', reason: null });
});

test("describes the SDE's own record, once there is one", () => {
  const sde = {
    startedAt: startedAt.toISOString(), retryState: 'Exhausted', reason: 'Download timed out', attempts: 5,
    nextOpportunity: '2026-12-24T11:30:00.000Z',
  } as const;
  expect(describeSdeRun({ ...sde, startedAt: null })).toBeNull();
  expect(describeSdeRun(sde)).toEqual({
    state: 'Exhausted', reason: 'Download timed out', attempts: 5, startedAt, next: new Date('2026-12-24T11:30:00Z'),
  });
  expect(describeSdeRun({ ...sde, retryState: 'Interrupted', reason: null })?.reason).toBe('The run stopped before it finished');
});
