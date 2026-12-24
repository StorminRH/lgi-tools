import { readJobRuns } from '@/data/job-runs/queries';
import { bestEffort } from '@/lib/best-effort';
import { reportFailure } from '@/lib/failure-report';
import { runUntilDeadline } from '@/lib/fan-out';
import { utcMidnight } from '@/lib/recovery-schedule';
import { markRevalued, readRevaluedTimes } from '@/features/net-worth/queries';
import { listUserIdsWithLinkedCharacters } from '@/platform/auth/linked-characters';
import { recordNetWorthSnapshot } from './board-view';

export interface NetWorthRevalueSummary {
  /** Those not yet valued at today's prices when the run began. */
  accounts: number;
  revalued: number;
  failed: number;
  /** Accounts the run did not reach before its deadline. */
  deferred: number;
}

/** When today's price sweep succeeded, or null when it has not or the record cannot be read. */
async function pricedAt(now: Date): Promise<Date | null> {
  let succeeded: Date | null | undefined;
  await bestEffort('cron:net-worth', 'price sweep record', null, async () => {
    succeeded = (await readJobRuns()).get('cron:prices')?.lastSuccessAt;
  });
  return succeeded && succeeded.getTime() >= utcMidnight(now.getTime()) ? succeeded : null;
}

/**
 * The accounts not yet valued at today's prices, longest left first. A run
 * after one cut short takes up what that one missed and leaves the rest.
 */
async function accountsToRevalue(now: Date): Promise<string[]> {
  const [userIds, revalued, priced] = await Promise.all([
    listUserIdsWithLinkedCharacters(), readRevaluedTimes(), pricedAt(now),
  ]);
  const lastRevalued = (userId: string) => revalued.get(userId)?.getTime() ?? 0;
  return userIds
    .filter((userId) => priced === null || lastRevalued(userId) < priced.getTime())
    .toSorted((a, b) => lastRevalued(a) - lastRevalued(b));
}

async function revalueAccount(userId: string, now: Date): Promise<void> {
  const startedAt = new Date();
  await recordNetWorthSnapshot(userId, now);
  await markRevalued(userId, startedAt);
}

/**
 * Revalues every account with a linked pilot from the holdings and prices already in Neon, after the
 * nightly price sweep, so each account gets one day per day at one set of prices whether or not anyone
 * opened the board. Makes no ESI call. A failed account is reported and skipped; the run stops starting new
 * accounts at the deadline, and a later run that day takes up only those not yet done.
 */
export async function revalueAllNetWorth(deadline: number, now = new Date()): Promise<NetWorthRevalueSummary> {
  const userIds = await accountsToRevalue(now);
  const { succeeded, failed, deferred } = await runUntilDeadline(
    userIds,
    deadline,
    (userId) => revalueAccount(userId, now),
    (userId, error) => {
      void reportFailure('cron:net-worth', 'account revalue', error, { subject: userId });
    },
  );
  return { accounts: userIds.length, revalued: succeeded, failed, deferred };
}
