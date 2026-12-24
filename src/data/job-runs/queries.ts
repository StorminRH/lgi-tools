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

/** The stored run is still the one read earlier. A row that has changed since belongs to another run. */
function unchangedSince(planned: JobRun | null): SQL | undefined {
  if (planned === null) return sql`false`;
  return and(eq(jobRuns.startedAt, planned.startedAt), eq(jobRuns.result, planned.result));
}

/** The rows a new start may take over. */
function claimable(startedAt: Date, claim: RunClaim, claimId: string): SQL | undefined {
  // Different deliveries can have identical timestamps. Only the same write may reclaim its running row.
  const repeated = and(eq(jobRuns.claimId, claimId), eq(jobRuns.result, 'running'));
  if (claim.trigger === 'primary') return or(ne(jobRuns.result, 'running'), diedBefore(startedAt), repeated);
  return or(unchangedSince(claim.replaces), repeated);
}

/** Records a start and returns the day's attempt number, or null when another run has the job. */
export async function startJobRun(job: string, startedAt: Date, claim: RunClaim): Promise<number | null> {
  const { trigger } = claim;
  const claimId = crypto.randomUUID();
  const [row] = await withColdStartRetry(() => db
    .insert(jobRuns)
    .values({ job, claimId, trigger, startedAt, result: 'running', attempts: 1 })
    .onConflictDoUpdate({
      target: jobRuns.job,
      set: {
        ...excludedSet(jobRuns, ['claimId', 'trigger', 'startedAt', 'finishedAt', 'result', 'reason']),
        attempts: attemptsAfter(startedAt, 1),
      },
      setWhere: claimable(startedAt, claim, claimId),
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

/** A start that never happened. It uses up no attempt and has no end, so nothing makes the next try wait. */
function writeNotRun({ job, trigger, startedAt }: JobStart, reason: string, setWhere: SQL | undefined) {
  return db
    .insert(jobRuns)
    .values({ job, trigger, startedAt, result: 'retryable', reason, attempts: 0 })
    .onConflictDoUpdate({
      target: jobRuns.job,
      set: {
        ...excludedSet(jobRuns, ['claimId', 'trigger', 'startedAt', 'finishedAt', 'result', 'reason']),
        attempts: attemptsAfter(startedAt, 0),
      },
      setWhere,
    })
    .returning({ job: jobRuns.job });
}

/** Records why a job that was due did not start. A run that is going, or that settled the day, keeps the row. */
export async function recordJobNotRun(start: JobStart, reason: string): Promise<void> {
  const midnight = new Date(utcMidnight(start.startedAt.getTime()));
  await withColdStartRetry(() => writeNotRun(start, reason, or(
    eq(jobRuns.result, 'retryable'), lt(jobRuns.startedAt, midnight), diedBefore(start.startedAt),
  )));
}

/**
 * Records that the day's last delivery gave up on a job, and says whether this
 * delivery is the one that did. Only one of two that read the same record can.
 * It is not repeated after a failed write, because the repeat could not tell
 * its own first write from another delivery's.
 */
export async function recordJobGivenUp(start: JobStart, reason: string, planned: JobRun | null): Promise<boolean> {
  return (await writeNotRun(start, reason, unchangedSince(planned))).length > 0;
}
