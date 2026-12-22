/**
 * Every session advisory-lock key in the project, in Postgres's single-bigint
 * key space. A shared key makes an unrelated run report busy, so keys are
 * registered here only. Values never change: old and new deployments overlap,
 * and a changed key would let two runs proceed at once. The wh-statics key is
 * shared on purpose by the cron and the on-demand admin refresh.
 *
 * Retired, never reuse: 8_273_619_012 (prices), 8_273_619_014 (industry
 * indices), 8_273_619_016 (affiliation refresh), 8_273_619_017 (ESI refresh
 * queue), 8_419_273_051 (auth backfill). No outbound ESI call takes a lock
 * of any kind; the only lock near CCP data is the SDE ingest.
 */
export const ADVISORY_LOCKS = {
  sdeIngest: 8_273_619_013,
  gscSync: 8_273_619_015,
  whStaticsRefresh: 8_273_619_018,
  mapPurge: 8_273_619_019,
} as const;
