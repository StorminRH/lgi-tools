import type { SDE_MAX_DURATION_SECONDS } from '@/config/sde';
import type { CronRefreshSdeResponse } from '@/data/eve-data/api-contract';
import { defineCronRoute } from '@/composition/pipelines/cron-gate';
import { drainSdeInvalidation } from '@/composition/pipelines/sde-invalidation';
import { refreshSdeDeclaration } from './declaration';

/**
 * Runs at the end of CCP's daily downtime, six minutes before the daily
 * batch. Evaluate the current manifest under the SDE advisory lock so a
 * concurrent import cannot make the decision stale.
 */
export const maxDuration: typeof SDE_MAX_DURATION_SECONDS = 300;

// authz: cron
// input: none
export const GET = defineCronRoute<CronRefreshSdeResponse>(refreshSdeDeclaration);

// Manual publication has already selected the data. A scheduled GET could
// immediately supersede a ZIP recovery or contact CCP during rollback. Its own
// action keeps busy and failed expiries out of the release check's health.
export const POST = defineCronRoute<CronRefreshSdeResponse | { status: 'cache-only' }>({
  ...refreshSdeDeclaration,
  action: 'cron_sde_cache',
  capability: 'cron.refresh-sde',
  work: async ({ database }) => ({
    outcome: 'cache-only',
    workDone: await drainSdeInvalidation(database),
    body: { status: 'cache-only' },
  }),
});
