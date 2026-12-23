import { expect, test } from 'vitest';
import type { JobRun } from './queries';
import { describeJobRun, describeSdeRun } from './records';

const startedAt = new Date('2026-12-23T12:07:00Z');
const NOW = new Date('2026-12-23T12:30:00Z').getTime();
const run = (changes: Partial<JobRun>): JobRun => ({
  job: 'cron:prices', claimId: null, trigger: 'primary', result: 'complete', reason: null, attempts: 1,
  startedAt, finishedAt: null, lastSuccessAt: null, ...changes,
});

test('describes a failed run with a try still due, and one that died without a reason of its own', () => {
  expect(describeJobRun(run({ result: 'retryable', reason: 'A request timed out' }), { primary: '11:36' }, NOW)).toEqual({
    state: 'Retry pending', reason: 'A request timed out', attempts: 1, startedAt, next: new Date(NOW),
  });
  expect(describeJobRun(run({ result: 'running' }), { primary: '11:36' }, NOW).reason).toBe('The run stopped before it finished');
  expect(describeJobRun(run({ result: 'running' }), { primary: '11:36' }, startedAt.getTime() + 1_000)).toMatchObject({ state: 'Running', reason: null });
});

test('does not promise a weekly job another try before its next day', () => {
  const failed = run({ job: 'cron:wh-statics', result: 'retryable', reason: 'A request timed out', startedAt: new Date('2026-12-21T15:16:00Z') });
  expect(describeJobRun(failed, { primary: '11:36', weekday: 1 }, new Date('2026-12-22T12:40:00Z').getTime())).toMatchObject({
    state: 'Exhausted', next: new Date('2026-12-28T11:36:00Z'),
  });
});

test("describes the SDE's own record, once there is one", () => {
  const sde = {
    startedAt: startedAt.toISOString(), retryState: 'Exhausted', attempts: 5,
    lastCheck: { startedAt: startedAt.toISOString(), result: 'retryable', reason: 'Download timed out' },
    nextOpportunity: '2026-12-24T11:30:00.000Z',
  } as const;
  expect(describeSdeRun({ ...sde, startedAt: null })).toBeNull();
  expect(describeSdeRun(sde)).toEqual({
    state: 'Exhausted', reason: 'Download timed out', attempts: 5, startedAt, next: new Date('2026-12-24T11:30:00Z'),
  });
  expect(describeSdeRun({ ...sde, retryState: 'Interrupted' })?.reason).toBe('The run stopped before it finished');
  // A rollback replaces the attempt but keeps the check before it, which is what this describes.
  const rolledBack = { ...sde, startedAt: '2026-12-23T18:00:00.000Z' };
  expect(describeSdeRun(rolledBack)).toMatchObject({ reason: 'Download timed out', startedAt });
  expect(describeSdeRun({ ...rolledBack, retryState: 'Complete' })?.reason).toBeNull();
  expect(describeSdeRun({ ...rolledBack, retryState: 'Running' })).toMatchObject({
    reason: null, startedAt: new Date('2026-12-23T18:00:00Z'),
  });
  expect(describeSdeRun({ ...rolledBack, lastCheck: null })?.reason).toBeNull();
});
