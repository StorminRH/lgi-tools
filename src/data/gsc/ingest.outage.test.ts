import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { silenceConsolePrefixes } from '@/lib/__tests__/console-tags';
import { createRetryBudget } from '@/lib/retry-budget';
import { GSC_REQUEST_RETRIES, GSC_SYNC_LIMIT_MS } from './constants';

vi.mock('google-auth-library', () => ({
  JWT: class {
    async getAccessToken() {
      return { token: 'test-token' };
    }
  },
}));

import { syncGsc } from './ingest';

const REQUEST_LIMIT_MS = 10_000;
const URLS = Array.from({ length: 125 }, (_, index) => `https://lgi.tools/sites/${index}`);
let saved: number[];

/** Takes every write, and says no URL has been inspected today. */
function fakeDb() {
  const insert = () => ({
    values: (rows: unknown[]) => ({ onConflictDoUpdate: async () => { saved.push(rows.length); } }),
  });
  return { insert, select: () => ({ from: () => ({ where: async () => [] }) }) } as never;
}

/** Answers with `answer`, or never, until the caller gives up. */
function stubGoogle(answer: (url: string) => Response | null) {
  const google = vi.fn((input: string | URL, init?: RequestInit) => new Promise<Response>((resolve, reject) => {
    const response = answer(String(input));
    if (response) return void setTimeout(() => resolve(response), 9_000);
    init?.signal?.addEventListener('abort', () => reject(init.signal?.reason), { once: true });
  }));
  vi.stubGlobal('fetch', google);
  return google;
}

async function sync() {
  const started = Date.now();
  const running = syncGsc(fakeDb(), URLS, createRetryBudget(GSC_REQUEST_RETRIES));
  await vi.runAllTimersAsync();
  const summary = await running;
  return { summary, took: summary.durationMs, started };
}

beforeEach(() => {
  saved = [];
  vi.useFakeTimers({ now: new Date('2026-12-23T12:00:00Z') });
  vi.stubEnv('GSC_SERVICE_ACCOUNT_JSON', JSON.stringify({ client_email: 'test@example.com', private_key: 'test-key' }));
  vi.stubEnv('GSC_SITE_URL', 'sc-domain:lgi.tools');
  silenceConsolePrefixes('error', ['[cron:gsc]']);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('gives up on a silent Google within its own time, well short of the invocation', async () => {
  const google = stubGoogle(() => null);
  const { summary, took } = await sync();
  // The last requests may start just before the limit, and one of them may repeat.
  expect(took).toBeLessThanOrEqual(GSC_SYNC_LIMIT_MS + 2 * REQUEST_LIMIT_MS);
  expect(google.mock.calls.length).toBeLessThan(URLS.length);
  expect(summary).toMatchObject({ status: 'failed', failure: { retryable: true } });
  expect(summary.errors.at(-1)).toMatch(/^Time ran out with \d+ URLs left to inspect$/);
});

it.each([200, 503])('gives up on an HTTP %i whose body never arrives, and says it failed', async (status) => {
  // As fetch does, the signal ends the body as well as the wait for the headers.
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => new Response(new ReadableStream({
    start: (controller) => init.signal?.addEventListener('abort', () => controller.error(init.signal?.reason), { once: true }),
  }), { status })));
  const { summary, took } = await sync();
  expect(took).toBeGreaterThan(REQUEST_LIMIT_MS);
  expect(took).toBeLessThanOrEqual(GSC_SYNC_LIMIT_MS + 2 * REQUEST_LIMIT_MS);
  expect(summary).toMatchObject({ status: 'failed', failure: { retryable: true } });
  expect(vi.getTimerCount()).toBe(0);
});

it('starts no sitemap or inspection request once the search results have used up its time', async () => {
  const google = stubGoogle((url) => {
    if (url.includes('searchAnalytics')) vi.setSystemTime(Date.now() + GSC_SYNC_LIMIT_MS);
    return Response.json({});
  });
  const { summary } = await sync();
  expect(google.mock.calls.every(([url]) => String(url).includes('searchAnalytics'))).toBe(true);
  expect(summary).toMatchObject({ sitemaps: 0, urlsInspected: 0, failure: { retryable: true } });
});

it('keeps each finished batch and asks for a repeat when time runs out', async () => {
  stubGoogle((url) => Response.json(url.includes('urlInspection') ? { inspectionResult: {} } : {}));
  const { summary, took } = await sync();
  expect(took).toBeLessThanOrEqual(GSC_SYNC_LIMIT_MS + REQUEST_LIMIT_MS);
  expect(summary).toMatchObject({ status: 'partial', failure: { retryable: true } });
  expect(saved.length).toBeGreaterThan(5);
  expect(saved.every((rows) => rows === 5)).toBe(true);
  expect(summary.urlsInspected).toBe(saved.length * 5);
  expect(summary.urlsInspected).toBeLessThan(URLS.length);
});

it('keeps what was saved when a later batch cannot be', async () => {
  stubGoogle((url) => Response.json(url.includes('urlInspection') ? { inspectionResult: {} } : {}));
  const db = fakeDb() as { insert: () => unknown };
  const insert = db.insert;
  let writes = 0;
  db.insert = () => {
    writes += 1;
    if (writes === 3) throw new Error('connection lost');
    return insert();
  };
  const running = syncGsc(db as never, URLS, createRetryBudget(GSC_REQUEST_RETRIES));
  await vi.runAllTimersAsync();
  await expect(running).resolves.toMatchObject({ status: 'partial', urlsInspected: 10 });
});
