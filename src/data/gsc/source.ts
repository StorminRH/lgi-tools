import 'server-only';

import { JWT } from 'google-auth-library';
import type { RetryBudget } from '@/lib/retry-budget';
import { requireEnv } from '@/lib/env';
import { isNoAnswerError } from '@/lib/error-chain';
import {
  fetchWithTimeout,
  OUTBOUND_FETCH_TIMEOUT_MS,
} from '@/lib/fetch-with-timeout';
import {
  GSC_SCOPE,
  SEARCH_ANALYTICS_ROW_LIMIT,
  URL_INSPECTION_ENDPOINT,
  WEBMASTERS_V3_BASE,
} from './constants';
import type { IndexStatusApiResult, SearchAnalyticsApiRow, SitemapApiEntry } from './types';

let _jwt: JWT | undefined;

function parseServiceAccount(raw: string): { client_email: string; private_key: string } {
  const trimmed = raw.trim();
  const json = trimmed.startsWith('{')
    ? trimmed
    : Buffer.from(trimmed, 'base64').toString('utf8');
  const parsed = JSON.parse(json) as { client_email?: string; private_key?: string };
  if (!parsed.client_email || !parsed.private_key) {
    throw new Error('GSC_SERVICE_ACCOUNT_JSON is missing client_email or private_key');
  }
  return { client_email: parsed.client_email, private_key: parsed.private_key };
}

function getJwt(): JWT {
  if (_jwt) return _jwt;
  const raw = requireEnv('GSC_SERVICE_ACCOUNT_JSON');
  const { client_email, private_key } = parseServiceAccount(raw);
  _jwt = new JWT({
    email: client_email,
    key: private_key,
    scopes: [GSC_SCOPE],
    transporterOptions: { timeout: OUTBOUND_FETCH_TIMEOUT_MS },
  });
  return _jwt;
}

export function siteUrl(): string {
  return requireEnv('GSC_SITE_URL');
}

/** Google refused or failed a request. The message is for the server log only: it holds the URL and Google's answer. */
class GscRequestError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
    this.name = 'GscRequestError';
  }
}

/** No answer, or a 5xx: Google may answer the same request a moment later. */
export function isPassingGscFailure(error: unknown): boolean {
  return isNoAnswerError(error) || (error instanceof GscRequestError && error.status >= 500);
}

async function authedFetch(url: string, init?: RequestInit): Promise<Response> {
  const { token } = await getJwt().getAccessToken();
  if (!token) throw new Error('Failed to obtain a Google access token');
  const res = await fetchWithTimeout(url, {
    ...init,
    headers: { ...init?.headers, Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new GscRequestError(res.status, `GSC ${res.status} ${res.statusText} for ${url}: ${body.slice(0, 300)}`);
  }
  return res;
}

function searchAnalyticsUrl(): string {
  return `${WEBMASTERS_V3_BASE}/sites/${encodeURIComponent(siteUrl())}/searchAnalytics/query`;
}

/** What one sync may use: its repeats, and the time after which it starts nothing new. */
export interface GscLimits {
  readonly retry: RetryBudget;
  readonly deadline: number;
}

/** One request, repeated if it failed in passing. None starts at or after the deadline. */
export async function withinLimits<T>({ retry, deadline }: GscLimits, request: () => Promise<T>): Promise<T> {
  if (Date.now() >= deadline) throw new DOMException('GSC sync time limit reached', 'TimeoutError');
  return retry.run(request, isPassingGscFailure);
}

/** Reads every page. Only the page that failed is repeated. */
export async function querySearchAnalytics(
  args: { startDate: string; endDate: string; dimensions: string[] },
  limits: GscLimits,
): Promise<SearchAnalyticsApiRow[]> {
  const rows: SearchAnalyticsApiRow[] = [];
  let startRow = 0;
  for (;;) {
    const page = await withinLimits(limits, async () => {
      const res = await authedFetch(searchAnalyticsUrl(), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          startDate: args.startDate,
          endDate: args.endDate,
          dimensions: args.dimensions,
          type: 'web',
          dataState: 'final',
          rowLimit: SEARCH_ANALYTICS_ROW_LIMIT,
          startRow,
        }),
      });
      const body = (await res.json()) as { rows?: SearchAnalyticsApiRow[] };
      return body.rows ?? [];
    });
    rows.push(...page);
    if (page.length < SEARCH_ANALYTICS_ROW_LIMIT) break;
    startRow += SEARCH_ANALYTICS_ROW_LIMIT;
  }
  return rows;
}

export async function listSitemaps(): Promise<SitemapApiEntry[]> {
  const url = `${WEBMASTERS_V3_BASE}/sites/${encodeURIComponent(siteUrl())}/sitemaps`;
  const res = await authedFetch(url);
  const body = (await res.json()) as { sitemap?: SitemapApiEntry[] };
  return body.sitemap ?? [];
}

export async function inspectUrl(url: string): Promise<IndexStatusApiResult | null> {
  const res = await authedFetch(URL_INSPECTION_ENDPOINT, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ inspectionUrl: url, siteUrl: siteUrl() }),
  });
  const body = (await res.json()) as {
    inspectionResult?: { indexStatusResult?: IndexStatusApiResult };
  };
  return body.inspectionResult?.indexStatusResult ?? null;
}
