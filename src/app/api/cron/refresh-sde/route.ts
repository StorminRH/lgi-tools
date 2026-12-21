import type { CronRefreshSdeResponse } from '@/data/eve-data/api-contract';
import { defineCronRoute } from '@/composition/pipelines/cron-gate';
import { refreshSdeDeclaration } from './declaration';

/**
 * Runs at the end of CCP's daily downtime, six minutes before the daily
 * batch. Evaluate the current manifest under the SDE advisory lock so a
 * concurrent import cannot make the decision stale.
 */
export const maxDuration = 300;

// authz: cron
// input: none
export const GET = defineCronRoute<CronRefreshSdeResponse>(refreshSdeDeclaration);
