import type { FunctionReference, WithoutSystemFields } from 'convex/server';
import { type Infer, v } from 'convex/values';
import { CONVEX_JOBS, type ConvexJobName } from '@/data/job-runs/convex-jobs';
import type { ConvexJobRun } from '@/data/job-runs/convex-doors';
import { classifyFailure } from '@/lib/failure-reason';
import { internal } from './_generated/api';
import type { Doc } from './_generated/dataModel';
import { internalMutation, internalQuery, type DatabaseReader, type MutationCtx } from './_generated/server';
import { reportJobFailure } from './lib/failures';

const convexJobValidator = v.union(...CONVEX_JOBS.map(({ name }) => v.literal(name)));

/** What each scheduled job runs. A job added to CONVEX_JOBS does not compile without its function here. */
const JOB_FUNCTIONS: Record<ConvexJobName, FunctionReference<'mutation', 'internal', Record<string, never>, unknown>> = {
  'convex:sync-engine-retention': internal.engineSweep.sweep,
  'convex:map-chain-purge': internal.mapChainCleanup.purgeExpiredChainTombstones,
  'convex:map-signature-purge': internal.mapScan.purgeExpiredSignatureTombstones,
  'convex:map-ceiling-collapse': internal.mapAuthoringSweep.collapseExpiredConnections,
};

/** The waits before a failed run's repeats. Together they end before the hourly job is due again. */
export const RETRY_DELAYS_MS = [5 * 60_000, 20 * 60_000] as const;

/** A job that stays broken alerts once a day, however often it runs. Short of 24 hours, so a daily job's next failure still counts. */
const ALERT_EVERY_MS = 23 * 60 * 60_000;

/** Kept back from the job, so a run that uses up its transaction can still record that it failed. */
const RESERVED_BYTES = 1 << 20;
const RESERVED_DOCUMENTS = 100;
const RESERVED_CALLS = 10;

async function limitsForJob(ctx: MutationCtx) {
  const left = await ctx.meta.getTransactionMetrics();
  return {
    bytesRead: left.bytesRead.remaining - RESERVED_BYTES,
    bytesWritten: left.bytesWritten.remaining - RESERVED_BYTES,
    documentsRead: left.documentsRead.remaining - RESERVED_DOCUMENTS,
    documentsWritten: left.documentsWritten.remaining - RESERVED_DOCUMENTS,
    databaseQueries: left.databaseQueries.remaining - RESERVED_CALLS,
    functionsScheduled: left.functionsScheduled.remaining - RESERVED_CALLS,
  };
}

function lastRun(db: DatabaseReader, job: Infer<typeof convexJobValidator>): Promise<Doc<'cronRuns'> | null> {
  return db.query('cronRuns').withIndex('by_job', (q) => q.eq('job', job)).unique();
}

/** Schedules the next try, and returns when it is due, or null once the tries are used up. */
async function scheduleRetry(ctx: MutationCtx, job: ConvexJobName, attempt: number, now: number): Promise<number | null> {
  const delay = RETRY_DELAYS_MS[attempt - 1];
  if (delay === undefined) return null;
  await ctx.scheduler.runAfter(delay, internal.cronRuns.run, { job, attempt: attempt + 1 });
  return now + delay;
}

/**
 * The one way Convex runs a scheduled job. The job is a nested transaction:
 * when it throws, only its own writes are undone, and the failure is recorded,
 * reported and tried again here. A job with more to do schedules this runner
 * for itself, so its continuations are covered too.
 */
export const run = internalMutation({
  args: { job: convexJobValidator, attempt: v.optional(v.number()) },
  returns: v.null(),
  handler: async (ctx, { job, attempt = 1 }): Promise<null> => {
    const startedAt = Date.now();
    const previous = await lastRun(ctx.db, job);
    let outcome: Omit<WithoutSystemFields<Doc<'cronRuns'>>, 'job' | 'startedAt'>;
    try {
      await ctx.runMutation(JOB_FUNCTIONS[job], {}, { transactionLimits: await limitsForJob(ctx) });
      outcome = { failedAttempts: 0, reason: null, retryAt: null, alertedAt: null };
    } catch (error) {
      const { reason, retryable } = classifyFailure(error);
      const retryAt = retryable ? await scheduleRetry(ctx, job, attempt, startedAt) : null;
      const lastAlert = previous?.alertedAt ?? null;
      const stopped = retryAt === null && (lastAlert === null || startedAt - lastAlert >= ALERT_EVERY_MS);
      await reportJobFailure(ctx, job, 'run', error, { attempts: attempt, alertedAt: stopped ? startedAt : null });
      outcome = { failedAttempts: attempt, reason, retryAt, alertedAt: stopped ? startedAt : lastAlert };
    }
    if (previous) await ctx.db.patch('cronRuns', previous._id, { startedAt, ...outcome });
    else await ctx.db.insert('cronRuns', { job, startedAt, ...outcome });
    return null;
  },
});

/** Takes back the stamp of an alert that was not delivered, unless a later one has replaced it. */
export const clearAlert = internalMutation({
  args: { job: v.string(), alertedAt: v.number() },
  returns: v.null(),
  handler: async (ctx, { job, alertedAt }): Promise<null> => {
    const known = CONVEX_JOBS.find(({ name }) => name === job);
    const row = known ? await lastRun(ctx.db, known.name) : null;
    if (row?.alertedAt === alertedAt) await ctx.db.patch('cronRuns', row._id, { alertedAt: null });
    return null;
  },
});

/** Every job's latest run, for the admin dashboard. */
export const latest = internalQuery({
  args: {},
  handler: async (ctx): Promise<ConvexJobRun[]> => {
    const runs = await Promise.all(CONVEX_JOBS.map(({ name }) => lastRun(ctx.db, name)));
    return runs.flatMap((row) => {
      if (row === null) return [];
      const { job, startedAt, failedAttempts, reason, retryAt } = row;
      return [{ job, startedAt, failedAttempts, reason, retryAt }];
    });
  },
});
