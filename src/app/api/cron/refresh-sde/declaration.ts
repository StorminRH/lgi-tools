import type { CronRefreshSdeResponse } from '@/data/eve-data/api-contract';
import { SDE_VERSION_CACHE_TAG } from '@/data/eve-data/constants';
import type { CronRouteDeclaration } from '@/composition/pipelines/cron-gate';
import { drainSdeInvalidation } from '@/composition/pipelines/sde-invalidation';
import { summarizeMarketPricesRowCount } from '@/composition/pipelines/sde-pipeline';
import { refreshSde } from '@/composition/pipelines/sde-refresh';
import { ADVISORY_LOCKS } from '@/db/advisory-lock';
import { expireNow } from '@/lib/cache-expiry';

export const refreshSdeDeclaration: CronRouteDeclaration<CronRefreshSdeResponse> = {
  name: 'cron:sde',
  action: 'cron_sde',
  capability: 'cron.refresh-sde',
  wakeClass: 'batch',
  record: {
    policy: 'always',
    justification: 'daily batch wakes Neon by design and preserves release history',
  },
  lock: {
    key: ADVISORY_LOCKS.sdeIngest,
    busyBody: () => ({
      status: 'busy',
      message: 'Another SDE ingest in flight',
    }),
  },
  work: async ({ database: db }) => {
    // Recover even if CCP is unreachable or the installed release is on hold.
    await drainSdeInvalidation(db);
    const { status, manifest, storedVersion, remoteVersion, summary } = await refreshSde(db, {
      onPublishedChange: () => expireNow(SDE_VERSION_CACHE_TAG),
    });
    const telemetry = { releaseStatus: status, sdeRelease: manifest?.release ?? null };
    if (status !== 'reingested') {
      if (status === 'deferred' || storedVersion === null) {
        throw new Error('Scheduled SDE check did not resolve an installed build');
      }
      // Keep the public API stable while recording the exact decision in telemetry.
      const outcome = status === 'acknowledged' || status === 'held' ? 'up-to-date' : status;
      return {
        outcome,
        workDone: false,
        telemetry: { ...telemetry, sdeVersion: storedVersion },
        body: { status: outcome, sdeVersion: storedVersion },
      };
    }

    if (!summary) throw new Error('Scheduled SDE ingest did not complete the full pipeline');
    await drainSdeInvalidation(db);
    const details = {
      sdeVersionBefore: storedVersion,
      sdeVersionAfter: remoteVersion,
      summary,
      marketPrices: await summarizeMarketPricesRowCount(db),
    };
    return {
      outcome: status,
      workDone: true,
      telemetry: { ...telemetry, ...details },
      body: { status, ...details },
    };
  },
};
