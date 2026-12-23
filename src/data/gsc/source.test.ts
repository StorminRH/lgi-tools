import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GSC_SCOPE, URL_INSPECTION_ENDPOINT } from './constants';
import { describeFailure } from '@/lib/failure-reason';
import { createRetryBudget } from '@/lib/retry-budget';
import { inspectUrl, isPassingGscFailure, querySearchAnalytics } from './source';

const authState = vi.hoisted(() => ({ options: null as Record<string, unknown> | null }));

vi.mock('google-auth-library', () => ({
  JWT: class {
    constructor(options: Record<string, unknown>) {
      authState.options = options;
    }

    async getAccessToken() {
      return { token: 'test-token' };
    }
  },
}));

describe('inspectUrl', () => {
  beforeEach(() => {
    vi.stubEnv(
      'GSC_SERVICE_ACCOUNT_JSON',
      JSON.stringify({ client_email: 'test@example.com', private_key: 'test-key' }),
    );
    vi.stubEnv('GSC_SITE_URL', 'sc-domain:lgi.tools');
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('preserves the read-only URL Inspection request shape', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          inspectionResult: { indexStatusResult: { verdict: 'PASS' } },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    );
    vi.stubGlobal('fetch', fetchMock);

    await expect(inspectUrl('https://lgi.tools/sites/3')).resolves.toEqual({ verdict: 'PASS' });
    expect(authState.options?.scopes).toEqual([GSC_SCOPE]);
    expect(fetchMock).toHaveBeenCalledWith(
      URL_INSPECTION_ENDPOINT,
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({
          inspectionUrl: 'https://lgi.tools/sites/3',
          siteUrl: 'sc-domain:lgi.tools',
        }),
      }),
    );
  });

  it.each([
    [503, true, 'A service answered HTTP 503'],
    [429, false, 'A service answered HTTP 429'],
    [403, false, 'Access refused (HTTP 403)'],
  ])('says whether a %s may pass, and names it without the URL or the answer', async (status, passing, reason) => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('secret detail', { status })));
    const error = await inspectUrl('https://lgi.tools/sites/3').catch((caught: unknown) => caught);
    expect(isPassingGscFailure(error)).toBe(passing);
    expect(describeFailure(error).reason).toBe(reason);
    expect(isPassingGscFailure(new DOMException('x', 'TimeoutError'))).toBe(true);
  });

  it('bounds both outbound legs: the API request and the SDK token fetch', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ inspectionResult: {} }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    await inspectUrl('https://lgi.tools/sites/3');

    expect(fetchMock.mock.calls[0]?.[1]?.signal).toBeInstanceOf(AbortSignal);
    expect(authState.options?.transporterOptions).toEqual({ timeout: 10_000 });
  });

  it('repeats only the page of results that failed', async () => {
    const pages = [
      () => Response.json({ rows: Array.from({ length: 25_000 }, () => ({})) }),
      () => { throw new DOMException('x', 'TimeoutError'); },
      () => Response.json({ rows: [{}] }),
    ];
    const startRows: number[] = [];
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
      startRows.push(JSON.parse(init.body as string).startRow);
      return pages[startRows.length - 1]!();
    }));
    const query = { startDate: '2026-12-01', endDate: '2026-12-23', dimensions: ['date'] };
    const retry = createRetryBudget({ retries: 5, withinMs: 60_000 });
    await expect(querySearchAnalytics(query, { retry, deadline: Infinity })).resolves.toHaveLength(25_001);
    expect(startRows).toEqual([0, 25_000, 25_000]);
    await expect(querySearchAnalytics(query, { retry, deadline: 0 })).rejects.toThrow('GSC sync time limit reached');
    expect(startRows).toHaveLength(3);
  });

  it('returns null for a successful response without index status', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ inspectionResult: {} }), { status: 200 }),
      ),
    );

    await expect(inspectUrl('https://lgi.tools/')).resolves.toBeNull();
  });
});
