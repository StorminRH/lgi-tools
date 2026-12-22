import { revalidateTag } from 'next/cache';
import type { CronRefreshSdeResponse } from '@/data/eve-data/api-contract';
import { SDE_CACHE_TAG, SDE_VERSION_CACHE_TAG } from '@/data/eve-data/constants';
import type { CronRouteDeclaration } from '@/composition/pipelines/cron-gate';
import { summarizeMarketPricesRowCount } from '@/composition/pipelines/sde-pipeline';
import { refreshSde } from '@/composition/pipelines/sde-refresh';
import { ADVISORY_LOCKS } from '@/db/advisory-lock';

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
    const { status, manifest, storedVersion, remoteVersion, summary } = await refreshSde(db, {
      onPublishedChange: () => revalidateTag(SDE_VERSION_CACHE_TAG, 'max'),
    });
    const telemetry = { releaseStatus: status, sdeRelease: manifest?.release ?? null };
    if (status !== 'reingested') {
      if (status === 'deferred' || storedVersion === null) {
        throw new Error('Scheduled SDE check did not resolve an installed build');
      }
      // Retain the existing API and admin health outcome on equivalent releases.
      const outcome = status === 'acknowledged' ? 'up-to-date' : status;
      return {
        outcome,
        workDone: false,
        telemetry: { ...telemetry, sdeVersion: storedVersion },
        body: { status: outcome, sdeVersion: storedVersion },
      };
    }

    if (!summary) throw new Error('Scheduled SDE ingest did not complete the full pipeline');
    revalidateTag(SDE_CACHE_TAG, 'max');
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
