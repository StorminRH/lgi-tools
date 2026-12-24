import { describe, expect, it } from 'vitest';
import { completedToday, planJobRecovery, type JobAttempt } from './recovery-schedule';

const at = (clock: string, day = '2026-12-23') => new Date(`${day}T${clock}:00Z`);
const run = (clock: string, result: JobAttempt['result'], trigger: JobAttempt['trigger'] = 'primary'): JobAttempt =>
  ({ startedAt: at(clock), result, trigger, finishedAt: result === 'running' ? null : at(clock) });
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
    expect(plan(null, '12:36')).toMatchObject({ due: false, state: 'Scheduled' });
    expect(plan(null, '12:41')).toEqual({ due: true, state: 'Missed', next: '12-23T12:41' });
    // A standalone job never waits for an earlier step of the batch.
    expect(planJobRecovery(null, '11:32', at('12:32').getTime())).toMatchObject({ due: true, state: 'Missed' });
    expect(plan(null, '18:00')).toEqual({ due: true, state: 'Missed', next: TOMORROW });
  });

  it('ignores yesterday, and a manual run from before the scheduled hour', () => {
    const yesterday = { ...run('12:07', 'complete'), startedAt: at('12:07', '2026-12-22') };
    expect(plan(yesterday, '12:40')).toMatchObject({ due: false, state: 'Scheduled' });
    expect(plan(yesterday, '12:41')).toMatchObject({ due: true, state: 'Missed' });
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
    expect(plan(failed, '12:37')).toEqual({ due: false, state: 'Retry pending', next: '12-23T12:38' });
    expect(plan(failed, '12:38')).toEqual({ due: true, state: 'Retry pending', next: '12-23T12:38' });
    expect(plan(failed, '13:20')).toEqual({ due: true, state: 'Retry pending', next: '12-23T13:20' });
  });

  it('counts a run with no result as going for five minutes and as dead after that', () => {
    expect(plan(run('12:28', 'running'), '12:32')).toMatchObject({ due: false, state: 'Running' });
    // Nothing was refused, so a dead run does not wait out the ten minutes a failure does.
    expect(plan(run('12:28', 'running'), '12:33')).toMatchObject({ due: true, state: 'Interrupted' });
    expect(plan(run('11:36', 'running'), '11:45')).toMatchObject({ due: true, state: 'Interrupted' });
  });

  it('measures the ten minutes from the end of the run, not its start', () => {
    const slow = { ...run('12:00', 'retryable'), finishedAt: at('12:04') };
    expect(plan(slow, '12:13')).toMatchObject({ due: false, next: '12-23T12:14' });
    expect(plan(slow, '12:14')).toMatchObject({ due: true });
  });

  it('lets a job that was only waiting run at once', () => {
    const waiting = { ...run('11:39', 'retryable'), finishedAt: null };
    expect(plan(waiting, '11:45')).toEqual({ due: true, state: 'Retry pending', next: '12-23T11:45' });
  });

  it('is exhausted once the last slot has been used or can no longer arrive', () => {
    expect(plan(run('13:16', 'retryable', 'recovery'), '13:30')).toMatchObject({ state: 'Retry pending', next: '12-23T15:15' });
    expect(plan(run('15:16', 'retryable', 'recovery'), '15:20')).toEqual({ due: false, state: 'Exhausted', next: TOMORROW });
    expect(plan(run('12:07', 'retryable'), '16:30')).toMatchObject({ state: 'Exhausted', next: TOMORROW });
  });
});

it.each(['15:00', '15:05', '15:15', '15:59'])('owes nothing to a repeat of the last delivery once it ran at %s', (clock) => {
  expect(plan(run(clock, 'retryable', 'recovery'), '16:12')).toEqual({ due: false, state: 'Exhausted', next: TOMORROW });
  expect(plan(run(clock, 'running', 'recovery'), '16:12')).toMatchObject({ due: false, state: 'Exhausted' });
});

it('counts an early run in the 15:00 hour as the last slot, and an earlier one as the slot before it', () => {
  expect(plan(run('15:05', 'retryable', 'recovery'), '15:08')).toEqual({ due: false, state: 'Exhausted', next: TOMORROW });
  expect(plan(run('13:05', 'retryable', 'recovery'), '13:08')).toMatchObject({ state: 'Retry pending', next: '12-23T13:15' });
});

describe('a weekly job', () => {
  // 21 December 2026 is a Monday.
  const weekly = (attempt: JobAttempt | null, day: string, clock: string) => {
    const { due, state, next } = planJobRecovery(attempt, '11:36', at(clock, day).getTime(), 1);
    return { due, state, next: next.toISOString().slice(5, 16) };
  };
  const monday = (result: JobAttempt['result']): JobAttempt =>
    ({ startedAt: at('15:16', '2026-12-21'), finishedAt: at('15:17', '2026-12-21'), result, trigger: 'recovery' });

  it('is retried on its own day and waits for the next one after that', () => {
    const failed = { ...monday('retryable'), startedAt: at('12:07', '2026-12-21'), finishedAt: at('12:08', '2026-12-21') };
    expect(weekly(failed, '2026-12-21', '13:15')).toEqual({ due: true, state: 'Retry pending', next: '12-21T13:15' });
    expect(weekly(failed, '2026-12-22', '12:40')).toEqual({ due: false, state: 'Exhausted', next: '12-28T11:36' });
    expect(weekly(null, '2026-12-22', '12:40')).toEqual({ due: false, state: 'Missed', next: '12-28T11:36' });
  });

  it('keeps the result of its last day all week', () => {
    expect(weekly(monday('complete'), '2026-12-27', '18:00')).toEqual({ due: false, state: 'Complete', next: '12-28T11:36' });
    expect(weekly(monday('blocked'), '2026-12-23', '09:00')).toMatchObject({ due: false, state: 'Needs attention' });
  });
});

it('says whether a job another one needs has succeeded today', () => {
  const now = at('12:45').getTime();
  expect(completedToday(run('12:07', 'complete'), '11:36', now)).toBe(true);
  expect(completedToday(run('12:07', 'retryable'), '11:36', now)).toBe(false);
  expect(completedToday(null, '11:36', now)).toBe(false);
});
