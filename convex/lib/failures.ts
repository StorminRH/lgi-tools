import { v } from 'convex/values';
import { classifyFailure } from '@/lib/failure-reason';
import { reportFailure, type FailureReport } from '@/lib/failure-report';
import { internal } from '../_generated/api';
import type { MutationCtx } from '../_generated/server';

export const failureDetailFields = {
  service: v.union(v.string(), v.null()),
  errorClass: v.string(),
  reason: v.string(),
  retryable: v.boolean(),
};

/** Sends an already described failure to the app, once this transaction commits. */
export async function sendFailure(ctx: MutationCtx, report: FailureReport, stopped = false): Promise<void> {
  await ctx.scheduler.runAfter(0, internal.failureReports.send, { ...report, stopped });
}

/**
 * Reports a failure a mutation handled: logged here like any other feature's,
 * and stored by the app beside them, without the subject or the error's own
 * text. `stopped` also raises the alert that a job will not be tried again.
 */
export async function reportMapFailure(
  ctx: MutationCtx,
  scope: string,
  step: string,
  error: unknown,
  { subject, attempts = null, stopped }: { subject?: string; attempts?: number | null; stopped?: boolean } = {},
): Promise<void> {
  await reportFailure(scope, step, error, { subject, attempts });
  await sendFailure(ctx, { scope, step, attempts, ...classifyFailure(error) }, stopped);
}
