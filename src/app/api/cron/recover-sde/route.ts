import type { CronRefreshSdeResponse } from '@/data/eve-data/api-contract';
import { defineCronRoute } from '@/composition/pipelines/cron-gate';
import { recoverSdeDeclaration } from './declaration';

export const maxDuration = 300;

// authz: cron
// input: none
export const GET = defineCronRoute<CronRefreshSdeResponse>(recoverSdeDeclaration);
