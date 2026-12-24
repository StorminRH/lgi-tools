import { DAILY_BATCH_PRIMARY, type UtcClock } from '@/config/daily-jobs';
import { DAY_MS, HOUR_MS } from './iso-date';

const MINUTE_MS = 60_000;

/** No cron route may run longer than this, so a run with no result after it has died. */
export const RUN_LIMIT_MS = 300_000;
/** A delivery that follows the end of a failed run this closely would meet the same fault. */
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
  /** Null while it runs, and for a job that was held back and never started. */
  readonly finishedAt: string | Date | null;
}

export interface JobPlan {
  /** A recovery delivery arriving now should run the job. */
  readonly due: boolean;
  readonly state: RecoveryState;
  /** When the next automatic run is expected. */
  readonly next: Date;
}

/**
 * A day's recovery slots, with the earliest moment a run can be that slot's.
 * Vercel may deliver from the start of the slot's hour until an hour after its
 * time. While the slot before it can still be arriving late, an early run is
 * taken to be that one, so only 15:15 opens early.
 */
export function recoverySlots(midnight: number): readonly { readonly at: number; readonly opens: number }[] {
  const times = RECOVERY_SLOTS.map((slot) => clockOn(midnight, slot));
  return times.map((at, index) => {
    const previous = times[index - 1];
    const hour = Math.floor(at / HOUR_MS) * HOUR_MS;
    return { at, opens: previous === undefined ? at : Math.min(at, Math.max(hour, previous + HOUR_MS)) };
  });
}

/** A slot stays open for an hour after its time, unless a recovery run has used it. */
function nextSlot(attempt: JobAttempt | null, from: number, midnight: number, now: number): number | undefined {
  const used = attempt?.trigger === 'recovery' ? startMs(attempt) : 0;
  return recoverySlots(midnight).find(
    ({ at, opens }) => at + HOUR_MS > Math.max(now, from) && opens > used,
  )?.at;
}

/** When a failed run may be repeated. One that died, or that never started, met no fault to wait out. */
function repeatFrom(attempt: JobAttempt): number {
  if (attempt.result === 'running' || attempt.finishedAt === null) return 0;
  return new Date(attempt.finishedAt).getTime() + RETRY_GAP_MS;
}

/** Whether a recovery run has already used the day's last slot, so a repeated delivery owes nothing. */
function usedLastSlot(attempt: JobAttempt, midnight: number): boolean {
  const last = recoverySlots(midnight).at(-1);
  return attempt.trigger === 'recovery' && last !== undefined && startMs(attempt) >= last.opens;
}

/** The latest day a job was due: today, or for a weekly job the last such weekday. */
function lastDueMidnight(weekday: number | undefined, now: number): number {
  const daysSince = weekday === undefined ? 0 : (new Date(now).getUTCDay() - weekday + 7) % 7;
  return utcMidnight(now) - daysSince * DAY_MS;
}

function failedState(attempt: JobAttempt, open: boolean): RecoveryState {
  if (!open) return 'Exhausted';
  return attempt.result === 'running' ? 'Interrupted' : 'Retry pending';
}

/**
 * What the recovery route owes one daily job. A failed or interrupted run is
 * due at the next delivery. A run nobody recorded is due only once its own
 * schedule can no longer deliver it, because Vercel often brings the primary
 * after the first recovery slot and the work would be done twice. A weekly job
 * is judged by its last due day and is never due on another.
 */
export function planJobRecovery(attempt: JobAttempt | null, primary: UtcClock, now: number, weekday?: number): JobPlan {
  const midnight = lastDueMidnight(weekday, now);
  const dueToday = midnight === utcMidnight(now);
  const primaryAt = clockOn(midnight, primary);
  const following = primaryAt + (weekday === undefined ? 1 : 7) * DAY_MS;
  // Vercel may also deliver early, but never before the hour itself.
  const latest = startedWithin(attempt, Math.floor(primaryAt / HOUR_MS) * HOUR_MS, now);
  const plan = (state: RecoveryState, next: number, due = false): JobPlan => ({ due: due && dueToday, state, next: new Date(next) });

  if (isStillRunning(latest, now)) return plan('Running', nextSlot(latest, 0, midnight, now) ?? following);
  if (latest?.result === 'complete') return plan('Complete', following);
  if (latest?.result === 'blocked') return plan('Needs attention', following);
  if (latest) {
    const from = repeatFrom(latest);
    const slot = nextSlot(latest, from, midnight, now);
    const due = now >= from && !usedLastSlot(latest, midnight);
    return plan(failedState(latest, slot !== undefined), Math.max(slot ?? following, now, from), due);
  }

  // The batch can arrive at the end of the delivery window. Later steps have
  // no start record while earlier ones are still using that invocation.
  const lateBy = primaryAt + HOUR_MS + (primary === DAILY_BATCH_PRIMARY ? RUN_LIMIT_MS : 0);
  if (now < lateBy) return plan('Scheduled', Math.max(primaryAt, now));
  const slot = nextSlot(null, lateBy, midnight, now);
  return plan('Missed', Math.max(slot ?? following, now), true);
}

/** Whether the job finished its work today, for a job that depends on it. */
export function completedToday(attempt: JobAttempt | null, primary: UtcClock, now: number): boolean {
  return planJobRecovery(attempt, primary, now).state === 'Complete';
}
