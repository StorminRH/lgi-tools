/**
 * The one integer and HTTP-date parse for ESI answers and the scoreboard's
 * stored counts. It imports nothing: the Convex isolate bundles platform/esi.
 */

/** A base-10 integer, prefix-parsed like `parseInt` ('12abc' is 12); null when absent or not a number. */
export function parseIntOrNull(value: string | null): number | null {
  if (value === null) return null;
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) ? parsed : null;
}

export function intHeader(headers: Headers, name: string): number | null {
  return parseIntOrNull(headers.get(name));
}

const HTTP_DATE = /^[A-Z][a-z]{2}, \d{2} [A-Z][a-z]{2} \d{4} \d{2}:\d{2}:\d{2} GMT$/;

/** An HTTP-date (ESI's Expires) in epoch ms; null when absent, in any other form, or no real day: Date.parse would guess at both. */
export function httpDateMs(value: string | null): number | null {
  if (value === null || !HTTP_DATE.test(value)) return null;
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed)) return null;
  const afterWeekday = 'Sun, '.length;
  return new Date(parsed).toUTCString().slice(afterWeekday) === value.slice(afterWeekday) ? parsed : null;
}

/** ESI's X-Pages total: one page when the header is missing or malformed, and never fewer. */
export function esiPageCount(headers: Headers): number {
  return Math.max(1, intHeader(headers, 'X-Pages') ?? 1);
}

/** The opaque entity tag as sent, including quotes and any weak prefix. */
export function entityTag(headers: Headers): string | null {
  return headers.get('ETag');
}
