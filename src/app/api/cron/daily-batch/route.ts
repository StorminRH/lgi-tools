import type { CronBatchResponse } from '@/composition/pipelines/api-contract';
import { defineCronBatchRoute } from '@/composition/pipelines/cron-gate';
import { dailyBatchJobs } from './jobs';

/**
 * Start the batch four minutes after GSC, which starts two minutes after
 * SDE. This leaves room for the usual runs while avoiding a five-minute
 * idle gap that can put Neon to sleep as the batch starts. The jobs have
 * separate invocations, so the schedule alone cannot guarantee ordering.
 *
 * Within the batch, only revalue net worth after a price refresh. Otherwise
 * the board keeps the previous day until a recovery run prices the market.
 * Housekeeping runs last on its own budget.
 */
export const maxDuration = 300;

// authz: cron
// input: none
export const GET = defineCronBatchRoute<CronBatchResponse>(dailyBatchJobs);
