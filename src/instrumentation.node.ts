import { recordCostMetric } from '@/data/telemetry/cost-metrics';
import { createFailureSink } from '@/data/telemetry/feature-failures';
import { deferAfterResponse } from '@/lib/after-response';
import { setWorkDeferrer } from '@/lib/deferred-work';
import { recordFailure, setFailureSink } from '@/lib/failure-report';
import { configureNeonColdStartMetricSink } from '@/lib/neon-cold-start-retry';

export function registerNeonColdStartTelemetry(): void {
  configureNeonColdStartMetricSink((metadata) =>
    recordCostMetric('neon_cold_start_retry', { ...metadata }),
  );
}

/** Lets lower layers move bookkeeping past the response; outside a request scope the caller awaits it instead. */
export function registerAfterResponseWork(): void {
  setWorkDeferrer(deferAfterResponse);
}

/** Stores the failures that features and jobs report. */
export function registerFailureSink(): void {
  setFailureSink(createFailureSink());
}

/**
 * Stores an error nothing handled. Only the route's pattern is kept: the
 * request's own path and headers can identify a user.
 */
export function recordUnhandledError(error: unknown, { routePath, routeType }: { routePath: string; routeType: string }): Promise<void> {
  return recordFailure(routePath, `unhandled ${routeType} error`, error);
}
