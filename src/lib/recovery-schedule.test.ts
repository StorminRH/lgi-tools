import { describe, expect, it } from 'vitest';
import { completedToday, planJobRecovery, type JobAttempt } from './recovery-schedule';

const at = (clock: string, day = '2026-12-23') => new Date(`${day}T${clock}:00Z`);
const run = (clock: string, result: JobAttempt['result'], trigger: JobAttempt['trigger'] = 'primary'): JobAttempt =>
  ({ startedAt: at(clock), result, trigger });
const plan = (attempt: JobAttempt | null, clock: string) => {
  const { due, state, next } = planJobRecovery(attempt, '11:36', at(clock).getTime());
  return { due, state, next: next.toISOString().slice(5, 16) };
};
const TOMORROW = '12-24T11:36';

describe('a job nobody has recorded today', () => {
  it('is left to its own schedule until that can no longer deliver it', () => {
    expect(plan(null, '09:00')).toEqual({ due: false, state: 'Scheduled', next: '12-23T11:36' });
    // Vercel brought the 11:36 batch at 12:28 on 23 December, after a recovery slot had passed.
    expect(plan(null, '12:28')).toEqual({ due: false, state: 'Scheduled', next: '12-23T12:28' });
    expect(plan(null, '12:36')).toEqual({ due: true, state: 'Missed', next: '12-23T12:36' });
    expect(plan(null, '18:00')).toEqual({ due: true, state: 'Missed', next: TOMORROW });
  });

  it('ignores yesterday, and a manual run from before the scheduled hour', () => {
    const yesterday = { ...run('12:07', 'complete'), startedAt: at('12:07', '2026-12-22') };
    expect(plan(yesterday, '12:40')).toMatchObject({ due: true, state: 'Missed' });
    expect(plan(run('02:00', 'complete'), '12:00')).toMatchObject({ due: false, state: 'Scheduled' });
    expect(plan(run('11:05', 'complete'), '12:40')).toMatchObject({ due: false, state: 'Complete' });
  });
});

describe('a job that ran today', () => {
  it.each([['complete', 'Complete'], ['blocked', 'Needs attention']] as const)('leaves a %s run alone', (result, state) => {
    expect(plan(run('12:07', result), '13:15')).toEqual({ due: false, state, next: TOMORROW });
  });

  it('retries a failure at the next delivery, but not within ten minutes of it', () => {
    const failed = run('12:28', 'retryable');
    expect(plan(failed, '12:37')).toMatchObject({ due: false, state: 'Retry pending' });
    expect(plan(failed, '12:38')).toEqual({ due: true, state: 'Retry pending', next: '12-23T12:38' });
    expect(plan(failed, '13:20')).toEqual({ due: true, state: 'Retry pending', next: '12-23T13:20' });
  });

  it('counts a run with no result as going for five minutes and as dead after that', () => {
    expect(plan(run('12:28', 'running'), '12:32')).toMatchObject({ due: false, state: 'Running' });
    expect(plan(run('12:28', 'running'), '12:45')).toMatchObject({ due: true, state: 'Interrupted' });
  });

  it('is exhausted once the last slot has been used or can no longer arrive', () => {
    expect(plan(run('13:16', 'retryable', 'recovery'), '13:30')).toMatchObject({ state: 'Retry pending', next: '12-23T15:15' });
    expect(plan(run('15:16', 'retryable', 'recovery'), '15:20')).toEqual({ due: false, state: 'Exhausted', next: TOMORROW });
    expect(plan(run('12:07', 'retryable'), '16:30')).toMatchObject({ state: 'Exhausted', next: TOMORROW });
  });
});

it('says whether a job another one needs has succeeded today', () => {
  const now = at('12:45').getTime();
  expect(completedToday(run('12:07', 'complete'), '11:36', now)).toBe(true);
  expect(completedToday(run('12:07', 'retryable'), '11:36', now)).toBe(false);
  expect(completedToday(null, '11:36', now)).toBe(false);
});
