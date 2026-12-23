import { v } from 'convex/values';
import { failureReportEndpoint } from '@/data/telemetry/api-contract';
import { reportFailure } from '@/lib/failure-report';
import { serviceFetch } from '@/platform/auth/service-client';
import { internalAction } from './_generated/server';
import { requireSyncEnv } from './lib/characterSync';

/** Hands one failure to the app, which stores it and sends any alert. A report that cannot be sent is only logged. */
export const send = internalAction({
  args: {
    scope: v.string(),
    step: v.string(),
    attempts: v.union(v.number(), v.null()),
    stopped: v.boolean(),
    service: v.union(v.string(), v.null()),
    errorClass: v.string(),
    reason: v.string(),
    retryable: v.boolean(),
  },
  returns: v.null(),
  handler: async (_ctx, body): Promise<null> => {
    try {
      const { siteUrl, secret } = requireSyncEnv();
      const outcome = await serviceFetch(failureReportEndpoint, { baseUrl: siteUrl, secret, body });
      if (!outcome.ok) {
        const status = 'status' in outcome ? ` ${outcome.status}` : '';
        throw new Error(`The app did not take the report: ${outcome.kind}${status}`);
      }
    } catch (error) {
      await reportFailure('failure-report', 'send', error);
    }
    return null;
  },
});
