import type { CronBatchResponse } from '@/composition/pipelines/api-contract';
import {
  cronBatchStep,
  defineCronBatchRoute,
} from '@/composition/pipelines/cron-gate';
import { housekeepingDeclaration } from '../housekeeping/declaration';
import { purgeMapsDeclaration } from '../purge-maps/declaration';
import { refreshIndustryIndicesDeclaration } from '../refresh-industry-indices/declaration';
import { refreshPricesDeclaration } from '../refresh-prices/declaration';
import { refreshWhStaticsDeclaration } from '../refresh-wh-statics/declaration';
import { revalueNetWorthDeclaration } from '../revalue-net-worth/declaration';

/**
 * Start the batch four minutes after GSC, which starts two minutes after
 * SDE. This leaves room for the usual runs while avoiding a five-minute
 * idle gap that can put Neon to sleep as the batch starts. The jobs have
 * separate invocations, so the schedule alone cannot guarantee ordering.
 *
 * Within the batch, only revalue net worth after a price refresh. Otherwise
 * the board keeps the previous day. Housekeeping runs last on its own budget.
 */
export const maxDuration = 300;

const isMonday = (now: Date): boolean => now.getUTCDay() === 1;

// authz: cron
// input: none
export const GET = defineCronBatchRoute<CronBatchResponse>([
  cronBatchStep(purgeMapsDeclaration),
  cronBatchStep(refreshPricesDeclaration),
  cronBatchStep(refreshIndustryIndicesDeclaration),
  cronBatchStep(revalueNetWorthDeclaration, undefined, refreshPricesDeclaration),
  cronBatchStep(refreshWhStaticsDeclaration, isMonday),
  cronBatchStep(housekeepingDeclaration),
]);
