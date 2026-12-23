import { recordCostMetric } from '@/data/telemetry/cost-metrics';
import { createFailureSink } from '@/data/telemetry/job-failures';
import { deferAfterResponse, holdInvocationFor } from '@/lib/after-response';
import { setWorkDeferrer } from '@/lib/deferred-work';
import { setFailureSink } from '@/lib/failure-report';
import { configureNeonColdStartMetricSink } from '@/lib/neon-cold-start-retry';

/**
 * The retried read waits only briefly for this write. The invocation is also
 * kept alive for it, so a slow one can finish after the response. Outside a
 * request the read's own wait is all there is.
 */
export function registerNeonColdStartTelemetry(): void {
  configureNeonColdStartMetricSink((metadata) => {
    const write = recordCostMetric('neon_cold_start_retry', { ...metadata });
    holdInvocationFor(write);
    return write;
  });
}

/** Lets lower layers move bookkeeping past the response; outside a request scope the caller awaits it instead. */
export function registerAfterResponseWork(): void {
  setWorkDeferrer(deferAfterResponse);
}

/** Stores the failures that jobs report. */
export function registerFailureSink(): void {
  setFailureSink(createFailureSink());
}
