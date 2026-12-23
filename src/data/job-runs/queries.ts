import { and, eq, lt, lte, ne, or, sql, type SQL } from 'drizzle-orm';
import { db } from '@/db';
import { excluded, excludedSet } from '@/lib/db-upsert';
import { withColdStartRetry } from '@/lib/neon-cold-start-retry';
import { RUN_LIMIT_MS, utcMidnight, type JobAttempt } from '@/lib/recovery-schedule';
import { jobRuns } from './schema';

export type JobRun = typeof jobRuns.$inferSelect;

/** Why a run starts. A recovery run names the record it was planned from, or null when there was none. */
export type RunClaim =
  | { readonly trigger: 'primary' }
  | { readonly trigger: 'recovery'; readonly replaces: JobRun | null };

export interface JobStart {
  readonly job: string;
  readonly trigger: JobAttempt['trigger'];
  readonly startedAt: Date;
}

export interface JobSettlement {
  readonly result: 'complete' | 'retryable' | 'blocked';
  readonly reason: string | null;
}

/** The day's count after this write. Writing the same start twice counts it once, so a repeated write is safe. */
function attemptsAfter(startedAt: Date, added: 0 | 1): SQL<number> {
  const midnight = new Date(utcMidnight(startedAt.getTime())).toISOString();
  return sql<number>`case
    when ${jobRuns.startedAt} = ${excluded(jobRuns.startedAt)} then ${jobRuns.attempts}
    when ${jobRuns.startedAt} >= ${midnight}::timestamptz then ${jobRuns.attempts} + ${added}::int
    else ${added}::int end`;
}

/** Every job's latest run, by job name. */
export async function readJobRuns(): Promise<Map<string, JobRun>> {
  const rows = await withColdStartRetry(() => db.select().from(jobRuns));
  return new Map(rows.map((row) => [row.job, row]));
}

/** The stored run has no result and is past the time limit. */
function diedBefore(now: Date): SQL | undefined {
  return and(eq(jobRuns.result, 'running'), lte(jobRuns.startedAt, new Date(now.getTime() - RUN_LIMIT_MS)));
}

/** The rows a new start may take over. */
function claimable(startedAt: Date, claim: RunClaim): SQL | undefined {
  // The same start written twice, after a cold-start retry.
  const repeated = and(eq(jobRuns.startedAt, startedAt), eq(jobRuns.trigger, claim.trigger));
  if (claim.trigger === 'primary') return or(ne(jobRuns.result, 'running'), diedBefore(startedAt), repeated);
  // Recovery planned from an earlier read. A row that has changed since belongs to another run.
  const planned = claim.replaces;
  if (planned === null) return repeated;
  return or(and(eq(jobRuns.startedAt, planned.startedAt), eq(jobRuns.result, planned.result)), repeated);
}

/** Records a start and returns the day's attempt number, or null when another run has the job. */
export async function startJobRun(job: string, startedAt: Date, claim: RunClaim): Promise<number | null> {
  const { trigger } = claim;
  const [row] = await withColdStartRetry(() => db
    .insert(jobRuns)
    .values({ job, trigger, startedAt, result: 'running', attempts: 1 })
    .onConflictDoUpdate({
      target: jobRuns.job,
      set: {
        ...excludedSet(jobRuns, ['trigger', 'startedAt', 'finishedAt', 'result', 'reason']),
        attempts: attemptsAfter(startedAt, 1),
      },
      setWhere: claimable(startedAt, claim),
    })
    .returning({ attempts: jobRuns.attempts }));
  return row?.attempts ?? null;
}

export async function finishJobRun({ job, trigger, startedAt }: JobStart, { result, reason }: JobSettlement): Promise<void> {
  const finishedAt = new Date();
  await withColdStartRetry(() => db
    .insert(jobRuns)
    .values({
      job, trigger, startedAt, finishedAt, result, reason, attempts: 1,
      lastSuccessAt: result === 'complete' ? finishedAt : null,
    })
    .onConflictDoUpdate({
      target: jobRuns.job,
      set: {
        ...excludedSet(jobRuns, ['trigger', 'startedAt', 'finishedAt', 'result', 'reason']),
        attempts: attemptsAfter(startedAt, 1),
        lastSuccessAt: sql`coalesce(${excluded(jobRuns.lastSuccessAt)}, ${jobRuns.lastSuccessAt})`,
      },
      // A newer run owns the row; a start that could not be recorded is filled in here.
      setWhere: lte(jobRuns.startedAt, excluded(jobRuns.startedAt)),
    }));
}

/**
 * Records why a job that was due did not start. It stays owed without using up
 * an attempt, and has no end, so nothing makes it wait before the next try. A
 * run that is going, or that settled the day, keeps the row.
 */
export async function recordJobNotRun({ job, trigger, startedAt }: JobStart, reason: string): Promise<void> {
  await withColdStartRetry(() => db
    .insert(jobRuns)
    .values({ job, trigger, startedAt, result: 'retryable', reason, attempts: 0 })
    .onConflictDoUpdate({
      target: jobRuns.job,
      set: {
        ...excludedSet(jobRuns, ['trigger', 'startedAt', 'finishedAt', 'result', 'reason']),
        attempts: attemptsAfter(startedAt, 0),
      },
      setWhere: or(
        eq(jobRuns.result, 'retryable'),
        lt(jobRuns.startedAt, new Date(utcMidnight(startedAt.getTime()))),
        diedBefore(startedAt),
      ),
    }));
}
