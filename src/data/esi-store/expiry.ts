import type { CacheLifeUntilExpires, StoredRow } from './types';

/**
 * How long an answer with no life left stands before it is asked for again.
 * It outlasts the check-backs of the view that asked (see live-dataset), and
 * lets that same request use what it just learned, such as a corporation
 * membership. It never touches an answer CCP gave a lifetime.
 */
const RECHECK_SECONDS = 60;

/**
 * When an answer is next asked for: at the expiry its own headers name, else
 * after the route's published cache time counted from when we asked (still
 * CCP's number, not a hand-picked window), else null, which means due at
 * once. One that arrives already expired waits RECHECK_SECONDS, or the
 * published time when that is shorter.
 */
export function expiryFor(
  headerExpiresAt: number | null,
  specCacheSeconds: number | null,
  checkedAt: number,
): number | null {
  if (headerExpiresAt === null) return specCacheSeconds === null ? null : checkedAt + specCacheSeconds * 1000;
  if (headerExpiresAt > checkedAt) return headerExpiresAt;
  return checkedAt + Math.min(specCacheSeconds ?? RECHECK_SECONDS, RECHECK_SECONDS) * 1000;
}

/**
 * The same for a 304. One that names no lifetime leaves the stored answer's
 * own standing, so a shorter time than the published one is not forgotten.
 */
export function unchangedExpiry(
  headerExpiresAt: number | null,
  specCacheSeconds: number | null,
  held: Pick<StoredRow, 'expiresAt' | 'checkedAt'> | null,
  checkedAt: number,
): number | null {
  const next = expiryFor(headerExpiresAt, specCacheSeconds, checkedAt);
  if (headerExpiresAt !== null || held === null || held.expiresAt === null) return next;
  const again = checkedAt + Math.max(0, held.expiresAt - held.checkedAt);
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
