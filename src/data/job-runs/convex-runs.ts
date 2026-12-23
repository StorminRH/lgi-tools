import type { ConvexJobEntry } from '@/data/job-runs/convex-jobs';
import { postConvexHttpDoor } from '@/lib/convex-http-door';
import { convexJobRunsDoor, type ConvexJobRun } from './convex-doors';
import type { JobRecord } from './records';

const READ_TIMEOUT_MS = 5_000;

export function readConvexJobRuns(): Promise<ConvexJobRun[]> {
  return postConvexHttpDoor(convexJobRunsDoor, {}, { label: 'Convex job runs', timeoutMs: READ_TIMEOUT_MS });
}

function stateOf(run: ConvexJobRun): JobRecord['state'] {
  if (run.reason === null) return 'Complete';
  return run.retryAt === null ? 'Exhausted' : 'Retry pending';
}

/** A Convex job's run in the form the other jobs' records take. */
export function describeConvexRun(run: ConvexJobRun, job: ConvexJobEntry): JobRecord {
  return {
    state: stateOf(run),
    reason: run.reason,
    attempts: run.failedAttempts,
    startedAt: new Date(run.startedAt),
    next: new Date(run.retryAt ?? run.startedAt + job.everyHours * 3_600_000),
  };
}
