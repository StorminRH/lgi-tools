import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDbTestHarness } from '@/db/__tests__/support/db-test-harness';
import { __resetEsiGateForTests, __setScoreboardForTests } from '@/platform/esi';
import { resolveNpcStationNames } from './station-names';
import { eveNpcStations } from './schema';
import { insertChunked } from './sde-io';
import type { UniverseNpcStation } from './universe';

const harness = await createDbTestHarness({
  schema: 'test_station_name_resolution',
  // The ESI store reads the shared /status/ row from esi_responses through the
  // request DB inside the daily downtime window, so the suite steers that DB
  // here and clones the table; without it the suite fails 10:55-11:30 UTC.
  tables: ['eve_npc_stations', 'esi_responses'],
  steerDbProxy: true,
  resetBetweenTests: 'truncate',
});

const permissiveScoreboard = {
  async preDispatch() {
    return { effectiveRemaining: 1000, blockedRetryAfter: null };
  },
  async budgetSnapshot() {
    return {
      effectiveRemaining: 1000,
      selfCount: 0,
      echo: null,
      source: 'process-local' as const,
    };
  },
  async availabilitySnapshot() {
    return { calls: 0, failures: 0, source: 'process-local' as const };
  },
  async report() {},
};

function station(id: number, overrides: Partial<UniverseNpcStation> = {}): UniverseNpcStation {
  return {
    id,
    solarSystemId: 30_000_142,
    operationId: 14,
    typeId: 1_531,
    ownerId: 1_000_035,
    name: null,
    manufacturingCapable: false,
    researchCapable: false,
    industryCapable: true,
    ...overrides,
  };
}

let fetchMock: ReturnType<typeof vi.fn>;
let warnSpy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  __setScoreboardForTests(permissiveScoreboard);
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
  warnSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  warnSpy.mockRestore();
  vi.unstubAllGlobals();
  __resetEsiGateForTests();
});

describe.skipIf(!harness.reachable)('station names persisted from the enriched universe', () => {
  it('resolves only unnamed industry stations and keeps non-station responses out', async () => {
    const stations = [
      station(60_000_001, { manufacturingCapable: true }),
      station(60_000_002, { researchCapable: true }),
      station(60_000_003, { industryCapable: false }),
      station(60_000_004, { name: 'Already named' }),
    ];
    fetchMock.mockResolvedValue(
      Response.json([
        { category: 'station', id: 60_000_001, name: 'Manufacturing Station' },
        { category: 'station', id: 60_000_002, name: 'Research Station' },
        { category: 'constellation', id: 60_000_002, name: 'Wrong category' },
        { category: 'station', id: 60_000_003, name: 'Not requested' },
        { category: 'station', id: 60_000_004, name: 'Unexpected rename' },
      ]),
    );

    const result = await resolveNpcStationNames(harness.db, stations);
    await insertChunked(harness.db, eveNpcStations, stations);

    expect(result).toEqual({ carried: 0, resolved: 2, unresolved: 0, batches: { answered: 1, failed: 0, skipped: 0 } });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(String(url)).toContain('/universe/names/');
    expect(init.method).toBe('POST');
    const requestedIds = JSON.parse(String(init.body)) as number[];
    expect(requestedIds.sort((left, right) => left - right)).toEqual([60_000_001, 60_000_002]);

    const rows = await harness.db.select().from(eveNpcStations);
    expect(new Map(rows.map((row) => [row.id, row.name]))).toEqual(
      new Map([
        [60_000_001, 'Manufacturing Station'],
        [60_000_002, 'Research Station'],
        [60_000_003, null],
        [60_000_004, 'Already named'],
      ]),
    );
  });

  it('returns zero without dispatch when no station needs a name', async () => {
    const stations = [
      station(60_000_001, { industryCapable: false }),
      station(60_000_002, { name: 'Already named' }),
    ];

    await expect(resolveNpcStationNames(harness.db, stations)).resolves.toMatchObject({ resolved: 0 });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('keeps a station unresolved, warning per skipped batch, when ESI rejects, errors, or sends a malformed or empty answer', async () => {
    const stations = [station(60_000_001)];
    const skipped = () =>
      warnSpy.mock.calls
        .filter(([message]: unknown[]) => message === '[station-names] batch resolution failed for 1 stations')
        .map(([, error]: unknown[]) => String(error));

    fetchMock.mockRejectedValueOnce(new Error('offline'));
    await expect(resolveNpcStationNames(harness.db, stations)).resolves.toMatchObject({ resolved: 0 });
    expect(skipped()).toEqual([expect.stringContaining('offline')]);

    warnSpy.mockClear();
    fetchMock.mockResolvedValueOnce(new Response('unavailable', { status: 503 }));
    await expect(resolveNpcStationNames(harness.db, stations)).resolves.toMatchObject({ resolved: 0 });
    expect(skipped()).toEqual([expect.stringContaining('503')]);

    warnSpy.mockClear();
    fetchMock.mockResolvedValueOnce(Response.json({ names: [] }));
    await expect(resolveNpcStationNames(harness.db, stations)).resolves.toMatchObject({ resolved: 0 });
    expect(skipped()).toEqual([expect.stringContaining('malformed')]);

    warnSpy.mockClear();
    fetchMock.mockResolvedValueOnce(Response.json([]));
    await expect(resolveNpcStationNames(harness.db, stations)).resolves.toMatchObject({ resolved: 0 });
    expect(warnSpy).not.toHaveBeenCalled();

    await insertChunked(harness.db, eveNpcStations, stations);
    const [row] = await harness.db.select().from(eveNpcStations);
    expect(row?.name).toBeNull();
  });

  it('continues with the second batch when the first observed batch fails', async () => {
    const stations = Array.from({ length: 1001 }, (_, index) => station(61_000_000 + index));

    const requestedBatches: number[][] = [];
    fetchMock.mockImplementation((_url: string, init: RequestInit) => {
      const ids = JSON.parse(String(init.body)) as number[];
      requestedBatches.push(ids);
      if (requestedBatches.length === 1) return Promise.reject(new Error('first batch failed'));
      return Promise.resolve(
        Response.json([
          { category: 'station', id: 61_000_000, name: 'Unrelated batch' },
          ...ids.map((id) => ({ category: 'station', id, name: `Station ${id}` })),
        ]),
      );
    });

    const result = await resolveNpcStationNames(harness.db, stations);
    await insertChunked(harness.db, eveNpcStations, stations);

    expect(requestedBatches.map((batch) => batch.length)).toEqual([1000, 1]);
    expect(result).toEqual({ carried: 0, resolved: 1, unresolved: 1000, batches: { answered: 1, failed: 1, skipped: 0 } });
    const storedNames = new Map(
      (await harness.db.select().from(eveNpcStations)).map((row) => [row.id, row.name]),
    );
    for (const id of requestedBatches[0]!) expect(storedNames.get(id)).toBeNull();
    for (const id of requestedBatches[1]!) expect(storedNames.get(id)).toBe(`Station ${id}`);
    expect(warnSpy).toHaveBeenCalledTimes(1);
  });

  it('takes the first valid name for each station it asked for', async () => {
    const stations = [station(60_000_001), station(60_000_002)];
    fetchMock.mockResolvedValue(Response.json([
      { category: 'station', id: 60_000_001, name: 'First Station' },
      { category: 'station', id: 60_000_001, name: 'Duplicate' },
      { category: 'station', id: 60_000_002, name: ' ' },
      { category: 'station', id: 60_000_003, name: 'Wrong ID' },
    ]));

    await expect(resolveNpcStationNames(harness.db, stations)).resolves.toMatchObject({ resolved: 1, unresolved: 1 });
    expect(stations.map(({ name }) => name)).toEqual(['First Station', null]);
  });

  it('asks only for new and changed stations, since the import carries unchanged names over', async () => {
    const held = Array.from({ length: 2305 }, (_, index) => station(60_000_000 + index, { name: `Held ${index}` }));
    await insertChunked(harness.db, eveNpcStations, held);
    const candidate = held.map(({ id }) => station(id));
    candidate[7]!.ownerId = 1_000_999;
    candidate.push(station(60_015_266));
    fetchMock.mockResolvedValue(Response.json([{ category: 'station', id: 60_015_266, name: 'New Station' }]));

    await expect(resolveNpcStationNames(harness.db, candidate)).resolves.toEqual({
      carried: 2304, resolved: 1, unresolved: 1, batches: { answered: 1, failed: 0, skipped: 0 },
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(fetchMock.mock.calls[0]![1].body))).toEqual([60_000_007, 60_015_266]);
  });

  it('finds the one station ESI does not know in a refused batch and names every other', async () => {
    const stations = Array.from({ length: 1000 }, (_unused, index) => station(61_000_000 + index));
    const unknown = 61_000_637;
    fetchMock.mockImplementation(async (_url: string, init: RequestInit) => {
      const ids = JSON.parse(String(init.body)) as number[];
      if (ids.includes(unknown)) return new Response(null, { status: 404 });
      return Response.json(ids.map(id => ({ category: 'station', id, name: `Station ${id}` })));
    });

    await expect(resolveNpcStationNames(harness.db, stations)).resolves.toMatchObject({
      resolved: 999, unresolved: 1, batches: { failed: 0, skipped: 0 },
    });
    expect(stations.filter(({ name }) => name === null).map(({ id }) => id)).toEqual([unknown]);
    expect(fetchMock.mock.calls.length).toBeLessThanOrEqual(26);
  });

  it('does not send a late request when the names budget expires during preflight', async () => {
    const budget = new AbortController();
    const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(budget.signal);
    const pending = Promise.withResolvers<{ effectiveRemaining: number; blockedRetryAfter: null }>();
    __setScoreboardForTests({
      ...permissiveScoreboard,
      preDispatch() {
        budget.abort(new DOMException('timed out', 'TimeoutError'));
        return pending.promise;
      },
    });
    try {
      await expect(resolveNpcStationNames(harness.db, [station(61_000_000)])).resolves.toMatchObject({
        resolved: 0, batches: { answered: 0, failed: 1, skipped: 0 },
      });
      pending.resolve({ effectiveRemaining: 100, blockedRetryAfter: null });
      await new Promise(resolve => setTimeout(resolve, 0));
      expect(fetchMock).not.toHaveBeenCalled();
    } finally {
      timeout.mockRestore();
    }
  });

  it('gives up on an answer whose body stalls once the time for names is spent', async () => {
    const budget = new AbortController();
    const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(budget.signal);
    const stations = Array.from({ length: 1001 }, (_unused, index) => station(61_000_000 + index));
    fetchMock.mockImplementation(async (_url: string, init: RequestInit) => {
      setTimeout(() => budget.abort(new DOMException('timed out', 'TimeoutError')));
      return new Response(new ReadableStream({
        start: body => init.signal!.addEventListener('abort', () => body.error(init.signal!.reason)),
      }));
    });

    await expect(resolveNpcStationNames(harness.db, stations)).resolves.toMatchObject({
      resolved: 0, batches: { answered: 0, failed: 1, skipped: 1 },
    });
    expect(timeout).toHaveBeenCalledExactlyOnceWith(20_000);
    timeout.mockRestore();
    expect(fetchMock.mock.calls[0]![1].signal.aborted).toBe(true);
  });

  it.each([
    ['maintenance', async () => new Response('{"error":"ESI is currently in maintenance mode."}', { status: 503 })],
    ['a timeout', async () => { throw new DOMException('timed out', 'TimeoutError'); }],
    ['an unreachable ESI', async () => { throw new TypeError('fetch failed'); }],
  ])('keeps the names already answered and stops asking on %s', async (_, fail) => {
    const stations = Array.from({ length: 2306 }, (_unused, index) => station(61_000_000 + index));
    fetchMock.mockImplementationOnce(async (_url: string, init: RequestInit) =>
      Response.json((JSON.parse(String(init.body)) as number[]).map(id => ({ category: 'station', id, name: `Station ${id}` }))));
    fetchMock.mockImplementation(fail);

    await expect(resolveNpcStationNames(harness.db, stations)).resolves.toEqual({
      carried: 0, resolved: 1000, unresolved: 1306, batches: { answered: 1, failed: 1, skipped: 1 },
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
