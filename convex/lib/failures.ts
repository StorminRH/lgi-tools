import { classifyFailure } from '@/lib/failure-reason';
import { reportFailure } from '@/lib/failure-report';
import { internal } from '../_generated/api';
import type { MutationCtx } from '../_generated/server';

/**
 * Reports a failure a scheduled job handled. It is logged here, and once this
 * transaction commits it is sent to the app, which stores it beside the other
 * jobs' without the subject or the error's own text. `alertedAt`, the time the
 * job's row was stamped, also sends the alert that it will not be tried again.
 */
export async function reportJobFailure(
  ctx: MutationCtx,
  scope: string,
  step: string,
  error: unknown,
  { subject, attempts = null, alertedAt = null }: { subject?: string; attempts?: number | null; alertedAt?: number | null } = {},
): Promise<void> {
  await reportFailure(scope, step, error, { subject });
  await ctx.scheduler.runAfter(0, internal.failureReports.send, {
    scope, step, attempts, alertedAt, ...classifyFailure(error),
  });
}
