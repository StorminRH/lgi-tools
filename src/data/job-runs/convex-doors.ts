import { z } from 'zod';
import { CONVEX_JOBS, type ConvexJobName } from '@/data/job-runs/convex-jobs';
import { defineConvexDoor } from '@/lib/convex-door-contract';

const jobNameSchema = z.custom<ConvexJobName>((value) => CONVEX_JOBS.some(({ name }) => name === value));

const convexJobRunSchema = z.object({
  job: jobNameSchema,
  startedAt: z.number(),
  /** Tries of the latest scheduled run, all failed; 0 when it succeeded. */
  failedAttempts: z.number().int().nonnegative(),
  /** A safe summary of the failure (see failure-reason.ts), or null when the latest run succeeded. */
  reason: z.string().nullable(),
  /** When a failed run is tried again before its next scheduled one, or null. */
  retryAt: z.number().nullable(),
});

/** The latest run of one Convex job. */
export type ConvexJobRun = z.output<typeof convexJobRunSchema>;

/** Every Convex job's latest run; a job that has not run yet is left out. Convex bundles this module. */
export const convexJobRunsDoor = defineConvexDoor({
  path: '/cron-runs',
  request: z.strictObject({}),
  response: z.array(convexJobRunSchema),
});
