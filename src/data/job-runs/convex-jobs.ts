interface ConvexJob {
  /** The job's key in Convex's `cronRuns`, and the scope its failures are reported under. */
  readonly name: `convex:${string}`;
  /** The dashboard's name. In lower case it is the job's identifier in convex/crons.ts. */
  readonly label: string;
  readonly everyHours: number;
}

/**
 * Every job Convex schedules. The runner in convex/cronRuns.ts must map each
 * one to its function, and the Convex cron registry test fails when
 * convex/crons.ts disagrees. Convex bundles this module.
 */
export const CONVEX_JOBS = [
  { name: 'convex:sync-engine-retention', label: 'Sync engine retention', everyHours: 24 },
  { name: 'convex:map-chain-purge', label: 'Map chain purge', everyHours: 24 },
  { name: 'convex:map-signature-purge', label: 'Map signature purge', everyHours: 24 },
  { name: 'convex:map-ceiling-collapse', label: 'Map ceiling collapse', everyHours: 1 },
] as const satisfies readonly ConvexJob[];

export type ConvexJobEntry = (typeof CONVEX_JOBS)[number];
export type ConvexJobName = ConvexJobEntry['name'];
