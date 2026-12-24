import type { CronRouteDeclaration } from '@/composition/pipelines/cron-gate';
import { leadFailure, type FailureReason } from '@/lib/failure-reason';
import { runHousekeeping, type HousekeepingSummary } from '@/composition/pipelines/housekeeping';

/** An item one of the retry queues could not finish. The queue keeps it, so a repeat can help. */
const ITEM_FAILED: FailureReason = { reason: 'An item failed', retryable: true };

/** Names the unfinished tasks. A repeat can help when it can for any of them. */
function unfinishedWork({ deletes, retries }: HousekeepingSummary): FailureReason | undefined {
  const failed = [
    ...deletes.map(({ task, error }) => ({ task, error })),
    ...retries.map(({ task, error, failed: items }) => ({ task, error: error ?? (items > 0 ? ITEM_FAILED : null) })),
  ].flatMap(({ task, error }) => (error ? [{ task, error }] : []));
  const lead = leadFailure(failed.map(({ error }) => error));
  return lead && { reason: `Unfinished cleanup: ${failed.map(({ task }) => task).join(', ')}`, retryable: lead.retryable };
}

export const housekeepingDeclaration: CronRouteDeclaration<HousekeepingSummary> = {
  name: 'cron:housekeeping',
  action: 'cron_housekeeping',
  capability: 'cron.housekeeping',
  wakeClass: 'batch',
  retry: {
    requests: {
      mode: 'none',
      justification: 'its deletes are database writes, and its account and tracking retries keep their own queues',
    },
    laterToday: { mode: 'recover', primary: '11:36', needsSeconds: 160 },
  },
  record: {
    policy: 'always',
    justification: 'runs inside the daily batch wake and records every run so a failing cleanup stays visible',
  },
  lock: {
    mode: 'none',
    justification:
      'every delete is idempotent, a retried deletion resumes from its kept link or user, and a tracking-merge delivery locks its own rows; a session lock must not be held across their Convex calls',
  },
  work: async () => {
    const summary = await runHousekeeping();
    return {
      outcome: summary.status,
      workDone:
        summary.deletes.some((result) => result.deleted > 0)
        || summary.retries.some((result) => result.succeeded > 0),
      failure: unfinishedWork(summary),
      telemetry: { deletes: summary.deletes, retries: summary.retries },
      body: summary,
    };
  },
};
