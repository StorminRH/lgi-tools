import type { CronBatchResponse, CronBatchStepStatus } from './api-contract';
import { readJobRuns, type JobRun } from '@/data/job-runs/queries';
import { completedToday, planJobRecovery, RUN_LIMIT_MS } from '@/lib/recovery-schedule';
import { requireCronAuth } from '@/transport/cron';
import { batchResponse, runCronJob, type CronJob } from './cron-gate';
import { reportJobFailure } from './job-tracking';

/** Left at the end of the invocation for recording outcomes and sending queued cache expiry. */
const CLOSING_MS = 10_000;

type Runs = ReadonlyMap<string, JobRun>;

/** A job still waits while the one it needs has not succeeded today. */
function isWaiting(job: CronJob, jobs: readonly CronJob[], runs: Runs, now: number): boolean {
  const required = jobs.find((other) => other.name === job.requires);
  if (required?.laterToday.mode !== 'recover') return false;
  return !completedToday(runs.get(required.name) ?? null, required.laterToday.primary, now);
}

/** Why this job does not run now, or null when it should. */
function holdBack(job: CronJob, jobs: readonly CronJob[], runs: Runs, deadline: number): CronBatchStepStatus | null {
  const policy = job.laterToday;
  // A job with its own recovery decides for itself on every delivery.
  if (policy.mode === 'self') return null;
  const now = Date.now();
  const owed = job.due(new Date(now)) && planJobRecovery(runs.get(job.name) ?? null, policy.primary, now).due;
  if (!owed || isWaiting(job, jobs, runs, now)) return 'skipped';
  return now + policy.needsSeconds * 1000 > deadline ? 'deferred' : null;
}

function reportNoTime(job: CronJob, run: JobRun | undefined): Promise<void> {
  return reportJobFailure({
    job: job.name,
    primary: job.laterToday.primary,
    trigger: 'recovery',
    startedAt: new Date(),
    failure: { reason: run?.reason ? `Not retried for lack of time. It last failed with: ${run.reason}` : 'Recovery had no time left to run it', retryable: true },
    attempts: run?.attempts ?? null,
  });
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
  return async (req) => {
    const denied = await requireCronAuth(req);
    if (denied) return denied;
    const deadline = Date.now() + RUN_LIMIT_MS - CLOSING_MS;
    const steps: CronBatchResponse['steps'] = [];
    let runs: Runs | undefined;
    for (const job of jobs) {
      // The jobs that keep their own record come first, so they still run when this read fails.
      if (job.laterToday.mode === 'recover') runs ??= await readJobRuns();
      const status = holdBack(job, jobs, runs ?? new Map(), deadline) ?? await runCronJob(job, 'recovery');
      steps.push({ name: job.name, status });
      if (status === 'deferred') await reportNoTime(job, runs?.get(job.name));
      // What just ran may be what a later job waits for.
      if (status === 'ok') runs = undefined;
    }
    return batchResponse(steps);
  };
}
