import type { UtcClock } from '@/config/daily-jobs';
import { DAY_MS, HOUR_MS } from './iso-date';

const MINUTE_MS = 60_000;

/** No cron route may run longer than this, so a run with no result after it has died. */
export const RUN_LIMIT_MS = 300_000;
/** A delivery that follows a failure this closely would meet the same fault. */
const RETRY_GAP_MS = 10 * MINUTE_MS;

const minuteOfDay = (clock: string): number => {
  const [hours, minutes] = clock.split(':');
  return Number(hours) * 60 + Number(minutes);
};

/** When Vercel is asked to deliver the recovery route, UTC. vercel.json holds the same four times. */
export const RECOVERY_SLOTS = ['11:45', '12:15', '13:15', '15:15'] as const satisfies readonly UtcClock[];

export type RunResult = 'running' | 'complete' | 'retryable' | 'blocked';
export type RecoveryState =
  | 'Running' | 'Scheduled' | 'Missed' | 'Complete' | 'Needs attention' | 'Interrupted' | 'Retry pending' | 'Exhausted';

export type Started = { readonly startedAt: string | Date };

const startMs = (run: Started): number => new Date(run.startedAt).getTime();

export function utcMidnight(now: number): number {
  return Math.floor(now / DAY_MS) * DAY_MS;
}

export function clockOn(midnight: number, clock: UtcClock): number {
  return midnight + minuteOfDay(clock) * MINUTE_MS;
}

/** A run that died without a result counts as running until its time limit has passed. */
export function isStillRunning(run: (Started & { readonly result: RunResult }) | null, now: number): boolean {
  return run?.result === 'running' && now - startMs(run) < RUN_LIMIT_MS;
}

/** The run, if it started in this span. */
export function startedWithin<T extends Started>(run: T | null | undefined, from: number, now: number): T | null {
  if (!run) return null;
  const started = startMs(run);
  return started >= from && started <= now ? run : null;
}

export interface JobAttempt extends Started {
  readonly result: RunResult;
  readonly trigger: 'primary' | 'recovery';
}

export interface JobPlan {
  /** A recovery delivery arriving now should run the job. */
  readonly due: boolean;
  readonly state: RecoveryState;
  /** When the next automatic run is expected. */
  readonly next: Date;
}

/** Vercel delivers a daily cron up to an hour late, so a slot stays open that long unless a recovery run has used it. */
function nextSlot(attempt: JobAttempt | null, from: number, midnight: number, now: number): number | undefined {
  const used = attempt?.trigger === 'recovery' ? startMs(attempt) : 0;
  return RECOVERY_SLOTS.map((slot) => clockOn(midnight, slot)).find(
    (slot) => slot + HOUR_MS > Math.max(now, from) && slot > used,
  );
}

function failedState(attempt: JobAttempt, open: boolean): RecoveryState {
  if (!open) return 'Exhausted';
  return attempt.result === 'running' ? 'Interrupted' : 'Retry pending';
}

/**
 * What the recovery route owes one daily job. A failed or interrupted run is
 * due at the next delivery. A run nobody recorded is due only once its own
 * schedule can no longer deliver it, because Vercel often brings the primary
 * after the first recovery slot and the work would be done twice.
 */
export function planJobRecovery(attempt: JobAttempt | null, primary: UtcClock, now: number): JobPlan {
  const midnight = utcMidnight(now);
  const primaryAt = clockOn(midnight, primary);
  const tomorrow = primaryAt + DAY_MS;
  // Vercel may also deliver early, but never before the hour itself.
  const today = startedWithin(attempt, Math.floor(primaryAt / HOUR_MS) * HOUR_MS, now);
  const plan = (state: RecoveryState, next: number, due = false): JobPlan => ({ due, state, next: new Date(next) });

  if (isStillRunning(today, now)) return plan('Running', nextSlot(today, 0, midnight, now) ?? tomorrow);
  if (today?.result === 'complete') return plan('Complete', tomorrow);
  if (today?.result === 'blocked') return plan('Needs attention', tomorrow);
  if (today) {
    const slot = nextSlot(today, 0, midnight, now);
    return plan(failedState(today, slot !== undefined), Math.max(slot ?? tomorrow, now), now - startMs(today) >= RETRY_GAP_MS);
  }

  const lateBy = primaryAt + HOUR_MS;
  if (now < lateBy) return plan('Scheduled', Math.max(primaryAt, now));
  const slot = nextSlot(null, lateBy, midnight, now);
  return plan('Missed', Math.max(slot ?? tomorrow, now), true);
}

/** Whether the job finished its work today, for a job that depends on it. */
export function completedToday(attempt: JobAttempt | null, primary: UtcClock, now: number): boolean {
  return planJobRecovery(attempt, primary, now).state === 'Complete';
}
