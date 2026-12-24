import { cache } from 'react';
import { DAILY_JOBS, type DailyJobName } from '@/config/daily-jobs';
import { isGscConfigured } from '@/data/gsc/constants';
import { describeJobRun, describeSdeRun, type JobRecord } from '@/data/job-runs/records';
import { fallbackRate } from '@/data/telemetry/cron-stats';
import type { DateRange } from '@/data/telemetry/types';
import { readEsiBudgetSnapshot } from '@/platform/esi/scoreboard';
import { rangeFor, type RangeKey } from './period';
import { loadDeployMarkers } from './deploy-markers';
import {
  getCapabilityLatencyShared,
  getCapabilityOutcomeStatsShared,
  getCronOutcomesShared,
  getLastCronRunsShared,
  getLastSyncedAtShared,
  getPriceRefreshDaysShared,
  getPriceSourceDegradationShared,
  getSdeOperationsShared,
  getStaticsSummaryShared,
  readConvexJobRunsShared,
  readJobRunsShared,
} from './shared-reads';
import { loadSection, SECTION_LOAD_FAILED } from './load-section';
import { deriveSliSignals, type AdminSignals, type CronSignals, type SliReads } from './signals';

/** Each job's own record. A failed read leaves out only its own records, so the run history still shows. */
async function loadJobRecords(now: number): Promise<Map<DailyJobName, JobRecord>> {
  const [runs, sde] = await Promise.all([
    loadSection('admin-signals.job-records', readJobRunsShared),
    loadSection('admin-signals.sde-record', getSdeOperationsShared),
  ]);
  const records = new Map<DailyJobName, JobRecord>();
  for (const job of DAILY_JOBS) {
    const run = runs === SECTION_LOAD_FAILED ? undefined : runs.get(job.name);
    if (run) records.set(job.name, describeJobRun(run, job, now));
  }
  const sdeRecord = sde === SECTION_LOAD_FAILED ? null : describeSdeRun(sde);
  if (sdeRecord) records.set('cron:sde', sdeRecord);
  return records;
}

/** Every tracked cron's latest run and outcomes, for the overview and the health page. */
export async function loadCronSignals(range: DateRange): Promise<CronSignals> {
  const gscConfigured = isGscConfigured();
  const [lastRuns, outcomes, records, gscLastSyncedAt] = await Promise.all([
    getLastCronRunsShared(),
    getCronOutcomesShared(range),
    loadJobRecords(range.to.getTime()),
    gscConfigured ? getLastSyncedAtShared() : Promise.resolve(null),
  ]);
  return {
    lastRuns,
    outcomes,
    records,
    gscConfigured,
    gscLastSyncedAt,
  };
}

/**
 * The two capability reads every service level is derived from, for the
 * overview and the health page. Each is its own section, so one failed read
 * marks only the levels it feeds.
 */
export async function loadSliReads(range: DateRange): Promise<SliReads> {
  const [outcomes, latency] = await Promise.all([
    loadSection('capability-outcomes', () => getCapabilityOutcomeStatsShared(range)),
    loadSection('capability-latency', () => getCapabilityLatencyShared(range)),
  ]);
  return { outcomes, latency };
}

// One read per request feeds both the attention list and the status cards.
// Each source is its own section, so one failed read leaves the rest intact.
export const loadAdminSignals = cache(async (rangeKey: RangeKey): Promise<AdminSignals> => {
  const range = rangeFor(rangeKey);
  const [crons, convexJobs, budget, fallback, budgetExhaustions, sli, statics, releases] = await Promise.all([
    loadSection('admin-signals.crons', () => loadCronSignals(range)),
    loadSection('admin-signals.convex-jobs', readConvexJobRunsShared),
    loadSection('admin-signals.budget', readEsiBudgetSnapshot),
    loadSection('admin-signals.fallback', async () => fallbackRate(await getPriceRefreshDaysShared(range))),
    loadSection('admin-signals.budget-exhaustions', async () => (await getPriceSourceDegradationShared(range)).budgetExhaustions),
    loadSection('admin-signals.sli', async () => deriveSliSignals(await loadSliReads(range))),
    loadSection('admin-signals.statics', getStaticsSummaryShared),
    loadSection('admin-signals.releases', loadDeployMarkers),
  ]);
  return { now: range.to, crons, convexJobs, budget, fallback, budgetExhaustions, sli, statics, releases };
});
