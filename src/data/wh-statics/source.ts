import 'server-only';

import { OUTBOUND_USER_AGENT } from '@/config/user-agent';
import { describeFailure, isAccessRefused } from '@/lib/failure-reason';
import { reportFailure } from '@/lib/failure-report';
import { fetchWithTimeout } from '@/lib/fetch-with-timeout';
import { NO_RETRIES, type RetryBudget } from '@/lib/retry-budget';
import {
  WH_STATICS_FEED_URL,
  WH_STATICS_FETCH_TIMEOUT_MS,
} from './constants';

export type StaticsFeedResult =
  | { readonly status: 'unchanged' }
  | {
      readonly status: 'changed';
      readonly body: string;
      readonly etag: string | null;
      readonly lastModified: string | null;
    }
  | { readonly status: 'unavailable'; readonly reason: string; readonly retryable: boolean };

/** `scope` is the caller a failure is counted against: the job, or an admin's own refresh. */
export async function fetchStaticsFeed(
  knownEtag: string | null,
  scope: 'cron:wh-statics' | 'wh-statics',
  retry: RetryBudget = NO_RETRIES,
): Promise<StaticsFeedResult> {
  const headers = new Headers({ 'User-Agent': OUTBOUND_USER_AGENT });
  if (knownEtag !== null) headers.set('If-None-Match', knownEtag);

  try {
    const response = await retry.run(() =>
      fetchWithTimeout(WH_STATICS_FEED_URL, { headers }, WH_STATICS_FETCH_TIMEOUT_MS));
    if (response.status === 304) return { status: 'unchanged' };
    if (response.status !== 200) {
      return {
        status: 'unavailable',
        reason: `anoik.is returned HTTP ${response.status}`,
        retryable: !isAccessRefused(response.status),
      };
    }
    return {
      status: 'changed',
      body: await response.text(),
      etag: response.headers.get('etag'),
      lastModified: response.headers.get('last-modified'),
    };
  } catch (error) {
    await reportFailure(scope, 'feed request', error);
    const { reason, retryable } = describeFailure(error);
    return {
      status: 'unavailable',
      reason: `anoik.is request failed: ${reason}`,
      retryable,
    };
  }
}
