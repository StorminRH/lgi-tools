import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { silenceConsolePrefixes } from '@/lib/__tests__/console-tags';
import { setFailureSink, type FailureReport } from '@/lib/failure-report';
import { createRetryBudget } from '@/lib/retry-budget';
import { OUTBOUND_USER_AGENT } from '@/config/user-agent';
import {
  WH_STATICS_FEED_URL,
  WH_STATICS_FETCH_TIMEOUT_MS,
} from './constants';
import { fetchStaticsFeed } from './source';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('fetchStaticsFeed', () => {
  it('returns unchanged on 304 without reading a body', async () => {
    const response = new Response(null, { status: 304 });
    const textSpy = vi.spyOn(response, 'text');
    const fetchMock = vi.fn().mockResolvedValue(response);
    vi.stubGlobal('fetch', fetchMock);

    await expect(fetchStaticsFeed('"known"', 'cron:wh-statics')).resolves.toEqual({
      status: 'unchanged',
    });
    expect(textSpy).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledWith(
      WH_STATICS_FEED_URL,
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
    const headers = new Headers(fetchMock.mock.calls[0]?.[1]?.headers);
    expect(headers.get('If-None-Match')).toBe('"known"');
    expect(headers.get('User-Agent')).toBe(OUTBOUND_USER_AGENT);
  });

  it('returns a changed 200 body and its validators', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response('{"version":11}', {
          status: 200,
          headers: {
            etag: '"new"',
            'last-modified': 'Sun, 05 Jan 2025 10:21:29 GMT',
          },
        }),
      ),
    );

    await expect(fetchStaticsFeed(null, 'cron:wh-statics')).resolves.toEqual({
      status: 'changed',
      body: '{"version":11}',
      etag: '"new"',
      lastModified: 'Sun, 05 Jan 2025 10:21:29 GMT',
    });
  });

  it.each([[503, true], [429, true], [401, false], [403, false]])('says whether a repeat can help after HTTP %i', async (status, retryable) => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, { status })));

    await expect(fetchStaticsFeed(null, 'cron:wh-statics')).resolves.toEqual({
      status: 'unavailable',
      reason: `anoik.is returned HTTP ${status}`,
      retryable,
    });
  });

  it('classifies a timeout as unavailable', async () => {
    vi.useFakeTimers();
    vi.stubGlobal(
      'fetch',
      vi.fn((_input: RequestInfo | URL, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener(
            'abort',
            () => reject(init.signal?.reason),
            { once: true },
          );
        }),
      ),
    );

    const result = fetchStaticsFeed(null, 'cron:wh-statics');
    await vi.advanceTimersByTimeAsync(WH_STATICS_FETCH_TIMEOUT_MS);

    await expect(result).resolves.toEqual({
      status: 'unavailable',
      reason: 'anoik.is request failed: A request timed out',
      retryable: true,
    });
  });

  it("counts a failure against the caller, so an admin's own refresh never lands on the job", async () => {
    const sink = vi.fn(async (_report: FailureReport) => {});
    setFailureSink(sink);
    onTestFinished(() => setFailureSink(null));
    silenceConsolePrefixes('error', ['[wh-statics] feed request failed', '[cron:wh-statics] feed request failed']);
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('fetch failed'); }));
    await fetchStaticsFeed(null, 'wh-statics');
    await fetchStaticsFeed(null, 'cron:wh-statics');
    expect(sink.mock.calls.map(([report]) => report.scope)).toEqual(['wh-statics', 'cron:wh-statics']);
  });

  it('asks once more when the feed gives no answer and the run allows it', async () => {
    const fetchMock = vi.fn()
      .mockRejectedValueOnce(new TypeError('fetch failed'))
      .mockResolvedValue(new Response(null, { status: 304 }));
    vi.stubGlobal('fetch', fetchMock);

    await expect(fetchStaticsFeed(null, 'cron:wh-statics', createRetryBudget({ retries: 1, withinMs: 1_000 }))).resolves.toEqual({
      status: 'unchanged',
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
