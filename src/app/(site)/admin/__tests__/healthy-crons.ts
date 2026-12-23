import { DAILY_JOBS } from '@/config/daily-jobs';
import { splitCronOutcomes } from '@/data/telemetry/cron-stats';
import { JOB_OUTCOME_RULES } from '@/data/telemetry/health-metrics';
import type { CronSignals } from '../signals';

/** Every job ran three hours before `now` with its normal result, and Search Console is not connected. */
export function healthyCrons(now: Date): CronSignals {
  const timestamp = new Date(now.getTime() - 3 * 3_600_000);
  return {
    lastRuns: DAILY_JOBS.map(({ action }) => ({ action, timestamp, outcome: JOB_OUTCOME_RULES[action].healthy[0] })),
    outcomes: splitCronOutcomes(DAILY_JOBS.map(({ action }) => ({
      action, outcome: JOB_OUTCOME_RULES[action].healthy[0], count: 30, avgDurationMs: 900,
    }))),
    records: new Map(),
    gscConfigured: false,
    gscLastSyncedAt: null,
  };
}
