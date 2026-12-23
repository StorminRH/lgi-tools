import { v } from 'convex/values';
import { failureReportEndpoint } from '@/data/telemetry/api-contract';
import { reportFailure } from '@/lib/failure-report';
import { serviceFetch } from '@/platform/auth/service-client';
import { internal } from './_generated/api';
import { internalAction } from './_generated/server';
import { requireSyncEnv } from './lib/characterSync';

/**
 * Hands one failure to the app, which stores it and sends any alert. A report
 * that cannot be sent is only logged, and an alert that was not sent gives up
 * its stamp, so the job's next failure alerts again.
 */
export const send = internalAction({
  args: {
    scope: v.string(),
    step: v.string(),
    attempts: v.union(v.number(), v.null()),
    alertedAt: v.union(v.number(), v.null()),
    service: v.union(v.string(), v.null()),
    errorClass: v.string(),
    reason: v.string(),
    retryable: v.boolean(),
  },
  returns: v.null(),
  handler: async (ctx, { alertedAt, ...report }): Promise<null> => {
    try {
      const { siteUrl, secret } = requireSyncEnv();
      const body = { ...report, stopped: alertedAt !== null };
      const outcome = await serviceFetch(failureReportEndpoint, { baseUrl: siteUrl, secret, body });
      if (!outcome.ok) {
        const status = 'status' in outcome ? ` ${outcome.status}` : '';
        throw new Error(`The app did not take the report: ${outcome.kind}${status}`);
      }
    } catch (error) {
      await reportFailure('failure-report', 'send', error);
      if (alertedAt !== null) await ctx.runMutation(internal.cronRuns.clearAlert, { job: report.scope, alertedAt });
    }
    return null;
  },
});
