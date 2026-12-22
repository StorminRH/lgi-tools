import { ALREADY_EXPIRED, RECHECK_SECONDS } from '@/platform/esi/freshness';
import type { EsiRouteDeclaration } from '@/lib/esi-datasets/types';
import type { CacheLifeUntilExpires, StoredRow } from './types';

export type ExpiryRule = Pick<EsiRouteDeclaration, 'specCacheSeconds' | 'grantsAccess'>;

/**
 * An answer's two clocks, in epoch ms. `checkedAt` is when we asked and
 * orders the writes; `receivedAt` is when it came back, and freshness counts
 * from there, however long the call waited its turn.
 */
export interface AnswerTimes {
  readonly checkedAt: number;
  readonly receivedAt: number;
}

/**
 * When an answer that arrived already expired is next asked for: after
 * RECHECK_SECONDS, or the published time when that is shorter. On a route
 * that grants access the same column says who may still be let in, so there
 * it is stored as never having been current: only the request that fetched
 * the answer may use it. The check time would not do. A request that read its
 * clock before that check would find the answer still ahead of it.
 */
function recheckAt({ specCacheSeconds, grantsAccess }: ExpiryRule, { receivedAt }: AnswerTimes): number {
  if (grantsAccess === true) return ALREADY_EXPIRED;
  return receivedAt + Math.min(specCacheSeconds ?? RECHECK_SECONDS, RECHECK_SECONDS) * 1000;
}

/**
 * When an answer is next asked for: at the expiry its own headers name, else
 * after the route's published cache time (still CCP's number, not a
 * hand-picked window), else null, which means due at once.
 */
export function expiryFor(headerExpiresAt: number | null, rule: ExpiryRule, times: AnswerTimes): number | null {
  if (headerExpiresAt === null) {
    return rule.specCacheSeconds === null ? null : times.receivedAt + rule.specCacheSeconds * 1000;
  }
  return headerExpiresAt > times.receivedAt ? headerExpiresAt : recheckAt(rule, times);
}

/**
 * The same for a 304. One that names no lifetime leaves the stored answer's
 * own standing, so a shorter time than the published one is not forgotten.
 * That lifetime is read back as expiry less check time, so it runs over by
 * however long the first call took. Counting it from this check keeps the
 * excess from growing at each renewal. A stored lifetime with nothing left
 * is an answer that arrived already expired.
 */
export function unchangedExpiry(
  headerExpiresAt: number | null,
  rule: ExpiryRule,
  held: Pick<StoredRow, 'expiresAt' | 'checkedAt'> | null,
  times: AnswerTimes,
): number | null {
  const next = expiryFor(headerExpiresAt, rule, times);
  if (headerExpiresAt !== null || held === null || held.expiresAt === null) return next;
  const lifetime = held.expiresAt - held.checkedAt;
  const again = times.checkedAt + lifetime;
  if (lifetime <= 0 || again <= times.receivedAt) return recheckAt(rule, times);
  return next === null ? again : Math.min(next, again);
}

/** A missing row, a row with no expiry, and a row whose expiry has passed are all due. */
export function isExpired(expiresAt: number | null, now: number): boolean {
  return expiresAt === null || expiresAt <= now;
}

/** The earliest expiry over a set of rows: null when any row is missing or has none, since that key is due. */
export function earliestExpiry(rows: readonly (Pick<StoredRow, 'expiresAt'> | null)[]): number | null {
  let earliest: number | null = null;
  for (const row of rows) {
    if (row === null || row.expiresAt === null) return null;
    if (earliest === null || row.expiresAt < earliest) earliest = row.expiresAt;
  }
  return earliest;
}

/**
 * The cacheLife of an entry built from stored data: revalidate and expire
 * both at CCP's Expires, so Next drops the entry when the stored copy is
 * due. The 1 s floor is not a freshness window; cacheLife accepts negative
 * values unchecked, so a lifetime already past must still be a number Next
 * can act on.
 */
export function untilExpires(expiresAt: number | null, now: number = Date.now()): CacheLifeUntilExpires {
  const seconds = expiresAt === null ? 1 : Math.max(1, Math.ceil((expiresAt - now) / 1000));
  return { stale: seconds, revalidate: seconds, expire: seconds };
}
