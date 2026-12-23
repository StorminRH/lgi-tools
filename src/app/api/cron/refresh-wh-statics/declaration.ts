import type { CronRouteDeclaration } from '@/composition/pipelines/cron-gate';
import {
  probeWhStaticsRefresh,
  recordChangedWhStaticsFeed,
  type ChangedWhStaticsFeed,
} from '@/composition/wh-statics-refresh';
import type { CronRefreshWhStaticsResponse } from '@/data/wh-statics/api-contract';
import type { WhStaticsProbeBaseline } from '@/data/wh-statics/queries';
import { ADVISORY_LOCKS } from '@/db/advisory-lock';

export interface WhStaticsPreLock {
  readonly feed: ChangedWhStaticsFeed;
  readonly baseline: WhStaticsProbeBaseline;
}

export const refreshWhStaticsDeclaration: CronRouteDeclaration<
  CronRefreshWhStaticsResponse,
  WhStaticsPreLock
> = {
  name: 'cron:wh-statics',
  action: 'cron_wh_statics',
  capability: 'cron.refresh-wh-statics',
  wakeClass: 'batch',
  due: (now) => now.getUTCDay() === 1,
  retry: {
    requests: { retries: 1, withinMs: 30_000 },
    laterToday: { mode: 'recover', primary: '11:36', needsSeconds: 60 },
  },
  record: {
    policy: 'always',
    justification:
      'weekly batch preserves every unchanged, feed-unavailable, stale-observation, and snapshot-pending outcome for operator review',
  },
  lock: {
    key: ADVISORY_LOCKS.whStaticsRefresh,
    busyBody: () => ({ status: 'busy' }),
  },
  preLock: async ({ database, retry }) => {
    const { feed, baseline } = await probeWhStaticsRefresh(database, 'cron:wh-statics', retry);
    if (feed.status === 'unchanged') {
      return {
        done: {
          outcome: 'unchanged',
          workDone: false,
          body: { status: 'unchanged' },
        },
      };
    }
    if (feed.status === 'unavailable') {
      return {
        done: {
          outcome: 'feed-unavailable',
          workDone: false,
          failure: { reason: feed.reason, retryable: feed.retryable },
          body: { status: 'feed-unavailable', reason: feed.reason },
        },
      };
    }
    return { proceed: { feed, baseline } };
  },
  work: async ({ database, reserved }, { feed, baseline }) => {
    if (reserved === undefined) {
      throw new Error('Statics refresh reached work without a reserved lock connection.');
    }
    const result = await recordChangedWhStaticsFeed(
      database,
      feed,
      baseline,
    );
    if (result.status !== 'snapshot-pending') {
      return {
        outcome: result.status,
        workDone: false,
        body: result,
      };
    }
    return {
      outcome: 'snapshot-pending',
      workDone: true,
      telemetry: {
        snapshotId: result.snapshotId,
        feedVersion: result.feedVersion,
        systemCount: result.systemCount,
        assignmentCount: result.assignmentCount,
        totalDifferences: result.totalDifferences,
        disagreementCount: result.disagreementCount,
      },
      body: result,
    };
  },
};
