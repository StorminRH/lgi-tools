/**
 * How long one ESI answer stays fresh, by its own headers. The one reader of
 * Cache-Control, Age, Date and Expires, shared by the response store and the
 * map tracker. It imports only the header parses: the Convex isolate bundles
 * platform/esi.
 */
import { entityTag, httpDateMs } from './headers';

/**
 * The reads CCP invalidates by event rather than by time. It still sends
 * Expires on them for old clients and says not to rely on it, so only their
 * Cache-Control counts. The ship read is time-based and stays out.
 */
const EVENT_CACHED_PATH = /^\/characters\/[^/]+\/(?:skills|skillqueue|location|online)\/?(?:\?|$)/;

export function isEventCached(path: string): boolean {
  return EVENT_CACHED_PATH.test(path);
}

/**
 * An answer with no life left: one that may not be reused, or whose lifetime
 * is already spent. Zero is before any check time, so a caller can always tell
 * it from a real expiry and decide for itself when to ask again.
 */
export const ALREADY_EXPIRED = 0;

/**
 * How long an answer with no life left stands before it is asked for again,
 * unless its route publishes a shorter time. It outlasts the check-backs of
 * the view that asked (see live-dataset). It never touches an answer CCP
 * gave a lifetime.
 */
export const RECHECK_SECONDS = 60;

/** RFC 9111's ceiling for a delta-seconds value. */
const MAX_DELTA_SECONDS = 2 ** 31;

/** One directive and its value, a quoted value taken whole, escapes included, so nothing inside it reads as a directive. */
const DIRECTIVE = /([^\s,="]+)(?:\s*=\s*(?:"((?:[^"\\]|\\.)*)"|([^\s,]*)))?/g;

/** Cache-Control by lower-case directive, the first of a repeated one winning; a bare directive is null and outranks one with a value, being the stricter. */
function directivesOf(cacheControl: string | null): ReadonlyMap<string, string | null> {
  const directives = new Map<string, string | null>();
  for (const [, name, quoted, plain] of (cacheControl ?? '').matchAll(DIRECTIVE)) {
    const key = name!.toLowerCase();
    const value = quoted ?? plain ?? null;
    if (value === null || !directives.has(key)) directives.set(key, value);
  }
  return directives;
}

function deltaSeconds(value: string | null): number | null {
  if (value === null || !/^\d+$/.test(value)) return null;
  return Math.min(Number(value), MAX_DELTA_SECONDS);
}

/** When the answer was last current at CCP: its Date, or earlier by its Age, and never after now. */
function currentAt(headers: Headers, now: number): number {
  const age = deltaSeconds(headers.get('Age')) ?? 0;
  return Math.min(now, httpDateMs(headers.get('Date')) ?? now, now - age * 1000);
}

/** The expiry Expires names, less any age the answer already had; one that is not a date means already expired. */
function expiresHeader(headers: Headers, now: number): number | null {
  const value = headers.get('Expires');
  if (value === null) return null;
  const expires = httpDateMs(value);
  if (expires === null) return ALREADY_EXPIRED;
  const date = httpDateMs(headers.get('Date'));
  return date === null ? expires : currentAt(headers, now) + (expires - date);
}

function namedExpiry(path: string, headers: Headers, now: number): number | null {
  const directives = directivesOf(headers.get('Cache-Control'));
  if (directives.has('no-store') || directives.get('no-cache') === null) return ALREADY_EXPIRED;
  const maxAge = directives.get('max-age');
  if (maxAge !== undefined) {
    const seconds = deltaSeconds(maxAge);
    return seconds === null ? null : currentAt(headers, now) + seconds * 1000;
  }
  return isEventCached(path) ? null : expiresHeader(headers, now);
}

/**
 * When the answer to `path` expires, in epoch ms. `max-age` counts from when
 * the answer was current and outranks Expires. An answer that may not be
 * reused, or is already past its lifetime, is ALREADY_EXPIRED. Null means the
 * headers settle nothing (no lifetime, or a max-age that is not a number).
 * Both leave the next ask to the caller's own pace.
 */
export function answerExpiry(path: string, headers: Headers, now: number): number | null {
  const expiresAt = namedExpiry(path, headers, now);
  return expiresAt !== null && expiresAt <= now ? ALREADY_EXPIRED : expiresAt;
}

/**
 * The one expiry of several answers taken together, such as the pages of a
 * read: the soonest any of them is due. One already expired counts as due
 * after its recheck, not as sooner than a lifetime that ends before that.
 * Answers that settle nothing are left out; null when none settles anything.
 */
export function soonestExpiry(expiries: readonly (number | null)[], now: number): number | null {
  const named = expiries.filter((expiry): expiry is number => expiry !== null);
  if (named.length === 0) return null;
  const soonest = Math.min(...named.filter((expiry) => expiry > now));
  const anyExpired = named.some((expiry) => expiry <= now);
  return anyExpired && soonest >= now + RECHECK_SECONDS * 1000 ? ALREADY_EXPIRED : soonest;
}

/** The ETag to send back next time; a `no-store` 200 leaves none, so the ask after it is unconditional. */
export function heldValidator(headers: Headers): string | null {
  return directivesOf(headers.get('Cache-Control')).has('no-store') ? null : entityTag(headers);
}
