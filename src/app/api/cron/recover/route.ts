import type { CronBatchResponse } from '@/composition/pipelines/api-contract';
import { defineRecoveryRoute } from '@/composition/pipelines/job-recovery';
import { recoverableJobs } from './jobs';

/** Matches RUN_LIMIT_MS, after which an unfinished run counts as dead. */
export const maxDuration = 300;

// authz: cron
// input: none
export const GET = defineRecoveryRoute<CronBatchResponse>(recoverableJobs);
