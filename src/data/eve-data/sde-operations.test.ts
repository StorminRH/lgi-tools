import { expect, it } from 'vitest';
import { SDE_MAX_DURATION_SECONDS } from '@/config/sde';
import { recoveryPlan, type SdeAttempt } from './sde-operations';

const attempt: SdeAttempt = {
  startedAt: '2026-12-20T11:30:00.000Z', lastSuccess: null, stage: 'publish',
  trigger: 'primary', attempts: 1, reason: null, releaseStatus: null, result: 'running',
};
const time = (clock: string) => Date.parse('2026-12-20T' + clock + ':00Z');

it.each(['11:45', '12:15', '13:15', '15:15'])('recovers missing and interrupted jobs once at %s UTC', clock => {
  const now = time(clock);
  expect(recoveryPlan(null, now).due).toBe(true);
  expect(recoveryPlan(attempt, now)).toMatchObject({ due: true, retryState: 'Interrupted' });
  const current = { ...attempt, startedAt: new Date(now).toISOString() };
  expect(recoveryPlan(current, now + 120_000)).toMatchObject({ due: false, retryState: 'Running' });
  expect(recoveryPlan({ ...current, result: 'retryable' }, now + 123_000).due).toBe(false);
});

it.each(['complete', 'blocked'] as const)('does not retry %s checks until tomorrow', result => {
  const prior = { ...attempt, result };
  expect(recoveryPlan(prior, time('11:45'))).toMatchObject({
    due: false, nextOpportunity: '2026-12-21T11:30:00.000Z',
    retryState: result === 'blocked' ? 'Needs attention' : 'Complete',
  });
  expect(recoveryPlan(prior, Date.parse('2026-12-21T11:45:00Z'))).toMatchObject({ due: true, attempts: 0 });
});

it('bounds the daily recovery budget in UTC and resets it before the next primary', () => {
  const failed = { ...attempt, result: 'retryable' as const };
  expect(recoveryPlan(null, time('11:29'))).toMatchObject({
    due: false, nextOpportunity: attempt.startedAt, retryState: 'Scheduled',
  });
  expect(recoveryPlan(failed, time('11:36'))).toMatchObject({
    due: false, nextOpportunity: '2026-12-20T11:45:00.000Z', retryState: 'Retry pending',
  });
  expect(recoveryPlan(failed, time('11:44')).due).toBe(false);
  expect(recoveryPlan(failed, time('12:05')).due).toBe(true);
  expect(recoveryPlan(null, time('23:59')).due).toBe(true);
  const last = { ...failed, startedAt: '2026-12-20T15:35:00.000Z' };
  expect(recoveryPlan(last, time('23:59'))).toMatchObject({
    due: false, nextOpportunity: '2026-12-21T11:30:00.000Z', retryState: 'Exhausted',
  });
});

it('lets the last delivery come early in its hour, and offers nothing after it', () => {
  const failed = { ...attempt, startedAt: '2026-12-20T13:16:00.000Z', result: 'retryable' as const };
  expect(recoveryPlan(failed, time('14:59'))).toMatchObject({ due: false, nextOpportunity: '2026-12-20T15:15:00.000Z' });
  expect(recoveryPlan(failed, time('15:05')).due).toBe(true);
  expect(recoveryPlan({ ...failed, startedAt: '2026-12-20T15:05:00.000Z' }, time('15:06'))).toMatchObject({
    due: false, retryState: 'Exhausted', nextOpportunity: '2026-12-21T11:30:00.000Z',
  });
});

it('resets at midnight UTC and rechecks after a primary that ran before the release', () => {
  expect(recoveryPlan(attempt, Date.parse('2026-12-21T00:00:00Z'))).toMatchObject({
    due: false, attempts: 0, retryState: 'Scheduled', nextOpportunity: '2026-12-21T11:30:00.000Z',
  });
  const early = { ...attempt, startedAt: '2026-12-20T11:07:00.000Z', result: 'complete' as const };
  expect(recoveryPlan(early, time('11:10'))).toMatchObject({
    due: false, retryState: 'Complete', nextOpportunity: '2026-12-20T11:45:00.000Z',
  });
  expect(recoveryPlan(early, time('11:45'))).toMatchObject({ due: true, attempts: 1, retryState: 'Retry pending' });
  const rechecked = { ...early, trigger: 'recovery' as const, startedAt: '2026-12-20T11:45:00.000Z' };
  expect(recoveryPlan(rechecked, time('12:15'))).toMatchObject({ due: false, retryState: 'Complete' });
});

it.each([['retry', 'Complete'], ['rollback', 'Scheduled']] as const)('keeps today open after a %s before the primary', (trigger, retryState) => {
  const early = { ...attempt, trigger, startedAt: '2026-12-20T02:00:00.000Z', result: 'complete' as const };
  expect(recoveryPlan(early, time('03:00'))).toMatchObject({
    due: false, retryState, nextOpportunity: '2026-12-20T11:30:00.000Z',
  });
  expect(recoveryPlan(early, time('11:45'))).toMatchObject({ due: true, attempts: 1, retryState: 'Retry pending' });
});

it.each(['blocked', 'complete'] as const)('plans recovery from the last release check after a %s rollback', result => {
  const rollback = { ...attempt, trigger: 'rollback' as const, startedAt: '2026-12-20T15:16:00.000Z', result };
  const after = (check: SdeAttempt['result']) => recoveryPlan(
    { ...rollback, lastCheck: { startedAt: attempt.startedAt, result: check, reason: null } }, time('15:20'),
  );
  // The last window stays open until a delivery uses it.
  expect(after('retryable')).toMatchObject({
    due: true, retryState: 'Retry pending', nextOpportunity: '2026-12-20T15:20:00.000Z',
  });
  const tomorrow = '2026-12-21T11:30:00.000Z';
  expect(after('complete')).toMatchObject({ due: false, retryState: 'Complete', nextOpportunity: tomorrow });
  expect(after('blocked')).toMatchObject({ due: false, retryState: 'Needs attention', nextOpportunity: tomorrow });
  expect(recoveryPlan(rollback, time('15:20')).due).toBe(true);
  expect(recoveryPlan({ ...rollback, result: 'running' }, time('15:20')).retryState).toBe('Running');
});

it('says a failed check is made again today only while a delivery is left to make it', () => {
  const failed = (clock: string, result: SdeAttempt['result']) => ({ ...attempt, startedAt: new Date(time(clock)).toISOString(), result });
  // Hobby can bring the primary at 11:05, before the release. Even a blocked check is then made again.
  expect(recoveryPlan(failed('11:05', 'blocked'), time('11:06')).retriesToday).toBe(true);
  expect(recoveryPlan(failed('11:45', 'retryable'), time('11:46')).retriesToday).toBe(true);
  expect(recoveryPlan(failed('11:45', 'blocked'), time('11:46')).retriesToday).toBe(false);
  expect(recoveryPlan(failed('15:16', 'retryable'), time('15:17')).retriesToday).toBe(false);
});

it('keeps showing an early check that is still running after 11:30', () => {
  const early = { ...attempt, startedAt: '2026-12-20T11:29:00.000Z' };
  expect(recoveryPlan(early, time('11:29')).retryState).toBe('Running');
  expect(recoveryPlan(early, time('11:31')).retryState).toBe('Running');
  expect(recoveryPlan(early, time('11:35'))).toMatchObject({ due: false, retryState: 'Interrupted' });
});

it('distinguishes an interrupted attempt at the route deadline', () => {
  const deadline = Date.parse(attempt.startedAt) + SDE_MAX_DURATION_SECONDS * 1000;
  expect(recoveryPlan(attempt, deadline - 1).retryState).toBe('Running');
  expect(recoveryPlan(attempt, deadline).retryState).toBe('Interrupted');
});
