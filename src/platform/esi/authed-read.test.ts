import { afterEach, expect, test, vi } from 'vitest';
import { PAGED_READ_CONCURRENCY, readEsiAuthed, readEsiAuthedPost, readEsiPagedAuthed, type RlSnapshot } from './authed-read';
import { __resetEsiGateForTests } from './index';

const TOKEN = 'access-token-xyz';

function mockResponse(
  status: number,
  headers: Record<string, string> = {},
  body: unknown = {},
): Response {
  if (status === 304) return new Response(null, { status, headers });
  return new Response(JSON.stringify(body), { status, headers });
}

function authHeader(fetchSpy: ReturnType<typeof vi.spyOn>, call: number): Headers {
  const init = fetchSpy.mock.calls[call][1] as RequestInit | undefined;
  return new Headers(init?.headers);
}

function stubFetch(): ReturnType<typeof vi.spyOn> {
  __resetEsiGateForTests();
  vi.stubEnv('KV_REST_API_URL', '');
  vi.stubEnv('KV_REST_API_TOKEN', '');
  vi.stubEnv('UPSTASH_REDIS_REST_URL', '');
  vi.stubEnv('UPSTASH_REDIS_REST_TOKEN', '');
  return vi.spyOn(globalThis, 'fetch');
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

test('returns fresh body + etag + cache headers on 200, carrying the bearer token, and nulls the headers ESI omits', async () => {
  const fetchSpy = stubFetch();
  fetchSpy
    .mockResolvedValueOnce(
      mockResponse(
        200,
        {
          ETag: '"abc"',
          Expires: 'Sat, 11 Jun 2050 12:00:00 GMT',
          'Last-Modified': 'Wed, 11 Jun 2026 11:00:00 GMT',
          'X-ESI-Cache-Status': 'MISS',
        },
        { roles: ['Director'] },
      ),
    )
    .mockResolvedValueOnce(mockResponse(200, { ETag: '"abc"' }, { online: true }));

  await expect(readEsiAuthed('/characters/1/roles', TOKEN, null)).resolves.toEqual({
    kind: 'fresh',
    body: { roles: ['Director'] },
    etag: '"abc"',
    expiresAt: Date.parse('Sat, 11 Jun 2050 12:00:00 GMT'),
    lastModified: 'Wed, 11 Jun 2026 11:00:00 GMT',
    cacheStatus: 'MISS',
  });
  expect(authHeader(fetchSpy, 0).get('Authorization')).toBe(`Bearer ${TOKEN}`);

  await expect(readEsiAuthed('/characters/1/online', TOKEN, null)).resolves.toEqual({
    kind: 'fresh',
    body: { online: true },
    etag: '"abc"',
    expiresAt: null,
    lastModified: null,
    cacheStatus: null,
  });
});

test('replays the held etag and maps a 304 to unchanged with its cache headers', async () => {
  const fetchSpy = stubFetch();
  fetchSpy.mockResolvedValueOnce(
    mockResponse(304, {
      Expires: 'Sat, 11 Jun 2050 12:05:00 GMT',
      'Last-Modified': 'Wed, 11 Jun 2026 11:00:00 GMT',
      'X-ESI-Cache-Status': 'HIT',
    }),
  );

  const read = await readEsiAuthed('/characters/1/roles', TOKEN, '"held"');

  expect(read).toEqual({
    kind: 'unchanged',
    expiresAt: Date.parse('Sat, 11 Jun 2050 12:05:00 GMT'),
    lastModified: 'Wed, 11 Jun 2026 11:00:00 GMT',
    cacheStatus: 'HIT',
  });
  expect(authHeader(fetchSpy, 0).get('If-None-Match')).toBe('"held"');
});

test('maps a 403 to a soft error, carrying the refusal\'s own Expires only when ESI sends one', async () => {
  const fetchSpy = stubFetch();
  const expires = new Date(Date.now() + 300_000).toUTCString();
  fetchSpy
    .mockResolvedValueOnce(mockResponse(403))
    .mockResolvedValueOnce(mockResponse(403, { Expires: expires }));

  await expect(readEsiAuthed('/corporations/2/blueprints/', TOKEN, null)).resolves.toStrictEqual({
    kind: 'error',
    code: 'esi_403',
  });
  await expect(readEsiAuthed('/characters/1/wallet/', TOKEN, null)).resolves.toStrictEqual({
    kind: 'error',
    code: 'esi_403',
    expiresAt: Date.parse(expires),
  });
});

test('harvests the rate-limit headers into the snapshot, and leaves it untouched without a rate-limit group', async () => {
  const fetchSpy = stubFetch();
  fetchSpy
    .mockResolvedValueOnce(
      mockResponse(
        200,
        {
          ETag: '"abc"',
          'X-Ratelimit-Group': 'char-online',
          'X-Ratelimit-Limit': '600',
          'X-Ratelimit-Remaining': '598',
          'X-Ratelimit-Used': '2',
        },
        { online: true },
      ),
    )
    .mockResolvedValueOnce(mockResponse(200, { ETag: '"abc"' }, { online: true }));

  const harvested: RlSnapshot = { rlGroup: null, rlLimit: null, rlRemaining: null, rlUsed: null };
  await readEsiAuthed('/characters/1/online', TOKEN, null, harvested);
  expect(harvested).toEqual({ rlGroup: 'char-online', rlLimit: 600, rlRemaining: 598, rlUsed: 2 });

  const untouched: RlSnapshot = { rlGroup: null, rlLimit: null, rlRemaining: null, rlUsed: null };
  await readEsiAuthed('/characters/1/online', TOKEN, null, untouched);
  expect(untouched).toEqual({ rlGroup: null, rlLimit: null, rlRemaining: null, rlUsed: null });
});

test('posts a JSON body with the bearer token, returning the fresh reply or the same soft error as a GET', async () => {
  const fetchSpy = stubFetch();
  fetchSpy
    .mockResolvedValueOnce(mockResponse(200, {}, [{ item_id: 3001, name: 'Ore Can' }]))
    .mockResolvedValueOnce(mockResponse(403));

  await expect(readEsiAuthedPost('/corporations/2/assets/names/', TOKEN, [3001])).resolves.toEqual({
    kind: 'fresh',
    body: [{ item_id: 3001, name: 'Ore Can' }],
    etag: null,
    expiresAt: null,
    lastModified: null,
    cacheStatus: null,
  });
  const init = fetchSpy.mock.calls[0][1] as RequestInit;
  expect(init.method).toBe('POST');
  expect(init.body).toBe('[3001]');
  expect(authHeader(fetchSpy, 0).get('Authorization')).toBe(`Bearer ${TOKEN}`);
  expect(authHeader(fetchSpy, 0).get('content-type')).toBe('application/json');

  await expect(readEsiAuthedPost('/corporations/2/assets/names/', TOKEN, [3001])).resolves.toEqual({
    kind: 'error',
    code: 'esi_403',
  });
});

test('returns the single page flattened with its etag', async () => {
  const fetchSpy = stubFetch();
  fetchSpy.mockResolvedValueOnce(
    mockResponse(
      200,
      {
        'Cache-Control': 'private, max-age=3600',
        ETag: '"p1"',
        'Last-Modified': 'Tue, 14 Jul 2026 12:00:00 GMT',
        'X-ESI-Cache-Status': 'MISS',
        'X-Pages': '1',
      },
      [{ type_id: 10 }],
    ),
  );

  const read = await readEsiPagedAuthed('/characters/1/blueprints/', TOKEN, []);

  expect(read.kind).toBe('fresh');
  if (read.kind !== 'fresh') return;
  expect(read.items).toEqual([{ type_id: 10 }]);
  expect(read.etags).toEqual(['"p1"']);
  expect(read.lastModified).toBe('Tue, 14 Jul 2026 12:00:00 GMT');
  expect(read.cacheStatus).toBe('MISS');
  expect(read.responseHeaders).toEqual([
    {
      page: 1,
      cacheControl: 'private, max-age=3600',
      etag: '"p1"',
      lastModified: 'Tue, 14 Jul 2026 12:00:00 GMT',
      xPages: 1,
    },
  ]);
});

test('short-circuits a single-page 304 to unchanged when the held etag still matches', async () => {
  const fetchSpy = stubFetch();
  fetchSpy.mockResolvedValueOnce(mockResponse(304, { 'X-Pages': '1', 'X-ESI-Cache-Status': 'HIT' }));

  const read = await readEsiPagedAuthed('/characters/1/blueprints/', TOKEN, ['"held"']);

  expect(read).toEqual({ kind: 'unchanged', expiresAt: null, lastModified: null, cacheStatus: 'HIT' });
  expect(fetchSpy).toHaveBeenCalledOnce();
  expect(authHeader(fetchSpy, 0).get('If-None-Match')).toBe('"held"');
});

test('reassembles every page fresh for a multi-page collection, with page 1 speaking for the cache headers', async () => {
  const fetchSpy = stubFetch();
  fetchSpy
    .mockResolvedValueOnce(mockResponse(200, { 'X-Pages': '2', 'X-ESI-Cache-Status': 'MISS' }, [{ type_id: 1 }]))
    .mockResolvedValueOnce(mockResponse(200, { 'X-ESI-Cache-Status': 'HIT' }, [{ type_id: 2 }]));

  const read = await readEsiPagedAuthed('/corporations/9/blueprints/', TOKEN, []);

  expect(read.kind).toBe('fresh');
  if (read.kind !== 'fresh') return;
  expect(read.items).toEqual([{ type_id: 1 }, { type_id: 2 }]);
  expect(read.cacheStatus).toBe('MISS');
  expect(read.responseHeaders.map((headers) => headers.page)).toEqual([1, 2]);
  expect(fetchSpy).toHaveBeenCalledTimes(2);
  expect(String(fetchSpy.mock.calls[1][0])).toContain('page=2');
});

test('keeps at most PAGED_READ_CONCURRENCY pages in flight after page 1', async () => {
  const fetchSpy = stubFetch();
  let inFlight = 0;
  let peak = 0;
  fetchSpy.mockImplementation(async (input: RequestInfo | URL) => {
    const page = Number(/page=(\d+)/.exec(String(input))?.[1] ?? '1');
    if (page === 1) return mockResponse(200, { 'X-Pages': '21' }, [{ page }]);
    inFlight += 1;
    peak = Math.max(peak, inFlight);
    await new Promise((resolve) => setTimeout(resolve, 1));
    inFlight -= 1;
    return mockResponse(200, {}, [{ page }]);
  });

  const read = await readEsiPagedAuthed('/corporations/9/assets/', TOKEN, []);

  expect(read.kind).toBe('fresh');
  if (read.kind !== 'fresh') return;
  expect(read.items).toHaveLength(21);
  expect(read.responseHeaders.map((headers) => headers.page)).toEqual(Array.from({ length: 21 }, (_, i) => i + 1));
  expect(fetchSpy).toHaveBeenCalledTimes(21);
  expect(peak).toBe(PAGED_READ_CONCURRENCY);
});

test('propagates a page-1 4xx as an error, carrying a refusal\'s own Expires', async () => {
  const fetchSpy = stubFetch();
  const expires = new Date(Date.now() + 3_600_000).toUTCString();
  fetchSpy
    .mockResolvedValueOnce(mockResponse(404, { 'X-Pages': '1' }))
    .mockResolvedValueOnce(mockResponse(403, { 'X-Pages': '1', Expires: expires }));

  await expect(readEsiPagedAuthed('/characters/1/blueprints/', TOKEN, [])).resolves.toStrictEqual({
    kind: 'error',
    code: 'esi_404',
  });
  await expect(readEsiPagedAuthed('/corporations/2/structures/', TOKEN, [])).resolves.toStrictEqual({
    kind: 'error',
    code: 'esi_403',
    expiresAt: Date.parse(expires),
  });
});

test('paces a paged read by its earliest page, whichever header says so', async () => {
  const fetchSpy = stubFetch();
  const date = new Date(Math.floor(Date.now() / 1000) * 1000).toUTCString();
  const later = new Date(Date.parse(date) + 900_000).toUTCString();
  fetchSpy
    .mockResolvedValueOnce(mockResponse(200, { ETag: '"p1"', 'X-Pages': '2', Date: date, Expires: later }, [1]))
    .mockResolvedValueOnce(
      mockResponse(200, { ETag: '"p2"', 'X-Pages': '2', Date: date, 'Cache-Control': 'private, max-age=60', Expires: later }, [2]),
    );

  await expect(readEsiPagedAuthed('/characters/1/assets/', TOKEN, [])).resolves.toMatchObject({
    kind: 'fresh',
    etags: ['"p1"', '"p2"'],
    expiresAt: Date.parse(date) + 60_000,
  });
});

test('holds no ETag from a no-store answer, and none for a paged read with one such page', async () => {
  const fetchSpy = stubFetch();
  fetchSpy
    .mockResolvedValueOnce(mockResponse(200, { ETag: '"a"', 'Cache-Control': 'no-store' }))
    .mockResolvedValueOnce(mockResponse(200, { ETag: '"p1"', 'X-Pages': '2' }, [1]))
    .mockResolvedValueOnce(mockResponse(200, { ETag: '"p2"', 'X-Pages': '2', 'Cache-Control': 'no-store' }, [2]));

  await expect(readEsiAuthed('/characters/1/wallet/', TOKEN, null)).resolves.toMatchObject({ kind: 'fresh', etag: null });
  await expect(readEsiPagedAuthed('/characters/1/assets/', TOKEN, [])).resolves.toMatchObject({ kind: 'fresh', items: [1, 2], etags: [] });
});

test.each([
  { name: 'one page is expired and the other has ten seconds', lives: ['no-cache', 'max-age=10'], seconds: 10 },
  { name: 'the same pages come the other way round', lives: ['max-age=10', 'no-cache'], seconds: 10 },
  { name: 'one page is expired and the other outlasts the recheck', lives: ['no-cache', 'max-age=600'], seconds: null },
  { name: 'every page is expired', lives: ['no-cache', 'max-age=0'], seconds: null },
])('a paged read is due when its first page is, when $name', async ({ lives, seconds }) => {
  vi.useFakeTimers({ toFake: ['Date'], now: Date.parse('2026-12-22T12:00:00Z') });
  const fetchSpy = stubFetch();
  for (const life of lives) fetchSpy.mockResolvedValueOnce(mockResponse(200, { 'X-Pages': '2', 'Cache-Control': life }, []));
  const read = await readEsiPagedAuthed('/characters/1/assets/', TOKEN, []);
  expect(read).toMatchObject({ kind: 'fresh', expiresAt: seconds === null ? 0 : Date.now() + seconds * 1000 });
  vi.useRealTimers();
});

test('treats a non-array body as a contract error', async () => {
  const fetchSpy = stubFetch();
  fetchSpy.mockResolvedValueOnce(mockResponse(200, { ETag: '"p1"', 'X-Pages': '1' }, { not: 'an array' }));

  const read = await readEsiPagedAuthed('/characters/1/blueprints/', TOKEN, []);

  expect(read).toEqual({ kind: 'error', code: 'contract_error' });
});
