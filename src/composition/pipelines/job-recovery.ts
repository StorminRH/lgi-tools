import type { CronBatchResponse, CronBatchStepStatus } from './api-contract';
import { readJobRuns, recordJobNotRun, type JobRun } from '@/data/job-runs/queries';
import { bestEffort } from '@/lib/best-effort';
import { completedToday, planJobRecovery, RUN_LIMIT_MS, startedWithin, utcMidnight } from '@/lib/recovery-schedule';
import { defineCronStepsRoute, runCronJob, type CronJob } from './cron-gate';
import { reportJobFailure, willRetryToday, type JobFailure } from './job-tracking';

/** Left at the end of the invocation for recording outcomes and sending queued cache expiry. */
const CLOSING_MS = 10_000;

type Runs = ReadonlyMap<string, JobRun>;

/** A job this delivery does not run. One it still owes says why. */
interface Held {
  readonly status: Extract<CronBatchStepStatus, 'skipped' | 'deferred'>;
  readonly owed?: string;
}

/** A job still waits while the one it needs has not succeeded today. */
function isWaiting(job: CronJob, jobs: readonly CronJob[], runs: Runs, now: number): boolean {
  const required = jobs.find((other) => other.name === job.requires);
  if (required?.laterToday.mode !== 'recover') return false;
  return !completedToday(runs.get(required.name) ?? null, required.laterToday.primary, now);
}

/** What stops this job from running now, or null when it should run. */
function holdBack(job: CronJob, jobs: readonly CronJob[], runs: Runs, deadline: number): Held | null {
  const policy = job.laterToday;
  // A job with its own recovery decides for itself on every delivery.
  if (policy.mode === 'self') return null;
  const now = Date.now();
  const run = runs.get(job.name) ?? null;
  if (!job.due(new Date(now)) || !planJobRecovery(run, policy.primary, now).due) return { status: 'skipped' };
  if (isWaiting(job, jobs, runs, now)) {
    return { status: 'skipped', owed: `Not run: it needs ${job.requires}, which has not succeeded today` };
  }
  if (now + policy.needsSeconds * 1000 <= deadline) return null;
  // A run with no end never started, so its reason is not a failure.
  const failed = startedWithin(run, utcMidnight(now), now);
  return {
    status: 'deferred',
    owed: failed?.finishedAt && failed.reason
      ? `Not retried for lack of time. It last failed with: ${failed.reason}`
      : 'Recovery had no time left to run it',
  };
}

/**
 * Reports a job this delivery owed and did not run. One that only waits for
 * another is reported once nothing will try it again today. That last word is
 * also recorded, so a repeated delivery does not send it twice.
 */
async function reportHeld(job: CronJob, run: JobRun | undefined, { status, owed: reason }: Held): Promise<void> {
  if (reason === undefined) return;
  const startedAt = new Date();
  const today = startedWithin(run, utcMidnight(startedAt.getTime()), startedAt.getTime());
  const failure: JobFailure = {
    job: job.name,
    primary: job.laterToday.primary,
    trigger: 'recovery',
    startedAt,
    failure: { reason, retryable: true },
    attempts: today?.attempts || null,
  };
  const retried = willRetryToday(failure);
  if (retried && status === 'skipped') return;
  if (!retried) {
    await bestEffort(job.name, 'job not-run record', null, () =>
      recordJobNotRun({ job: job.name, trigger: 'recovery', startedAt }, reason));
  }
  await reportJobFailure(failure);
}

/**
 * The later-today half of every job's retry policy. Each delivery reads what
 * the jobs recorded and reruns, in the usual order, only those that failed,
 * died or never arrived. Successful work is left alone. A job there is no
 * time for stays owed to the next delivery.
 */
export function defineRecoveryRoute<Body extends CronBatchResponse>(
  jobs: readonly CronJob[],
): (req: Request) => Promise<Response & { json(): Promise<Body> }> {
  return defineCronStepsRoute(async () => {
    const deadline = Date.now() + RUN_LIMIT_MS - CLOSING_MS;
    const steps: CronBatchResponse['steps'] = [];
    // Sent together at the end, so one slow alert cannot use up the time of the next.
    const reports: Promise<void>[] = [];
    let runs: Runs | undefined;
    try {
      for (const job of jobs) {
        // The jobs that keep their own record come first, so they still run when this read fails.
        if (job.laterToday.mode === 'recover') runs ??= await readJobRuns();
        const run = runs?.get(job.name);
        const held = holdBack(job, jobs, runs ?? new Map(), deadline);
        if (held) {
          steps.push({ name: job.name, status: held.status });
          reports.push(reportHeld(job, run, held));
          continue;
        }
        steps.push({ name: job.name, status: await runCronJob(job, { trigger: 'recovery', replaces: run ?? null }) });
        // What just ran, here or in another delivery, may be what a later job waits for.
        runs = undefined;
      }
    } finally {
      await Promise.all(reports);
    }
    return steps;
  });
}
