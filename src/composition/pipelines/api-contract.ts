/** `deferred`: owed, but the invocation had too little time left to start it. */
export type CronBatchStepStatus = 'ok' | 'failed' | 'skipped' | 'deferred';

export type CronBatchResponse = {
  steps: { name: string; status: CronBatchStepStatus }[];
};
