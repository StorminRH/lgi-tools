import { expect, onTestFinished, test, vi, type Mock } from 'vitest';
import { silenceConsolePrefixes } from '@/lib/__tests__/console-tags';
import { ProjectionUnavailableError } from './map-access-projection';
import {
  MapPurgeUnavailableError,
  purgeEligibleMaps,
  purgeOwnedMapChains,
} from './map-purge';

const ownedMapIds = vi.hoisted(() => vi.fn<(userId: string) => Promise<string[]>>());
const tombstoneOwnedMaps = vi.hoisted(() => vi.fn<(userId: string) => Promise<void>>());
const fenceMapAccessProjection = vi.hoisted(() => vi.fn<(mapId: string) => Promise<void>>());
vi.mock('@/data/maps/queries', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/data/maps/queries')>(),
  getOwnedMapIds: ownedMapIds,
}));
vi.mock('@/data/maps/lifecycle', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/data/maps/lifecycle')>(),
  tombstoneOwnedMaps,
}));
vi.mock('@/composition/map-access-projection', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/composition/map-access-projection')>(),
  fenceMapAccessProjection,
}));

/** Default mock answers, with every timer, env, global and mock restored when the test ends. */
function setup() {
  tombstoneOwnedMaps.mockResolvedValue(undefined);
  fenceMapAccessProjection.mockResolvedValue(undefined);
  onTestFinished(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    ownedMapIds.mockReset();
    tombstoneOwnedMaps.mockReset();
    fenceMapAccessProjection.mockReset();
  });
}

function configure() {
  vi.stubEnv('NEXT_PUBLIC_CONVEX_URL', 'https://example.convex.cloud');
  vi.stubEnv('CONVEX_SERVICE_SECRET', 'secret');
}

function purgedMapIds(fetchMock: Mock<typeof fetch>): string[] {
  return fetchMock.mock.calls.map(([, init]) =>
    (JSON.parse(String(init?.body)) as { mapId: string }).mapId);
}

test('purgeOwnedMapChains requires both Convex transport settings', async () => {
  setup();
  vi.stubEnv('NEXT_PUBLIC_CONVEX_URL', '');
  vi.stubEnv('CONVEX_SERVICE_SECRET', '');
  ownedMapIds.mockResolvedValueOnce(['map-a']);
  await expect(purgeOwnedMapChains('owner')).rejects.toBeInstanceOf(
    MapPurgeUnavailableError,
  );
  expect(fenceMapAccessProjection).toHaveBeenCalledExactlyOnceWith('map-a');
});

test('purgeOwnedMapChains tombstones the owned maps first, then fences and purges each chain in order, one at a time', async () => {
  setup();
  configure();
  ownedMapIds.mockResolvedValueOnce(['map-a', 'map-b']);
  let inFlight = 0;
  let peak = 0;
  const fetchMock = vi.fn<typeof fetch>(async () => {
    inFlight += 1;
    peak = Math.max(peak, inFlight);
    await Promise.resolve();
    inFlight -= 1;
    return Response.json({ deleted: 17, remaining: false });
  });
  vi.stubGlobal('fetch', fetchMock);

  await expect(purgeOwnedMapChains('owner')).resolves.toEqual(['map-a', 'map-b']);
  expect(tombstoneOwnedMaps).toHaveBeenCalledExactlyOnceWith('owner');
  expect(ownedMapIds).toHaveBeenCalledExactlyOnceWith('owner');
  expect(purgedMapIds(fetchMock)).toEqual(['map-a', 'map-b']);
  expect(fenceMapAccessProjection.mock.calls).toEqual([['map-a'], ['map-b']]);
  expect(peak).toBe(1);
  expect(fetchMock).toHaveBeenCalledWith(
    'https://example.convex.site/purge-map-chain',
    expect.objectContaining({ method: 'POST' }),
  );
  // The tombstone comes before the listing, and each map is fenced before its chain is purged.
  const [purgeA, purgeB] = fetchMock.mock.invocationCallOrder;
  const [fenceA, fenceB] = fenceMapAccessProjection.mock.invocationCallOrder;
  const order = [
    tombstoneOwnedMaps.mock.invocationCallOrder[0]!,
    ownedMapIds.mock.invocationCallOrder[0]!,
    fenceA!,
    purgeA!,
    fenceB!,
    purgeB!,
  ];
  expect(order).toEqual([...order].sort((left, right) => left - right));

  ownedMapIds.mockResolvedValueOnce([]);
  await expect(purgeOwnedMapChains('mapless')).resolves.toEqual([]);
  expect(tombstoneOwnedMaps).toHaveBeenLastCalledWith('mapless');
  expect(fetchMock).toHaveBeenCalledTimes(2);
  expect(fenceMapAccessProjection).toHaveBeenCalledTimes(2);
});

test.each([
  ['network failure', () => Promise.reject(new Error('offline'))],
  ['non-success status', () => Promise.resolve(new Response(null, { status: 503 }))],
  ['unreadable JSON', () => Promise.resolve(new Response('not-json'))],
  [
    'drifted response',
    () => Promise.resolve(Response.json({ deleted: 1, remaining: true })),
  ],
])('purgeOwnedMapChains rejects a %s at the first chain without claiming a clean purge', async (_case, response) => {
  setup();
  configure();
  ownedMapIds.mockResolvedValueOnce(['map-a', 'map-b']);
  const fetchMock = vi.fn<typeof fetch>().mockImplementation(response);
  vi.stubGlobal('fetch', fetchMock);
  await expect(purgeOwnedMapChains('owner')).rejects.toBeInstanceOf(
    MapPurgeUnavailableError,
  );
  expect(purgedMapIds(fetchMock)).toEqual(['map-a']);
  expect(fenceMapAccessProjection.mock.calls).toEqual([['map-a']]);
});

test('purgeOwnedMapChains stops at a failed fence, before purging that chain, so the retry repeats it', async () => {
  setup();
  configure();
  ownedMapIds.mockResolvedValueOnce(['map-a', 'map-b']);
  const fetchMock = vi.fn<typeof fetch>(async () => Response.json({ deleted: 3, remaining: false }));
  vi.stubGlobal('fetch', fetchMock);
  const unavailable = new ProjectionUnavailableError('Map access projection unavailable: offline');
  fenceMapAccessProjection.mockRejectedValueOnce(unavailable);

  const failure = await purgeOwnedMapChains('owner').catch((error: unknown) => error);
  expect(failure).toBeInstanceOf(MapPurgeUnavailableError);
  expect(failure).toMatchObject({
    message: 'Map access projection fence failed for map-a',
    cause: unavailable,
  });
  expect(fetchMock).not.toHaveBeenCalled();
  expect(fenceMapAccessProjection.mock.calls).toEqual([['map-a']]);
});

test('purgeEligibleMaps starts no map when claiming consumes the work budget', async () => {
  setup();
  vi.useFakeTimers();
  vi.setSystemTime(0);
  const purgeChain = vi.fn().mockResolvedValue({ deleted: 9, remaining: false });
  const fenceAccess = vi.fn().mockResolvedValue(undefined);
  const tombstoneMap = vi.fn().mockResolvedValue(true);

  await expect(purgeEligibleMaps({
    claimMaps: vi.fn(async () => {
      vi.setSystemTime(60_000);
      return [{ id: 'map-a' }, { id: 'map-b' }];
    }),
    purgeChain,
    fenceAccess,
    tombstoneMap,
  })).resolves.toEqual({
    selected: 2,
    tombstoned: 0,
    deletedDocuments: 0,
    failed: 0,
    deferred: 2,
  });
  expect(purgeChain).not.toHaveBeenCalled();
  expect(fenceAccess).not.toHaveBeenCalled();
  expect(tombstoneMap).not.toHaveBeenCalled();
});

test('purgeEligibleMaps finishes the started map when the work budget expires, leaves the next map untouched, and resumes it on the next invocation', async () => {
  setup();
  vi.useFakeTimers();
  vi.setSystemTime(0);
  const order: string[] = [];
  const remaining = new Set(['map-a', 'map-b']);
  const dependencies = {
    claimMaps: vi.fn(async () => Array.from(remaining, (id) => ({ id }))),
    purgeChain: vi.fn(async (mapId: string) => {
      order.push(`purge:${mapId}`);
      if (mapId === 'map-a') vi.setSystemTime(60_000);
      return { deleted: 9, remaining: false as const };
    }),
    fenceAccess: vi.fn(async (mapId: string) => {
      order.push(`fence:${mapId}`);
    }),
    tombstoneMap: vi.fn(async (mapId: string) => {
      order.push(`tombstone:${mapId}`);
      return remaining.delete(mapId);
    }),
  };

  await expect(purgeEligibleMaps(dependencies)).resolves.toEqual({
    selected: 2,
    tombstoned: 1,
    deletedDocuments: 9,
    failed: 0,
    deferred: 1,
  });
  expect(order).toEqual(['fence:map-a', 'purge:map-a', 'tombstone:map-a']);
  expect(remaining).toEqual(new Set(['map-b']));

  await expect(purgeEligibleMaps(dependencies)).resolves.toEqual({
    selected: 1,
    tombstoned: 1,
    deletedDocuments: 9,
    failed: 0,
    deferred: 0,
  });
  expect(remaining.size).toBe(0);
  expect(order.slice(3)).toEqual(['fence:map-b', 'purge:map-b', 'tombstone:map-b']);
});

test('purgeEligibleMaps fences each map before its collaborative sweep and tombstones only after both succeed', async () => {
  setup();
  const order: string[] = [];
  const purgeChain = vi.fn(async (mapId: string) => {
    order.push(`purge:${mapId}`);
    return { deleted: 9, remaining: false as const };
  });
  const tombstoneMap = vi.fn(async (mapId: string) => {
    order.push(`tombstone:${mapId}`);
    return true;
  });
  const fenceAccess = vi.fn(async (mapId: string) => {
    order.push(`fence:${mapId}`);
  });

  await expect(
    purgeEligibleMaps({
      claimMaps: vi.fn().mockResolvedValue([{ id: 'map-a' }, { id: 'map-b' }]),
      purgeChain,
      tombstoneMap,
      fenceAccess,
    }),
  ).resolves.toEqual({
    selected: 2,
    tombstoned: 2,
    deletedDocuments: 18,
    failed: 0,
    deferred: 0,
  });
  expect(order).toEqual([
    'fence:map-a',
    'purge:map-a',
    'tombstone:map-a',
    'fence:map-b',
    'purge:map-b',
    'tombstone:map-b',
  ]);
});

test('purgeEligibleMaps never tombstones after a failed collaborative sweep, counts a map that changed state before its tombstone as failed, and still erases the other maps', async () => {
  setup();
  const errors = silenceConsolePrefixes('error', ['[cron:purge-maps] map erase failed']);
  const failure = new Error('door down');
  const tombstoneMap = vi.fn(async (mapId: string) => mapId !== 'map-d');
  await expect(
    purgeEligibleMaps({
      claimMaps: vi.fn().mockResolvedValue([{ id: 'map-a' }, { id: 'map-b' }, { id: 'map-c' }, { id: 'map-d' }]),
      purgeChain: vi.fn()
        .mockRejectedValueOnce(failure)
        .mockResolvedValueOnce({ deleted: 3, remaining: true })
        .mockResolvedValue({ deleted: 9, remaining: false }),
      tombstoneMap,
      fenceAccess: vi.fn(),
    }),
  ).resolves.toEqual({ selected: 4, tombstoned: 1, deletedDocuments: 9, failed: 3, deferred: 0 });
  expect(tombstoneMap.mock.calls.map(([mapId]) => mapId)).toEqual(['map-c', 'map-d']);
  expect(errors).toHaveBeenCalledTimes(3);
  expect(errors).toHaveBeenCalledWith('[cron:purge-maps] map erase failed for map-a', failure);
  errors.mockRestore();
});

test('purgeEligibleMaps neither purges nor tombstones when the empty-claim fence fails', async () => {
  setup();
  const errors = silenceConsolePrefixes('error', ['[cron:purge-maps] map erase failed']);
  const tombstoneMap = vi.fn();
  const purgeChain = vi.fn().mockResolvedValue({ deleted: 4, remaining: false });
  await expect(
    purgeEligibleMaps({
      claimMaps: vi.fn().mockResolvedValue([{ id: 'map-a' }]),
      purgeChain,
      tombstoneMap,
      fenceAccess: vi.fn().mockRejectedValue(
        new ProjectionUnavailableError('Map access projection unavailable: offline'),
      ),
    }),
  ).resolves.toMatchObject({ failed: 1 });
  expect(purgeChain).not.toHaveBeenCalled();
  expect(tombstoneMap).not.toHaveBeenCalled();

  await expect(
    purgeEligibleMaps({
      claimMaps: vi.fn().mockResolvedValue([{ id: 'map-a' }]),
      purgeChain: vi.fn().mockResolvedValue({ deleted: 4, remaining: false }),
      tombstoneMap,
      fenceAccess: vi.fn().mockRejectedValue(new Error('offline')),
    }),
  ).resolves.toMatchObject({ failed: 1 });
  expect(tombstoneMap).not.toHaveBeenCalled();
  errors.mockRestore();
});
