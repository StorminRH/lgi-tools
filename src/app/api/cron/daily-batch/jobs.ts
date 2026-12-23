import { cronJob } from '@/composition/pipelines/cron-gate';
import { housekeepingDeclaration } from '../housekeeping/declaration';
import { purgeMapsDeclaration } from '../purge-maps/declaration';
import { refreshIndustryIndicesDeclaration } from '../refresh-industry-indices/declaration';
import { refreshPricesDeclaration } from '../refresh-prices/declaration';
import { refreshWhStaticsDeclaration } from '../refresh-wh-statics/declaration';
import { revalueNetWorthDeclaration } from '../revalue-net-worth/declaration';

/** The daily batch, in order. A job added here is also covered by recovery. */
export const dailyBatchJobs = [
  cronJob(purgeMapsDeclaration),
  cronJob(refreshPricesDeclaration),
  cronJob(refreshIndustryIndicesDeclaration),
  cronJob(revalueNetWorthDeclaration),
  cronJob(refreshWhStaticsDeclaration),
  cronJob(housekeepingDeclaration),
];
