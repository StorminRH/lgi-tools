import type { CronRouteDeclaration } from '@/composition/pipelines/cron-gate';
import { purgeEligibleMaps } from '@/composition/map-purge';
import type { CronPurgeMapsResponse } from '@/data/maps/api-contract';
import { ADVISORY_LOCKS } from '@/db/advisory-lock';

export const purgeMapsDeclaration: CronRouteDeclaration<CronPurgeMapsResponse> = {
  name: 'cron:purge-maps',
  action: 'cron_map_purge',
  capability: 'cron.purge-maps',
  wakeClass: 'batch',
  retry: {
    requests: {
      mode: 'none',
      justification: 'each map stays claimed until it is erased, so the next run repeats any call that failed',
    },
    laterToday: { mode: 'recover', primary: '11:36', needsSeconds: 75 },
  },
  record: {
    policy: 'always',
    justification: 'daily grace enforcement intentionally wakes Neon and records every run',
  },
  lock: {
    key: ADVISORY_LOCKS.mapPurge,
    busyBody: () => ({ status: 'busy' }),
  },
  work: async () => {
    const result = await purgeEligibleMaps();
    const unfinished = result.failed + result.deferred;
    return {
      outcome: unfinished > 0 ? 'partial' : 'purged',
      workDone: result.tombstoned > 0,
      failure: unfinished > 0
        ? { reason: `${unfinished} of ${result.selected} maps were not erased`, retryable: true }
        : undefined,
      telemetry: result,
      body: { status: 'purged', ...result },
    };
  },
};
