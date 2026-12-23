import type { CronBatchResponse, CronBatchStepStatus } from './api-contract';
import { reportJobFailure, trackJobRun, type JobRetryPolicy, type TrackedRun } from './job-tracking';
import {
  capabilityResultForError,
  recordCapabilityOutcome,
  type CapabilityId,
  type CapabilityResult,
  type CapabilityRetry,
} from '@/data/telemetry/capability';
import type { UsageAction } from '@/data/telemetry/types';
import { recordUsageEvent } from '@/data/telemetry/usage-events';
import { recordJobNotRun, type RunClaim } from '@/data/job-runs/queries';
import { directClient } from '@/db';
import { requireCronAuth } from '@/transport/cron';
import { withCorrelationScope } from '@/transport/correlation';
import {
  withAdvisoryLock,
  type ReservedConnection,
} from '@/db/advisory-lock';
import { directDatabase } from '@/db/direct-database';
import { deferAfterResponse } from '@/lib/after-response';
import { bestEffort } from '@/lib/best-effort';
import type { PostgresJsDb } from '@/lib/db-types';
import { describeFailure, type FailureReason } from '@/lib/failure-reason';
import { createRetryBudget, NO_RETRIES, type RetryBudget } from '@/lib/retry-budget';

export type CronWakeClass = 'batch' | 'idle-silent';

export type CronWorkContext = {
  /** Drizzle over the direct client, built on first read. */
  readonly database: PostgresJsDb;
  reserved?: ReservedConnection;
  /** This run's allowance for repeating its own outbound requests. */
  readonly retry: RetryBudget;
  record: (
    action: UsageAction,
    metadata: Record<string, unknown>,
  ) => Promise<void>;
};

export type CronRunOutcome<Body> = {
  outcome: string;
  workDone: boolean;
  telemetry?: Record<string, unknown>;
  body: Body;
  /** The run finished but part of it failed: it records once, answers 500 and is retried later that day if a repeat can help. */
  failure?: FailureReason;
  /** Whether a failed run is repeated today, from a job that plans its own reruns. */
  retriesToday?: boolean;
};

export type CronRouteDeclaration<Body, Pre = void> = {
  name: string;
  action: UsageAction;
  capability: CapabilityId;
  wakeClass: CronWakeClass;
  retry: JobRetryPolicy;
  /** Whether the job is scheduled on this day. Every day when absent. */
  due?: (now: Date) => boolean;
  /** The job that must have succeeded first. Without it this one waits. */
  requires?: { name: string };
  record:
    | { policy: 'noteworthy' }
    | { policy: 'always'; justification: string };
  lock:
    | { key: number; busyBody: (durationMs: number) => Body }
    | { mode: 'none'; justification: string };
  preLock?: (
    ctx: CronWorkContext,
  ) => Promise<{ done: CronRunOutcome<Body> } | { proceed: Pre }>;
  work: (
    ctx: CronWorkContext,
    pre: Pre,
  ) => Promise<CronRunOutcome<Body>>;
};

function workContext(
  scope: string,
  retry: RetryBudget,
  reserved?: ReservedConnection,
): CronWorkContext {
  return {
    get database() {
      return directDatabase();
    },
    reserved,
    retry,
    record: (action, metadata) => recordUsageEvent(scope, { action, metadata }),
  };
}

function requestBudget({ requests }: JobRetryPolicy): RetryBudget {
  return 'mode' in requests ? NO_RETRIES : createRetryBudget(requests);
}

type CronRecordingDeclaration = Pick<
  CronRouteDeclaration<unknown, unknown>,
  'name' | 'action' | 'record' | 'capability'
>;

type CronRecordedOutcome = Pick<
  CronRunOutcome<unknown>,
  'outcome' | 'workDone' | 'telemetry'
>;

async function emitRun(
  declaration: CronRecordingDeclaration,
  outcome: CronRecordedOutcome,
  durationMs: number,
  attempt: TrackedRun['attempt'],
  capabilityResult: CapabilityResult = { outcome: 'succeeded', code: 'ok' },
  forceRecord = false,
): Promise<void> {
  const retry: CapabilityRetry | null = attempt && { ...attempt, rateLimited: false };
  const metadata = {
    ...outcome.telemetry,
    outcome: outcome.outcome,
    durationMs,
  };
  console.log(JSON.stringify({ scope: declaration.name, ...metadata }));

  if (
    forceRecord
    || declaration.record.policy === 'always'
    || outcome.workDone
  ) {
    recordCapabilityOutcome(declaration.capability, {
      ...capabilityResult,
      durationMs,
      retry,
    });
    await recordUsageEvent(declaration.name, { action: declaration.action, metadata });
  }
}

const PARTIAL_FAILURE: CapabilityResult = { outcome: 'unexpected', code: 'partial_failure' };

const LOCK_HELD: FailureReason = { reason: 'Another run was still in progress', retryable: true };

type WorkResult<Body> = { busy: false; result: CronRunOutcome<Body> } | { busy: true };

/** Runs the job's work, under its advisory lock when it declares one. */
async function runWork<Body, Pre>(
  declaration: CronRouteDeclaration<Body, Pre>,
  retry: RetryBudget,
): Promise<WorkResult<Body>> {
  const baseContext = workContext(declaration.name, retry);
  let pre = undefined as Pre;
  if (declaration.preLock) {
    const gate = await declaration.preLock(baseContext);
    if ('done' in gate) return { busy: false, result: gate.done };
    pre = gate.proceed;
  }
  if ('mode' in declaration.lock) return { busy: false, result: await declaration.work(baseContext, pre) };
  return withAdvisoryLock(
    directClient,
    declaration.lock.key,
    (reserved) => declaration.work(workContext(declaration.name, retry, reserved), pre),
  );
}

type ReportFailure = (failure: FailureReason, detail?: { error?: unknown; retriesToday?: boolean }) => Promise<void>;

export type JobStep = Extract<CronBatchStepStatus, 'ok' | 'failed' | 'skipped'>;

/** What a run answers its own route, and what it counts as in a route that runs several jobs. */
interface JobAnswer {
  readonly response: Response;
  readonly step: JobStep;
}

/** The answer of a run that found another going, in the shape the route declares for it. */
function busyAnswer<Body, Pre>({ lock }: CronRouteDeclaration<Body, Pre>, durationMs: number): JobAnswer {
  return { response: Response.json('mode' in lock ? { status: 'busy' } : lock.busyBody(durationMs)), step: 'skipped' };
}

async function answerRun<Body, Pre>(
  declaration: CronRouteDeclaration<Body, Pre>,
  outcome: WorkResult<Body>,
  run: TrackedRun,
  durationMs: number,
  report: ReportFailure,
): Promise<JobAnswer> {
  if (outcome.busy) {
    await run.settle(LOCK_HELD);
    await emitRun(declaration, { outcome: 'busy', workDone: false }, durationMs, run.attempt);
    await report(LOCK_HELD);
    return busyAnswer(declaration, durationMs);
  }
  const { result } = outcome;
  await run.settle(result.failure ?? null);
  if (!result.failure) {
    await emitRun(declaration, result, durationMs, run.attempt);
    return { response: Response.json(result.body), step: 'ok' };
  }
  const { reason } = result.failure;
  const telemetry = { ...result.telemetry, reason };
  await emitRun(declaration, { ...result, telemetry }, durationMs, run.attempt, PARTIAL_FAILURE, true);
  await report(result.failure, { retriesToday: result.retriesToday });
  return { response: Response.json(result.body, { status: 500 }), step: 'failed' };
}

async function runDeclaredCron<Body, Pre>(
  declaration: CronRouteDeclaration<Body, Pre>,
  claim: RunClaim = { trigger: 'primary' },
): Promise<JobAnswer> {
  const started = Date.now();
  const { name: job, retry: { laterToday } } = declaration;
  const run = await trackJobRun(job, laterToday, claim);
  if (!run) {
    console.log(JSON.stringify({ scope: job, outcome: 'busy', trigger: claim.trigger }));
    return busyAnswer(declaration, Date.now() - started);
  }
  const report: ReportFailure = (failure, detail) => reportJobFailure({
    job, trigger: claim.trigger, failure, ...detail,
    primary: laterToday.primary,
    startedAt: new Date(started),
    attempts: run.attempt?.attempt ?? null,
  });
  let outcome: WorkResult<Body>;
  try {
    outcome = await runWork(declaration, requestBudget(declaration.retry));
  } catch (err) {
    const failure = describeFailure(err);
    await run.settle(failure);
    await emitRun(
      declaration,
      { outcome: 'failed', workDone: false, telemetry: { reason: failure.reason } },
      Date.now() - started,
      run.attempt,
      capabilityResultForError(err),
      true,
    );
    await report(failure, { error: err });
    throw err;
  }
  return answerRun(declaration, outcome, run, Date.now() - started, report);
}

/** One run's own scope, so what it leaves until after the response never waits on another run's request. */
function cronScope<T>(run: () => Promise<T>): Promise<T> {
  return withCorrelationScope(run, deferAfterResponse);
}

export function defineCronRoute<Body, Pre = void>(
  declaration: CronRouteDeclaration<Body, Pre>,
): (req: Request) => Promise<Response> {
  return async (req) => {
    const denied = await requireCronAuth(req);
    if (denied) return denied;
    return cronScope(async () => (await runDeclaredCron(declaration)).response);
  };
}

/** A declared job with its types erased, so one list can hold every job. */
export type CronJob = {
  name: string;
  due: (now: Date) => boolean;
  /** An earlier job that must have succeeded, or this one waits. */
  requires?: string;
  laterToday: JobRetryPolicy['laterToday'];
  run: (claim?: RunClaim) => Promise<JobStep>;
};

export function cronJob<Body, Pre>(declaration: CronRouteDeclaration<Body, Pre>): CronJob {
  return {
    name: declaration.name,
    due: declaration.due ?? (() => true),
    requires: declaration.requires?.name,
    laterToday: declaration.retry.laterToday,
    run: async (claim) => (await runDeclaredCron(declaration, claim)).step,
  };
}

function requirementMet(job: CronJob, results: CronBatchResponse['steps']): boolean {
  return job.requires === undefined || results.find((result) => result.name === job.requires)?.status === 'ok';
}

/** Runs one job in its own scope. A failure is answered, never thrown, so the next job still runs. */
export async function runCronJob(job: CronJob, claim: RunClaim): Promise<JobStep> {
  try {
    return await cronScope(() => job.run(claim));
  } catch (err) {
    console.error(`[${job.name}] batch step failed`, err);
    return 'failed';
  }
}

async function runBatchStep(job: CronJob, results: CronBatchResponse['steps']): Promise<CronBatchStepStatus> {
  if (!job.due(new Date())) return 'skipped';
  if (requirementMet(job, results)) return runCronJob(job, { trigger: 'primary' });
  await bestEffort(job.name, 'job waiting record', null, () =>
    recordJobNotRun({ job: job.name, trigger: 'primary', startedAt: new Date() }, `Waiting for ${job.requires}`));
  return 'skipped';
}

/**
 * A route that runs several jobs in one invocation. `runJobs` starts once the
 * cron secret checks out. The answer lists each job's step and is 500 when
 * any failed. Body names the route's contract type, as it does for
 * defineCronRoute.
 */
export function defineCronStepsRoute<Body extends CronBatchResponse>(
  runJobs: () => Promise<CronBatchResponse['steps']>,
): (req: Request) => Promise<Response & { json(): Promise<Body> }> {
  return async (req) => {
    const denied = await requireCronAuth(req);
    if (denied) return denied;
    const steps = await runJobs();
    const failed = steps.some((step) => step.status === 'failed');
    return Response.json({ steps }, { status: failed ? 500 : 200 });
  };
}

/**
 * Runs declared jobs one after another in a single invocation, so their
 * order holds however late the platform fires the schedule. Each job records
 * its own telemetry, and a failed job stops only the jobs that require it.
 */
export function defineCronBatchRoute<Body extends CronBatchResponse>(
  jobs: readonly CronJob[],
): (req: Request) => Promise<Response & { json(): Promise<Body> }> {
  return defineCronStepsRoute(async () => {
    const results: CronBatchResponse['steps'] = [];
    for (const job of jobs) results.push({ name: job.name, status: await runBatchStep(job, results) });
    return results;
  });
}
