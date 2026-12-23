import { reportFailure } from '@/lib/failure-report';
import { runUntilDeadline } from '@/lib/fan-out';
import { readLastRecordedTimes } from '@/features/net-worth/queries';
import { listUserIdsWithLinkedCharacters } from '@/platform/auth/linked-characters';
import { recordNetWorthSnapshot } from './board-view';

export interface NetWorthRevalueSummary {
  accounts: number;
  revalued: number;
  failed: number;
  /** Accounts the run did not reach before its deadline. */
  deferred: number;
}

/** Longest unrecorded first, so a run after one cut short starts with the accounts that one missed. */
async function accountsInOrder(): Promise<string[]> {
  const [userIds, recorded] = await Promise.all([listUserIdsWithLinkedCharacters(), readLastRecordedTimes()]);
  const lastRecorded = (userId: string) => recorded.get(userId)?.getTime() ?? 0;
  return userIds.toSorted((a, b) => lastRecorded(a) - lastRecorded(b));
}

/**
 * Revalues every account with a linked pilot from the holdings and prices already in Neon, after the
 * nightly price sweep, so each account gets one day per day at one set of prices whether or not anyone
 * opened the board. Makes no ESI call. A failed account is reported and skipped; the run stops starting new
 * accounts at the deadline.
 */
export async function revalueAllNetWorth(deadline: number, now = new Date()): Promise<NetWorthRevalueSummary> {
  const userIds = await accountsInOrder();
  const { succeeded, failed, deferred } = await runUntilDeadline(
    userIds,
    deadline,
    (userId) => recordNetWorthSnapshot(userId, now),
    (userId, error) => {
      void reportFailure('cron:net-worth', 'account revalue', error, { subject: userId });
    },
  );
  return { accounts: userIds.length, revalued: succeeded, failed, deferred };
}
