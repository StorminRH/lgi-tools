import {
  capabilitySuccessRate,
  esiAvailability,
  type CapabilityLatency,
  type CapabilityOutcomeStat,
} from '@/data/telemetry/capability-stats';
import {
  type AlertTarget,
  deriveCronStatus,
  deriveEsiSourceStatus,
  deriveGscStatus,
  ESI_AVAILABILITY_TARGET,
  JOB_OUTCOME_RULES,
  type StatusLevel,
  type SubsystemStatus,
  targetLevel,
} from '@/data/telemetry/health-metrics';
import { CONVEX_JOBS, type ConvexJobEntry } from '@/data/job-runs/convex-jobs';
import { DAILY_JOBS, type DailyJobEntry, type DailyJobName } from '@/config/daily-jobs';
import type { ConvexJobRun } from '@/data/job-runs/convex-doors';
import { describeConvexRun } from '@/data/job-runs/convex-runs';
import type { JobRecord } from '@/data/job-runs/records';
import type { CronOutcomes } from '@/data/telemetry/cron-stats';
import type { CronLastRun, FallbackRateData } from '@/data/telemetry/types';
import { ESI_BUDGET_FLOOR } from '@/platform/esi';
import type { EsiBudgetSnapshot } from '@/platform/esi/scoreboard';
import { adminHref, SCHEDULED_TASKS_ANCHOR } from './admin-sections';
import { SECTION_LOAD_FAILED } from './load-section';
import { getOrInsertComputed } from '@/lib/array';
import { formatCount, formatPct, formatQuantity } from '@/lib/format/number';
import { formatRelativeTime, formatUtcMinute } from '@/lib/format/time';
import { DAY_MS } from '@/lib/iso-date';

export interface CronSignals {
  lastRuns: CronLastRun[];
  outcomes: CronOutcomes;
  /** Each job's own record of its latest run. A job that has none yet is left out. */
  records: ReadonlyMap<DailyJobName, JobRecord>;
  gscConfigured: boolean;
  gscLastSyncedAt: Date | null;
}

export interface SliSignals {
  readSuccess: Loaded<number | null>;
  mutationSuccess: Loaded<number | null>;
  latencyP95: Loaded<number | null>;
  esiSuccess: Loaded<number | null>;
}

// Each source loads on its own, so one failed read marks only its own lines.
export type Loaded<T> = T | typeof SECTION_LOAD_FAILED;

export function mapLoaded<T, U>(value: Loaded<T>, derive: (loaded: T) => U): Loaded<U> {
  return value === SECTION_LOAD_FAILED ? SECTION_LOAD_FAILED : derive(value);
}

/** The capability outcome and latency reads every service level is derived from. */
export interface SliReads {
  outcomes: Loaded<CapabilityOutcomeStat[]>;
  latency: Loaded<CapabilityLatency>;
}

/** The headline service levels from the capability outcome and latency reads. */
export function deriveSliSignals({ outcomes, latency }: SliReads): SliSignals {
  return {
    readSuccess: mapLoaded(outcomes, (rows) => capabilitySuccessRate(rows, 'read')),
    mutationSuccess: mapLoaded(outcomes, (rows) => capabilitySuccessRate(rows, 'mutation')),
    latencyP95: mapLoaded(latency, (read) => read.p95),
    esiSuccess: mapLoaded(outcomes, (rows) => esiAvailability(rows).rate),
  };
}

export interface AdminSignals {
  now: Date;
  crons: Loaded<CronSignals>;
  convexJobs: Loaded<ConvexJobRun[]>;
  budget: Loaded<EsiBudgetSnapshot | null>;
  fallback: Loaded<FallbackRateData>;
  budgetExhaustions: Loaded<number>;
  sli: Loaded<SliSignals>;
  statics: Loaded<{ feedVersion: string; totalDifferences: number } | null>;
  releases: Loaded<{ date: string; label: string }[]>;
}

// The page each attention item and unread source sends the operator to.
const PAGE_ACTIONS = {
  health: { label: 'Open health', href: adminHref('health') },
  esi: { label: 'Open ESI', href: adminHref('esi') },
  jobs: { label: 'View jobs', href: adminHref('health', { hash: SCHEDULED_TASKS_ANCHOR }) },
  statics: { label: 'Open statics', href: adminHref('statics') },
  staticsReview: { label: 'Review snapshot', href: adminHref('statics') },
} satisfies Record<string, AttentionItem['action']>;

// Where an operator goes to see a source directly when the overview could not read it.
const SOURCES: Record<Exclude<keyof AdminSignals, 'now'>, { label: string; page: AttentionItem['action'] }> = {
  crons: { label: 'scheduled jobs', page: PAGE_ACTIONS.jobs },
  convexJobs: { label: 'Convex jobs', page: PAGE_ACTIONS.jobs },
  budget: { label: 'ESI error budget', page: PAGE_ACTIONS.esi },
  fallback: { label: 'price source', page: PAGE_ACTIONS.esi },
  budgetExhaustions: { label: 'price source', page: PAGE_ACTIONS.esi },
  sli: { label: 'service levels', page: PAGE_ACTIONS.health },
  statics: { label: 'statics review', page: PAGE_ACTIONS.statics },
  releases: { label: 'releases', page: PAGE_ACTIONS.health },
};

const UNAVAILABLE = { level: 'neutral', value: 'unavailable' } as const satisfies SubsystemStatus;

function unavailableLine(id: string, label: string): StatusLine {
  return { id, label, ...UNAVAILABLE };
}

const RETRYING: ReadonlySet<JobRecord['state']> = new Set(['Retry pending', 'Interrupted']);

/**
 * A job's status with what its own record adds: that it is running now, or
 * why its latest run failed and whether it will be tried again today.
 */
export function withJobRecord(status: SubsystemStatus, record: JobRecord | null, now: Date): SubsystemStatus {
  if (!record) return status;
  // A missed run has no attempts or failure of its own. The stored details belong to an earlier run.
  if (record.state === 'Missed') {
    return { level: status.level === 'red' ? 'red' : 'amber', value: 'missed', note: `next run ${formatUtcMinute(record.next)}` };
  }
  const ago = formatRelativeTime(record.startedAt, now.getTime(), 'd');
  if (record.state === 'Running') return { level: 'neutral', value: 'running', note: `started ${ago}` };
  if (record.reason === null) return status;
  const retrying = RETRYING.has(record.state);
  const tries = record.attempts > 0 ? [formatCount(record.attempts, 'attempt')] : [];
  return {
    level: retrying ? 'amber' : 'red',
    value: retrying ? 'retrying' : 'failing',
    note: [record.reason, ...tries, retrying ? `next try ${formatUtcMinute(record.next)}` : ago].join(' · '),
  };
}

const expectedEveryHours = (job: DailyJobEntry) => ('weekday' in job ? 7 * 24 : 24);

/** One job's status: its run history, and what its own record says about the latest run. */
export function deriveJobStatus(crons: Loaded<CronSignals>, job: DailyJobEntry, now: Date): SubsystemStatus {
  if (crons === SECTION_LOAD_FAILED) return UNAVAILABLE;
  const history = {
    lastRun: crons.lastRuns.find((run) => run.action === job.action) ?? null,
    outcomes: crons.outcomes[job.action],
    now,
  };
  const record = crons.records.get(job.name) ?? null;
  if (job.name === 'cron:gsc') {
    const status = deriveGscStatus({ ...history, configured: crons.gscConfigured, lastSyncedAt: crons.gscLastSyncedAt });
    return crons.gscConfigured ? withJobRecord(status, record, now) : status;
  }
  const status = deriveCronStatus({
    ...history,
    ...JOB_OUTCOME_RULES[job.action],
    expectedEveryHours: expectedEveryHours(job),
  });
  return withJobRecord(status, record, now);
}

/** How late a Convex retry may start before it counts as one that will not. */
const RETRY_GRACE_MS = 10 * 60_000;

/** A Convex job's status. Convex keeps only the latest run, so there is no history to read. */
export function deriveConvexJobStatus(runs: Loaded<readonly ConvexJobRun[]>, job: ConvexJobEntry, now: Date): SubsystemStatus {
  if (runs === SECTION_LOAD_FAILED) return UNAVAILABLE;
  const run = runs.find((latest) => latest.job === job.name);
  if (!run) return { level: 'neutral', value: 'no runs yet' };
  if (run.retryAt !== null && now.getTime() > run.retryAt + RETRY_GRACE_MS) {
    return { level: 'red', value: 'stale', note: `${run.reason} · the retry due ${formatUtcMinute(new Date(run.retryAt))} never ran` };
  }
  const record = describeConvexRun(run, job);
  const status = deriveCronStatus({
    healthy: ['ran'],
    lastRun: { timestamp: record.startedAt, outcome: 'ran' },
    outcomes: [],
    expectedEveryHours: job.everyHours,
    now,
  });
  return withJobRecord(status, record, now);
}

// Targets are the operator's alert lines, not published SLOs. A breach of
// `warn` turns the row amber and a breach of `fail` turns it red.
const SLI_TARGETS = {
  readSuccess: { warn: 0.99, fail: 0.95, direction: 'min' },
  mutationSuccess: { warn: 0.99, fail: 0.95, direction: 'min' },
  esiSuccess: ESI_AVAILABILITY_TARGET,
  latencyP95: { warn: 1500, fail: 3000, direction: 'max' },
} as const satisfies Record<keyof SliSignals, AlertTarget>;

export function sliLevel(key: keyof SliSignals, value: Loaded<number | null>): StatusLevel {
  if (value === SECTION_LOAD_FAILED || value === null || Number.isNaN(value)) return 'neutral';
  return targetLevel(value, SLI_TARGETS[key]);
}

export function formatSliValue(key: keyof SliSignals, value: Loaded<number | null>): string {
  if (value === SECTION_LOAD_FAILED) return 'unavailable';
  if (value === null || Number.isNaN(value)) return 'no data';
  if (key === 'latencyP95') return `${formatQuantity(value)} ms`;
  return formatPct(value * 100);
}

export function sliTargetLabel(key: keyof SliSignals): string {
  const target = SLI_TARGETS[key];
  if (target.direction === 'max') return `≤ ${formatQuantity(target.warn)} ms`;
  return `≥ ${Math.round(target.warn * 100)}%`;
}

/**
 * One row of a status card: a subsystem's verdict under its label. `quiet`
 * keeps it off the attention list: amber that informs rather than asks for
 * action, or a line whose attention item is built elsewhere.
 */
export interface StatusLine extends SubsystemStatus {
  id: string;
  label: string;
}

export type StatusGroupId = 'app' | 'esi' | 'jobs';

export interface StatusGroup {
  id: StatusGroupId;
  lines: StatusLine[];
}

function sliLine(id: keyof SliSignals, label: string, sli: Loaded<SliSignals>): StatusLine {
  if (sli === SECTION_LOAD_FAILED) return unavailableLine(id, label);
  return {
    id,
    label,
    value: formatSliValue(id, sli[id]),
    note: `target ${sliTargetLabel(id)}`,
    level: sliLevel(id, sli[id]),
  };
}

/**
 * The one reading of the ESI error budget against the dispatch floor, for
 * the overview's line and the ESI page's budget card alike.
 */
export function deriveBudgetStatus(budget: EsiBudgetSnapshot | null): SubsystemStatus & { level: 'red' | 'green' } {
  if (budget === null) {
    return { level: 'red', value: 'unavailable', note: 'scoreboard unavailable · dispatch paused' };
  }
  const below = budget.effectiveRemaining < ESI_BUDGET_FLOOR;
  return {
    level: below ? 'red' : 'green',
    value: `${formatQuantity(budget.effectiveRemaining)} left`,
    note: `floor ${ESI_BUDGET_FLOOR} · ${below ? 'dispatch paused' : 'live'}`,
  };
}

type Release = { date: string; label: string };

function releaseLine(releases: Loaded<Release[]>, now: Date): StatusLine {
  if (releases === SECTION_LOAD_FAILED) return unavailableLine('release', 'Latest release');
  const latest = releases.reduce<Release | null>(
    (best, release) => (best === null || release.date > best.date ? release : best),
    null,
  );
  if (latest === null) {
    return { id: 'release', label: 'Latest release', value: 'none', level: 'neutral' };
  }
  const days = Math.max(0, Math.floor((now.getTime() - Date.parse(latest.date)) / DAY_MS));
  return {
    id: 'release',
    label: 'Latest release',
    value: latest.label,
    note: `${latest.date} · ${days === 0 ? 'today' : `${days}d ago`}`,
    level: 'neutral',
  };
}

function priceSourceLine(signals: AdminSignals): StatusLine {
  const { fallback, budgetExhaustions } = signals;
  if (fallback === SECTION_LOAD_FAILED || budgetExhaustions === SECTION_LOAD_FAILED) {
    return unavailableLine('price-source', 'Price source');
  }
  const status = deriveEsiSourceStatus({ fallback, budgetExhaustions });
  // Some Fuzzwork fallback is the design working; only a majority fallback needs you.
  return { id: 'price-source', label: 'Price source', ...status, quiet: status.level !== 'red' };
}

function budgetLine(budget: Loaded<EsiBudgetSnapshot | null>): StatusLine {
  if (budget === SECTION_LOAD_FAILED) return unavailableLine('budget', 'Error budget');
  return { id: 'budget', label: 'Error budget', ...deriveBudgetStatus(budget) };
}

function cronLines({ crons, convexJobs, now }: AdminSignals): StatusLine[] {
  const daily = DAILY_JOBS.map((job) => {
    const id = job.name.replace(':', '-');
    if (crons === SECTION_LOAD_FAILED) return unavailableLine(id, job.label);
    return { id, label: job.label, ...deriveJobStatus(crons, job, now) };
  });
  const convex = CONVEX_JOBS.map((job) => {
    const id = job.name.replace(':', '-');
    if (convexJobs === SECTION_LOAD_FAILED) return unavailableLine(id, job.label);
    return { id, label: job.label, ...deriveConvexJobStatus(convexJobs, job, now) };
  });
  return [...daily, ...convex];
}

const STATUS_GROUP_LINES: Record<StatusGroupId, (signals: AdminSignals) => StatusLine[]> = {
  app: (signals) => [
    sliLine('readSuccess', 'Page & tool reads', signals.sli),
    sliLine('mutationSuccess', 'Mutations', signals.sli),
    sliLine('latencyP95', 'p95 latency', signals.sli),
    releaseLine(signals.releases, signals.now),
  ],
  esi: (signals) => [
    budgetLine(signals.budget),
    sliLine('esiSuccess', 'ESI availability', signals.sli),
    priceSourceLine(signals),
  ],
  jobs: cronLines,
};

/** One status card's lines; each card reads the same request-cached signals. */
export function deriveStatusLines(signals: AdminSignals, id: StatusGroupId): StatusLine[] {
  return STATUS_GROUP_LINES[id](signals);
}

export function deriveStatusGroups(signals: AdminSignals): StatusGroup[] {
  return (['app', 'esi', 'jobs'] as const).map((id) => ({ id, lines: deriveStatusLines(signals, id) }));
}

export interface AttentionItem {
  id: string;
  level: 'red' | 'amber';
  title: string;
  detail?: string;
  action: { label: string; href: string };
}

function isAlert(level: StatusLevel): level is 'red' | 'amber' {
  return level === 'red' || level === 'amber';
}

function staticsAttention(statics: AdminSignals['statics']): AttentionItem[] {
  if (statics === null || statics === SECTION_LOAD_FAILED) return [];
  return [
    {
      id: 'statics',
      level: 'amber',
      title: `Wormhole statics feed v${statics.feedVersion} is waiting for review`,
      detail: formatCount(statics.totalDifferences, 'assignment difference'),
      action: PAGE_ACTIONS.staticsReview,
    },
  ];
}

function lineAttention(line: StatusLine, action: AttentionItem['action']): AttentionItem[] {
  if (!isAlert(line.level) || line.quiet) return [];
  return [
    {
      id: line.id,
      level: line.level,
      title: `${line.label}: ${line.value}`,
      detail: line.note,
      action,
    },
  ];
}

function unavailableAttention(signals: AdminSignals): AttentionItem[] {
  const keys = Object.keys(SOURCES) as (keyof typeof SOURCES)[];
  const byPage = new Map<string, { page: AttentionItem['action']; labels: Set<string> }>();
  for (const key of keys) {
    if (signals[key] !== SECTION_LOAD_FAILED) continue;
    const { label, page } = SOURCES[key];
    getOrInsertComputed(byPage, page.href, () => ({ page, labels: new Set() })).labels.add(label);
  }
  return [...byPage.values()].map(({ page, labels }) => ({
    id: `unavailable:${page.href}`,
    level: 'amber',
    title: `Could not load ${[...labels].join(', ')}`,
    detail: 'Status unknown',
    action: page,
  }));
}

export function deriveAttention(signals: AdminSignals, groups: StatusGroup[]): AttentionItem[] {
  const actionFor: Record<StatusGroup['id'], AttentionItem['action']> = {
    app: PAGE_ACTIONS.health,
    esi: PAGE_ACTIONS.esi,
    jobs: PAGE_ACTIONS.jobs,
  };
  const statusItems = groups.flatMap((group) =>
    group.lines.flatMap((line) => lineAttention(line, actionFor[group.id])),
  );
  const items = [
    ...statusItems,
    ...staticsAttention(signals.statics),
    ...unavailableAttention(signals),
  ];
  return [...items.filter((i) => i.level === 'red'), ...items.filter((i) => i.level === 'amber')];
}
