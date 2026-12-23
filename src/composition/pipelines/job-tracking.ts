import { finishJobRun, startJobRun, type JobSettlement, type JobStart } from '@/data/job-runs/queries';
import type { FailureReason } from '@/lib/failure-reason';
import type { JobAttempt, UtcClock } from '@/lib/recovery-schedule';
import { RECOVERY_SLOTS } from '@/lib/recovery-schedule';
import { bestEffort } from '@/lib/best-effort';
import type { RetryPolicy } from '@/lib/retry-budget';

/** How a job is repeated when it fails. Every job states both halves, or says why it has none. */
export type JobRetryPolicy = {
  /** Repeats of single outbound requests while the job runs. */
  readonly requests: RetryPolicy | { readonly mode: 'none'; readonly justification: string };
  /** Reruns of the whole job later the same day. */
  readonly laterToday:
    | {
        readonly mode: 'recover';
        /** When Vercel is asked to deliver the job's own run, UTC. */
        readonly primary: UtcClock;
        /** Longest a normal run takes. The recovery route starts the job only with this much time left. */
        readonly needsSeconds: number;
      }
    | { readonly mode: 'self'; readonly justification: string };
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
 * its end is still recorded. A run that overlaps another leaves the record to
 * the one that holds it.
 */
export async function trackJobRun(
  job: string,
  policy: JobRetryPolicy['laterToday'],
  trigger: JobAttempt['trigger'],
): Promise<TrackedRun> {
  if (policy.mode === 'self') return UNTRACKED;
  const start: JobStart = { job, trigger, startedAt: new Date() };
  let attempt: number | null | undefined;
  await bestEffort(job, 'job start record', null, async () => {
    attempt = await startJobRun(start);
  });
  if (attempt === null) return UNTRACKED;
  return {
    attempt: attempt === undefined ? null : { attempt, maxAttempts: MAX_ATTEMPTS },
    settle: (failure) => bestEffort(job, 'job end record', null, () => finishJobRun(start, settlement(failure))),
  };
}
