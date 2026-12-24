export type UtcClock = `${number}:${number}`;

export const DAILY_BATCH_PRIMARY = '11:36';

interface DailyJob {
  /** The declaration's name, and the job's key in `job_runs`. */
  readonly name: `cron:${string}`;
  readonly label: string;
  /** The usage action its runs are recorded under. */
  readonly action: `cron_${string}`;
  /** When Vercel is asked to deliver it, UTC. */
  readonly primary: UtcClock;
  /** Set for a weekly job: the UTC day it is due, 0 for Sunday. */
  readonly weekday?: number;
}

/**
 * Every scheduled job, for the admin dashboard. The declarations under
 * src/app/api/cron own how each one runs; the cron registry test fails when
 * the two disagree.
 */
export const DAILY_JOBS = [
  { name: 'cron:prices', label: 'Price cron', action: 'cron_prices', primary: DAILY_BATCH_PRIMARY },
  { name: 'cron:sde', label: 'SDE cron', action: 'cron_sde', primary: '11:30' },
  { name: 'cron:gsc', label: 'GSC sync', action: 'cron_gsc', primary: '11:32' },
  { name: 'cron:net-worth', label: 'Net worth', action: 'cron_net_worth', primary: DAILY_BATCH_PRIMARY },
  { name: 'cron:industry-indices', label: 'Industry indices', action: 'cron_industry_indices', primary: DAILY_BATCH_PRIMARY },
  { name: 'cron:wh-statics', label: 'Wormhole statics', action: 'cron_wh_statics', primary: DAILY_BATCH_PRIMARY, weekday: 1 },
  { name: 'cron:purge-maps', label: 'Map purge', action: 'cron_map_purge', primary: DAILY_BATCH_PRIMARY },
  { name: 'cron:housekeeping', label: 'Housekeeping', action: 'cron_housekeeping', primary: DAILY_BATCH_PRIMARY },
] as const satisfies readonly DailyJob[];

export type DailyJobEntry = (typeof DAILY_JOBS)[number];
export type DailyJobName = DailyJobEntry['name'];
