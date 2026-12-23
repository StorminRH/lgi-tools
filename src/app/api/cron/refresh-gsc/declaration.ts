import { getSitemapEntries } from '@/composition/sitemap';
import type { CronRefreshGscResponse } from '@/data/gsc/api-contract';
import { GSC_REQUEST_RETRIES } from '@/data/gsc/constants';
import { syncGsc } from '@/data/gsc/ingest';
import type { CronRouteDeclaration } from '@/composition/pipelines/cron-gate';
import { ADVISORY_LOCKS } from '@/db/advisory-lock';

export const refreshGscDeclaration: CronRouteDeclaration<CronRefreshGscResponse> = {
  name: 'cron:gsc',
  action: 'cron_gsc',
  capability: 'cron.refresh-gsc',
  wakeClass: 'batch',
  retry: {
    requests: GSC_REQUEST_RETRIES,
    laterToday: { mode: 'recover', primary: '11:32', needsSeconds: 180 },
  },
  record: {
    policy: 'always',
    justification: 'daily batch wakes Neon by design and preserves skipped or partial syncs',
  },
  lock: {
    key: ADVISORY_LOCKS.gscSync,
    busyBody: (durationMs) => ({
      status: 'skipped',
      reason: 'busy',
      searchRows: 0,
      sitemaps: 0,
      urlsInspected: 0,
      errors: [],
      durationMs,
    }),
  },
  work: async ({ database, retry }) => {
    const sitemapUrls = (await getSitemapEntries()).map((entry) => entry.url);
    const summary = await syncGsc(database, sitemapUrls, retry);

    return {
      outcome: summary.status,
      workDone: summary.status !== 'skipped',
      failure: summary.failure,
      telemetry: {
        reason: summary.reason,
        searchRows: summary.searchRows,
        sitemaps: summary.sitemaps,
        urlsInspected: summary.urlsInspected,
        errorCount: summary.errors.length,
      },
      body: summary,
    };
  },
};
