import { readEnv } from '@/lib/env';
import type { RetryPolicy } from '@/lib/retry-budget';

export const GSC_SCOPE = 'https://www.googleapis.com/auth/webmasters.readonly';

export const WEBMASTERS_V3_BASE = 'https://www.googleapis.com/webmasters/v3';
export const URL_INSPECTION_ENDPOINT =
  'https://searchconsole.googleapis.com/v1/urlInspection/index:inspect';

export const GSC_WINDOW_DAYS = 90;

export const GSC_RETENTION_DAYS = 400;

export const SEARCH_ANALYTICS_ROW_LIMIT = 25000;

export const UPSERT_CHUNK_ROWS = 500;

export const GSC_INSPECTION_URL_LIMIT = 500;
export const GSC_INSPECTION_BATCH_SIZE = 5;

/** A sync inspects no more URLs after this long. A normal one takes about 125 seconds, and a later run picks up what is left. */
export const GSC_SYNC_LIMIT_MS = 150_000;

/** Google times out or answers 5xx for a handful of URLs on about one night in five. */
export const GSC_REQUEST_RETRIES: RetryPolicy = { retries: 25, withinMs: GSC_SYNC_LIMIT_MS };

export function isGscConfigured(): boolean {
  return Boolean(readEnv('GSC_SERVICE_ACCOUNT_JSON') && readEnv('GSC_SITE_URL'));
}
