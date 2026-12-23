import type { ReactNode } from 'react';
import { DistributionBars } from '@/components/ui/distribution-bars';
import { EmptyState } from '@/components/ui/empty-state';
import type { ShareSegment } from '@/components/ui/stacked-share-bar';
import { CONVEX_JOBS, type ConvexJobEntry } from '@/data/job-runs/convex-jobs';
import { DAILY_JOBS, type DailyJobEntry } from '@/config/daily-jobs';
import { refreshVolume as refreshVolumeOf } from '@/data/telemetry/cron-stats';
import type { StoredJobFailure } from '@/data/telemetry/job-failures';
import { JOB_OUTCOME_RULES, refreshVolumeSummary, type SubsystemStatus } from '@/data/telemetry/health-metrics';
import type { DateRange, RefreshVolumePoint } from '@/data/telemetry/types';
import { AdminTrendChart } from '../charts';
import { trendSeries } from '../period';
import { loadSection, SECTION_LOAD_FAILED } from '../load-section';
import { loadCronSignals } from '../load-signals';
import { getJobFailuresShared, getPriceRefreshDaysShared, readConvexJobRunsShared } from '../shared-reads';
import { deriveConvexJobStatus, deriveJobStatus, mapLoaded, type CronSignals, type Loaded } from '../signals';
import { TitledBlock } from '../TitledBlock';
import { formatDurationMs, toneOutcomes, type TonedOutcome } from './cron-outcomes';
import { DetailBody, DetailCaption } from './DetailBlocks';
import { FailureRows } from './FailureRows';
import { StatusRow } from './StatusRow';
import { formatCount } from '@/lib/format/number';
import { formatUtcMinute } from '@/lib/format/time';

function OutcomeBars({ outcomes, ariaLabel }: { outcomes: TonedOutcome[]; ariaLabel: string }) {
  return (
    <div className="-mx-3.5">
      <DistributionBars
        rows={outcomes.map((o) => ({
          key: o.outcome,
          label: o.outcome,
          count: o.count,
          tone: o.tone,
          detail: `avg ${formatDurationMs(o.avgDurationMs)}`,
        }))}
        sort="none"
        fill="share"
        ariaLabel={ariaLabel}
      />
    </div>
  );
}

function shareOf(outcomes: Loaded<TonedOutcome[]>): ShareSegment[] | undefined {
  if (outcomes === SECTION_LOAD_FAILED || outcomes.length === 0) return undefined;
  return outcomes.map((o) => ({ label: o.outcome, value: o.count, tone: o.tone }));
}

function RunOutcomes({ job, outcomes }: { job: DailyJobEntry; outcomes: Loaded<TonedOutcome[]> }) {
  if (outcomes === SECTION_LOAD_FAILED) return <DetailCaption>Run history unavailable.</DetailCaption>;
  if (outcomes.length === 0) return <EmptyState inset>No runs in this period.</EmptyState>;
  return (
    <TitledBlock title="Runs by outcome">
      <OutcomeBars outcomes={outcomes} ariaLabel={`${job.label} runs by outcome`} />
    </TitledBlock>
  );
}

function RefreshVolume({ refreshVolume }: { refreshVolume: Loaded<RefreshVolumePoint[]> }) {
  if (refreshVolume === SECTION_LOAD_FAILED) return <DetailCaption>Refresh volume unavailable.</DetailCaption>;
  if (refreshVolume.length === 0) {
    return <EmptyState inset>No price refreshes recorded this period.</EmptyState>;
  }
  const volumeTrend = trendSeries(
    refreshVolume.map((p) => p.day),
    refreshVolume.map((p) => p.fetched),
  );
  return (
    <>
      <DetailCaption>{refreshVolumeSummary(refreshVolume)}</DetailCaption>
      <TitledBlock title="Rows fetched by day">
        <AdminTrendChart
          points={volumeTrend.points}
          labels={volumeTrend.labels}
          unit="count"
          ariaLabel="Rows fetched by day"
        />
      </TitledBlock>
    </>
  );
}

function GscCaption({ crons }: { crons: Loaded<CronSignals> }) {
  if (crons === SECTION_LOAD_FAILED) return null;
  if (!crons.gscConfigured) return <EmptyState inset kind="disconnected">Search Console not connected.</EmptyState>;
  return (
    <DetailCaption>
      Google data lags ~2–3 days · last synced {formatUtcMinute(crons.gscLastSyncedAt, { empty: 'never' })}
    </DetailCaption>
  );
}

/** The job's failures in the period, latest first, so the last reason stays visible after it recovers. */
function JobFailures({ failures }: { failures: Loaded<StoredJobFailure[]> }) {
  if (failures === SECTION_LOAD_FAILED) return <DetailCaption>Failure history unavailable.</DetailCaption>;
  if (failures.length === 0) return <DetailCaption>No failures recorded this period.</DetailCaption>;
  return (
    <TitledBlock title="Failures">
      <FailureRows failures={failures} />
    </TitledBlock>
  );
}

export interface JobTask {
  job: DailyJobEntry;
  status: SubsystemStatus;
  outcomes: Loaded<TonedOutcome[]>;
  failures: Loaded<StoredJobFailure[]>;
}

export interface ConvexTask {
  job: ConvexJobEntry;
  status: SubsystemStatus;
  failures: Loaded<StoredJobFailure[]>;
}

export interface ScheduledTasks {
  jobs: JobTask[];
  convexJobs: ConvexTask[];
  refreshVolume: Loaded<RefreshVolumePoint[]>;
  crons: Loaded<CronSignals>;
}

/** What a job shows above its runs, for the jobs that have more to show. */
function jobExtra(job: DailyJobEntry, tasks: ScheduledTasks): ReactNode {
  if (job.name === 'cron:prices') return <RefreshVolume refreshVolume={tasks.refreshVolume} />;
  if (job.name === 'cron:gsc') return <GscCaption crons={tasks.crons} />;
  return null;
}

/** Every scheduled job's status, runs and failures, as of the range end. A failed read marks only what it feeds. */
export async function loadScheduledTasks(range: DateRange): Promise<ScheduledTasks> {
  const [crons, refreshDays, failures, convexRuns] = await Promise.all([
    loadSection('scheduled-jobs', () => loadCronSignals(range)),
    loadSection('price-refresh-days', () => getPriceRefreshDaysShared(range)),
    loadSection('job-failures', () => getJobFailuresShared(range)),
    loadSection('convex-jobs', readConvexJobRunsShared),
  ]);
  const failuresOf = (name: string) => mapLoaded(failures, (all) => all.filter((failure) => failure.scope === name));
  return {
    jobs: DAILY_JOBS.map((job): JobTask => ({
      job,
      status: deriveJobStatus(crons, job, range.to),
      outcomes: mapLoaded(crons, ({ outcomes }) => toneOutcomes(outcomes[job.action], JOB_OUTCOME_RULES[job.action])),
      failures: failuresOf(job.name),
    })),
    convexJobs: CONVEX_JOBS.map((job): ConvexTask => ({
      job,
      status: deriveConvexJobStatus(convexRuns, job, range.to),
      failures: failuresOf(job.name),
    })),
    refreshVolume: mapLoaded(refreshDays, refreshVolumeOf),
    crons,
  };
}

export function ScheduledTaskRows({ tasks }: { tasks: ScheduledTasks }) {
  return (
    <>
      {tasks.jobs.map(({ job, status, outcomes, failures }) => (
        <StatusRow key={job.name} label={job.label} status={status} share={shareOf(outcomes)}>
          <DetailBody>
            {jobExtra(job, tasks)}
            <RunOutcomes job={job} outcomes={outcomes} />
            <JobFailures failures={failures} />
          </DetailBody>
        </StatusRow>
      ))}
      {tasks.convexJobs.map(({ job, status, failures }) => (
        <StatusRow key={job.name} label={job.label} status={status}>
          <DetailBody>
            <DetailCaption>Runs in Convex every {formatCount(job.everyHours, 'hour')}.</DetailCaption>
            <JobFailures failures={failures} />
          </DetailBody>
        </StatusRow>
      ))}
    </>
  );
}
