/**
 * How long one ESI answer stays fresh, by its own headers. The one reader of
 * Cache-Control, Age, Date and Expires, shared by the response store and the
 * map tracker. It imports only the header parses: the Convex isolate bundles
 * platform/esi.
 */
import { httpDateMs, parseIntOrNull } from './headers';

/**
 * The reads CCP invalidates by event rather than by time. It still sends
 * Expires on them for old clients and says not to rely on it, so only their
 * Cache-Control counts. The ship read is time-based and stays out.
 */
const EVENT_CACHED_PATH = /^\/characters\/[^/]+\/(?:skills|skillqueue|location|online)\/?$/;

export function isEventCached(path: string): boolean {
  return EVENT_CACHED_PATH.test(path);
}

/** RFC 9111's ceiling for a delta-seconds value. */
const MAX_DELTA_SECONDS = 2 ** 31;

/** One directive and its value, a quoted value taken whole so a comma inside it splits nothing. */
const DIRECTIVE = /([^\s,=]+)(?:\s*=\s*(?:"([^"]*)"|([^\s,]*)))?/g;

/** Cache-Control by lower-case directive, the first of a repeated one winning; a bare directive is null. */
function directivesOf(cacheControl: string | null): ReadonlyMap<string, string | null> {
  const directives = new Map<string, string | null>();
  for (const [, name, quoted, plain] of (cacheControl ?? '').matchAll(DIRECTIVE)) {
    const key = name!.toLowerCase();
    if (!directives.has(key)) directives.set(key, quoted ?? plain ?? null);
  }
  return directives;
}

function deltaSeconds(value: string | null): number | null {
  if (value === null || !/^\d+$/.test(value)) return null;
  return Math.min(Number(value), MAX_DELTA_SECONDS);
}

/** When the answer was last current at CCP: its Date, or earlier by its Age, and never after now. */
function currentAt(headers: Headers, now: number): number {
  const age = parseIntOrNull(headers.get('Age')) ?? 0;
  return Math.min(now, httpDateMs(headers.get('Date')) ?? now, now - age * 1000);
}

/**
 * When the answer to `path` expires, in epoch ms. `no-store` and an
 * unqualified `no-cache` expire it at once; `max-age` counts from when the
 * answer was current and outranks Expires. Null means the headers settle
 * nothing (no lifetime, or a max-age that is not a number), and the caller
 * falls back to the route's published cache time.
 */
export function answerExpiry(path: string, headers: Headers, now: number): number | null {
  const directives = directivesOf(headers.get('Cache-Control'));
  if (directives.has('no-store') || directives.get('no-cache') === null) return now;
  const maxAge = directives.get('max-age');
  if (maxAge !== undefined) {
    const seconds = deltaSeconds(maxAge);
    return seconds === null ? null : currentAt(headers, now) + seconds * 1000;
  }
  return isEventCached(path) ? null : httpDateMs(headers.get('Expires'));
}

/**
 * The expiry of a refusal or a failure. One that may not be cached says
 * nothing about when to ask again, so it is null too and the published cache
 * time applies: a settled 403 must not be re-asked on every view.
 */
export function refusalExpiry(path: string, headers: Headers, now: number): number | null {
  const expiresAt = answerExpiry(path, headers, now);
  return expiresAt === null || expiresAt <= now ? null : expiresAt;
}
