import { integer, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';

/**
 * The latest run of each daily job, one row per job. A run records its start
 * before it works, so a row left `running` past the route's time limit is a
 * run that died. The recovery route reads this to decide what to run again.
 */
export const jobRuns = pgTable('job_runs', {
  job: text('job').primaryKey(),
  /** Identifies one invocation across retries of its start write. Absent on older rows and missed runs. */
  claimId: uuid('claim_id'),
  startedAt: timestamp('started_at', { withTimezone: true }).notNull(),
  finishedAt: timestamp('finished_at', { withTimezone: true }),
  trigger: text('trigger', { enum: ['primary', 'recovery'] }).notNull(),
  result: text('result', { enum: ['running', 'complete', 'retryable', 'blocked'] }).notNull(),
  /** Runs started on the UTC day of `startedAt`. */
  attempts: integer('attempts').notNull(),
  /** Why the run failed, in words from the failure classifier. Never an error message. */
  reason: text('reason'),
  lastSuccessAt: timestamp('last_success_at', { withTimezone: true }),
});
