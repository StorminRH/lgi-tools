import { cronJob } from '@/composition/pipelines/cron-gate';
import { dailyBatchJobs } from '../daily-batch/jobs';
import { refreshGscDeclaration } from '../refresh-gsc/declaration';
import { recoverSdeDeclaration } from './declaration';

/**
 * Every daily job, in the order a recovery delivery takes them. The SDE comes
 * first: it keeps its own record, and a new release adds the types prices then
 * covers. GSC comes last: it is the slowest and nothing waits for it.
 */
export const recoverableJobs = [
  cronJob(recoverSdeDeclaration),
  ...dailyBatchJobs,
  cronJob(refreshGscDeclaration),
];
