import { finishJobRun, startJobRun, type JobSettlement, type RunClaim } from '@/data/job-runs/queries';
import type { FailureReason } from '@/lib/failure-reason';
import { DAILY_JOBS, type UtcClock } from '@/config/daily-jobs';
import { alertJobStopped } from '@/lib/alerts';
import { planJobRecovery, RECOVERY_SLOTS, type JobAttempt } from '@/lib/recovery-schedule';
import { bestEffort } from '@/lib/best-effort';
import { recordFailure, recordFailureDetail } from '@/lib/failure-report';
import type { RetryPolicy } from '@/lib/retry-budget';

/** How a job is repeated when it fails. Every job states both halves, or says why it has none. */
export type JobRetryPolicy = {
  /** Repeats of single outbound requests while the job runs. */
  readonly requests: RetryPolicy | { readonly mode: 'none'; readonly justification: string };
  /** Reruns of the whole job later the same day. */
  readonly laterToday: {
    /** When Vercel is asked to deliver the job's own run, UTC. */
    readonly primary: UtcClock;
  } & (
    | {
        readonly mode: 'recover';
        /** Longest a normal run takes. The recovery route starts the job only with this much time left. */
        readonly needsSeconds: number;
      }
    | { readonly mode: 'self'; readonly justification: string }
  );
};

/** One run's place in the job's record. */
export interface TrackedRun {
  /** The day's attempt number and the most a day allows, when the start was recorded. */
  readonly attempt: { readonly attempt: number; readonly maxAttempts: number } | null;
  readonly settle: (failure: FailureReason | null) => Promise<void>;
}

const UNTRACKED: TrackedRun = { attempt: null, settle: async () => {} };
const MAX_ATTEMPTS = 1 + RECOVERY_SLOTS.length;

function settlement(failure: FailureReason | null): JobSettlement {
  if (!failure) return { result: 'complete', reason: null };
  return { result: failure.retryable ? 'retryable' : 'blocked', reason: failure.reason };
}

/**
 * Records that a run started and returns how to record its end. The record
 * never stops the job: if the start cannot be written the run goes ahead and
 * its end is still recorded. Null means another run has the job, so this one
 * must not do the work again.
 */
export async function trackJobRun(
  job: string,
  policy: JobRetryPolicy['laterToday'],
  claim: RunClaim,
): Promise<TrackedRun | null> {
  if (policy.mode === 'self') return UNTRACKED;
  const start = { job, trigger: claim.trigger, startedAt: new Date() };
  let attempt: number | null | undefined;
  await bestEffort(job, 'job start record', null, async () => {
    attempt = await startJobRun(job, start.startedAt, claim);
  });
  if (attempt === null) return null;
  return {
    attempt: attempt === undefined ? null : { attempt, maxAttempts: MAX_ATTEMPTS },
    settle: (failure) => bestEffort(job, 'job end record', null, () => finishJobRun(start, settlement(failure))),
  };
}

/** One failed run, or a run that could not start. */
export interface JobFailure {
  readonly job: string;
  readonly primary: UtcClock;
  readonly trigger: JobAttempt['trigger'];
  readonly startedAt: Date;
  readonly failure: FailureReason;
  /** What was thrown, when the run did not finish. */
  readonly error?: unknown;
  readonly attempts: number | null;
  /** Said by a job that plans its own reruns. */
  readonly retriesToday?: boolean;
}

export function willRetryToday({ primary, trigger, startedAt, failure, retriesToday }: JobFailure): boolean {
  if (retriesToday !== undefined) return retriesToday;
  if (!failure.retryable) return false;
  const now = Date.now();
  return planJobRecovery({ trigger, startedAt, result: 'retryable', finishedAt: new Date(now) }, primary, now).state !== 'Exhausted';
}

/**
 * Stores a job's failure, and alerts once when nothing will retry it today:
 * its last recovery slot is used up, or a repeat would fail the same way.
 */
export async function reportJobFailure(info: JobFailure): Promise<void> {
  const { job, failure, error, attempts } = info;
  if (error === undefined) {
    await recordFailureDetail({ scope: job, step: 'run', attempts, ...failure, service: null, errorClass: 'partial_failure' });
  } else {
    await recordFailure(job, 'run', error, attempts);
  }
  if (willRetryToday(info)) return;
  const label = DAILY_JOBS.find((entry) => entry.name === job)?.label ?? job;
  await bestEffort(job, 'stopped alert', null, () => alertJobStopped({ job: label, attempts, ...failure }));
}
