import { z } from 'zod';
import { parseIdsKey } from './array';

export function anyEligibleCold(
  characters: Array<{ characterId: number; data: unknown }>,
  eligibleKey: string,
): boolean {
  const eligible = new Set(parseIdsKey(eligibleKey));
  return characters.some((character) => character.data === null && eligible.has(character.characterId));
}

/** Whether the view started an ESI refresh behind its answer, or left one that is due for later because ESI is in maintenance. */
export const refreshStateSchema = z.union([z.boolean(), z.literal('paused')]);
export type RefreshState = z.infer<typeof refreshStateSchema>;

/** What every EVE-data response says besides its rows. */
export interface LiveResponse {
  refreshing: RefreshState;
}

/**
 * The reconcile fetches after a load that found the data still cold. A first
 * sync reads about ten ESI endpoints per pilot and can outlast one check, so
 * the dataset keeps checking on a short backoff, then gives up.
 */
export const RECONCILE_SCHEDULE: readonly number[] = [4_000, 8_000, 15_000, 30_000, 60_000];

/**
 * The wait before asking again while ESI is paused, cold data included. The
 * spread keeps open tabs from all resuming in the same moment.
 */
const PAUSED_RECHECK_MS = 60_000;
const PAUSED_RECHECK_SPREAD_MS = 30_000;
/** The longest an open page waits between two checks. The pause has to outlast it, so a page always meets the status check first. */
export const PAUSED_RECHECK_MAX_MS = PAUSED_RECHECK_MS + PAUSED_RECHECK_SPREAD_MS;

export function pausedRecheckDelay(): number {
  return PAUSED_RECHECK_MS + Math.random() * PAUSED_RECHECK_SPREAD_MS;
}

/** The coldness test of a dataset with no missing-data test of its own: cold only while a refresh is under way. */
export function neverCold(): boolean {
  return false;
}

/**
 * How long to wait before the next reconcile fetch, or null to stop: while a
 * refresh is still under way or the data is otherwise cold, each attempt
 * takes the next step of the schedule. A paused refresh waits out the pause
 * instead, for as long as it lasts.
 */
export function reconcileDelay<TResponse extends LiveResponse, TKey>(
  attempt: number,
  response: TResponse,
  key: TKey,
  isCold: (response: TResponse, key: TKey) => boolean,
  schedule: readonly number[],
): number | null {
  if (response.refreshing === 'paused') return pausedRecheckDelay();
  const delay = schedule[attempt];
  return delay === undefined || !(response.refreshing || isCold(response, key)) ? null : delay;
}

/**
 * What a live dataset does when a fetch fails. Data already on screen stays
 * (`keep`); a first failure gets one delayed retry; a second one settles the
 * dataset as failed so the UI can stop showing a loading state.
 */
export function loadFailureStep(loaded: boolean, retried: boolean): 'keep' | 'retry' | 'fail' {
  if (loaded) return 'keep';
  return retried ? 'fail' : 'retry';
}
