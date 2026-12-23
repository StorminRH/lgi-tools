import { lte, ne, or, sql, type SQL } from 'drizzle-orm';
import { db } from '@/db';
import { excluded, excludedSet } from '@/lib/db-upsert';
import { withColdStartRetry } from '@/lib/neon-cold-start-retry';
import { RUN_LIMIT_MS, utcMidnight, type JobAttempt } from '@/lib/recovery-schedule';
import { jobRuns } from './schema';

export type JobRun = typeof jobRuns.$inferSelect;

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

/** Records a start and returns the day's attempt number, or null while another run of the job is still going. */
export async function startJobRun({ job, trigger, startedAt }: JobStart): Promise<number | null> {
  const died = new Date(startedAt.getTime() - RUN_LIMIT_MS);
  const [row] = await withColdStartRetry(() => db
    .insert(jobRuns)
    .values({ job, trigger, startedAt, result: 'running', attempts: 1 })
    .onConflictDoUpdate({
      target: jobRuns.job,
      set: {
        ...excludedSet(jobRuns, ['trigger', 'startedAt', 'finishedAt', 'result', 'reason']),
        attempts: attemptsAfter(startedAt, 1),
      },
      setWhere: or(
        ne(jobRuns.result, 'running'),
        lte(jobRuns.startedAt, died),
        sql`${jobRuns.startedAt} = ${excluded(jobRuns.startedAt)}`,
      ),
    })
    .returning({ attempts: jobRuns.attempts }));
  return row?.attempts ?? null;
}

async function settle({ job, trigger, startedAt }: JobStart, { result, reason }: JobSettlement, added: 0 | 1): Promise<void> {
  const finishedAt = new Date();
  await withColdStartRetry(() => db
    .insert(jobRuns)
    .values({
      job, trigger, startedAt, finishedAt, result, reason, attempts: added,
      lastSuccessAt: result === 'complete' ? finishedAt : null,
    })
    .onConflictDoUpdate({
      target: jobRuns.job,
      set: {
        ...excludedSet(jobRuns, ['trigger', 'startedAt', 'finishedAt', 'result', 'reason']),
        attempts: attemptsAfter(startedAt, added),
        lastSuccessAt: sql`coalesce(${excluded(jobRuns.lastSuccessAt)}, ${jobRuns.lastSuccessAt})`,
      },
      // A newer run owns the row; a start that could not be recorded is filled in here.
      setWhere: lte(jobRuns.startedAt, excluded(jobRuns.startedAt)),
    }));
}

export function finishJobRun(start: JobStart, settlement: JobSettlement): Promise<void> {
  return settle(start, settlement, 1);
}

/** The job could not start because one it depends on failed. It stays owed without using up an attempt. */
export function recordJobWaiting(start: JobStart, waitingFor: string): Promise<void> {
  return settle(start, { result: 'retryable', reason: `Waiting for ${waitingFor}` }, 0);
}
