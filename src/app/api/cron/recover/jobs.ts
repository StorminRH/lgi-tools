import { cronJob } from '@/composition/pipelines/cron-gate';
import { dailyBatchJobs } from '../daily-batch/jobs';
import { refreshGscDeclaration } from '../refresh-gsc/declaration';
import { recoverSdeDeclaration } from './declaration';

/**
 * Every daily job, in the order the day runs them. The SDE comes first: it
 * keeps its own record, and a new release adds the types prices then covers.
 */
export const recoverableJobs = [
  cronJob(recoverSdeDeclaration),
  cronJob(refreshGscDeclaration),
  ...dailyBatchJobs,
];
