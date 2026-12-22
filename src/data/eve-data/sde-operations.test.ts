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

it('resets at midnight UTC and counts an early primary in the new day', () => {
  expect(recoveryPlan(attempt, Date.parse('2026-12-21T00:00:00Z'))).toMatchObject({
    due: false, attempts: 0, retryState: 'Scheduled', nextOpportunity: '2026-12-21T11:30:00.000Z',
  });
  const early = { ...attempt, startedAt: '2026-12-20T11:07:00.000Z', result: 'complete' as const };
  expect(recoveryPlan(early, time('12:05'))).toMatchObject({ due: false, attempts: 1, retryState: 'Complete' });
});

it.each(['retry', 'rollback'] as const)('keeps today open after a %s before the primary hour', trigger => {
  const early = { ...attempt, trigger, startedAt: '2026-12-20T02:00:00.000Z', result: 'complete' as const };
  expect(recoveryPlan(early, time('03:00'))).toMatchObject({
    due: false, retryState: 'Complete', nextOpportunity: '2026-12-20T11:30:00.000Z',
  });
  expect(recoveryPlan(early, time('11:45'))).toMatchObject({ due: true, attempts: 1, retryState: 'Retry pending' });
});

it('continues recovery after a failed rollback without replaying it', () => {
  const failed = { ...attempt, trigger: 'rollback' as const, startedAt: '2026-12-20T12:00:00.000Z', result: 'blocked' as const };
  expect(recoveryPlan(failed, time('12:01'))).toMatchObject({
    due: false, retryState: 'Needs attention', nextOpportunity: '2026-12-20T12:15:00.000Z',
  });
  expect(recoveryPlan(failed, time('12:15')).due).toBe(true);
  expect(recoveryPlan({ ...failed, result: 'complete' }, time('12:15')).due).toBe(false);
});

it('distinguishes an interrupted attempt at the route deadline', () => {
  const deadline = Date.parse(attempt.startedAt) + SDE_MAX_DURATION_SECONDS * 1000;
  expect(recoveryPlan(attempt, deadline - 1).retryState).toBe('Running');
  expect(recoveryPlan(attempt, deadline).retryState).toBe('Interrupted');
});
