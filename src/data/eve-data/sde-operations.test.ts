import { expect, it } from 'vitest';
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
  expect(recoveryPlan(failed, time('15:21'))).toMatchObject({
    due: false, nextOpportunity: '2026-12-21T11:30:00.000Z', retryState: 'Exhausted',
  });
});
