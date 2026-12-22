import type { SDE_MAX_DURATION_SECONDS } from '@/config/sde';
import type { CronRefreshSdeResponse } from '@/data/eve-data/api-contract';
import { defineCronRoute } from '@/composition/pipelines/cron-gate';
import { recoverSdeDeclaration } from './declaration';

export const maxDuration: typeof SDE_MAX_DURATION_SECONDS = 300;

// authz: cron
// input: none
export const GET = defineCronRoute<CronRefreshSdeResponse>(recoverSdeDeclaration);
