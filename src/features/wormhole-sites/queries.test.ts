import { SDE_CACHE_TAG } from '@/data/eve-data/constants';
import type { EncounterStats } from '@/data/npc-stats/types';
import { expect, test, vi } from 'vitest';
import type { SiteListItem } from './types';

const { chain, state, reset } = await vi.hoisted(async () => {
  const { createFakeQueryChain } = await import('@/db/__tests__/support/fake-query-chain');
  return createFakeQueryChain();
});

const h = vi.hoisted(() => ({
  cacheLife: vi.fn(),
  cacheTag: vi.fn(),
  revalidateTag: vi.fn(),
  getTypesByIds: vi.fn(),
  getEncounterStatsBatch: vi.fn(),
  overlayLivePrices: vi.fn(),
  withColdStartRetry: vi.fn(),
}));

vi.mock('next/cache', () => ({
  cacheLife: h.cacheLife,
  cacheTag: h.cacheTag,
  revalidateTag: h.revalidateTag,
}));

vi.mock('@/db', () => ({ db: chain }));

vi.mock('@/data/eve-data/queries', () => ({ getTypesByIds: h.getTypesByIds }));

vi.mock('@/data/npc-stats/queries', () => ({
  getEncounterStatsBatch: h.getEncounterStatsBatch,
}));

vi.mock('@/lib/neon-cold-start-retry', () => ({
  withColdStartRetry: h.withColdStartRetry,
}));

vi.mock('./live-prices', async () => ({
  ...(await vi.importActual<typeof import('./live-prices')>('./live-prices')),
  overlayLivePrices: h.overlayLivePrices,
}));

import {
  getPricedSiteDetail,
  getScannerSiteIndex,
  listPricedSiteDetails,
  listSiteDetails,
  noteSitePricesWritten,
} from './queries';

function siteRow(
  id: number,
  values: Partial<SiteListItem> = {},
): SiteListItem {
  return {
    id,
    name: `Site ${id}`,
    siteType: 'combat',
    wormholeClass: 'C3',
    signatureLabel: 'Anomaly',
    sourceTab: 'C3',
    blueLootIsk: 1_000,
    iskPerEhp: 2,
    resourceValueIsk: null,
    ...values,
  };
}

function combatStats(values: {
  dps: number;
  alpha: number;
  ehp: number;
  scram?: number;
  web?: number;
  neut?: number;
  rrep?: number;
  sig?: number;
  speed?: number;
  distance?: number;
  velocity?: number;
}): EncounterStats {
  const damage = () => ({ em: 0, therm: 0, kin: 0, exp: 0, total: 0 });
  const stats = { scram: 0, web: 0, neut: 0, rrep: 0, sig: 0, speed: 0, distance: 0, velocity: 0, ...values };
  const drain = stats.neut
    ? { gjPerSecond: 6, amount: 30, duration: 5000 }
    : { gjPerSecond: null, amount: 0, duration: 0 };
  return {
    neutGjPerSecond: drain.gjPerSecond,
    turret: { dps: damage(), alpha: damage() },
    missile: { dps: damage(), alpha: damage() },
    total: { dps: values.dps, alpha: values.alpha },
    hp: {
      shield: 0,
      armor: 0,
      structure: 0,
      ehp: values.ehp,
      shieldRes: { em: 0, exp: 0, kin: 0, therm: 0 },
      armorRes: { em: 0, exp: 0, kin: 0, therm: 0 },
    },
    ewar: {
      scram: stats.scram,
      web: stats.web,
      neutAmount: drain.amount,
      neutDuration: drain.duration,
      neutCount: stats.neut,
      rrepAmount: 0,
      rrepDuration: 0,
      rrepCount: stats.rrep,
    },
    movement: {
      sigRadius: stats.sig,
      maxVelocity: stats.speed,
      orbitDistance: stats.distance,
      orbitVelocity: stats.velocity,
    },
  };
}

const GAS_TYPE = 1_001;

/** A gas site with one resource, over the values given. */
function gasRow(siteId: number, values: { typeId?: number | null; units?: number | null } = {}) {
  return {
    id: 500 + siteId, siteId, orderInSite: 1, resourceKind: 'gas', resourceName: 'A',
    units: 1, volumeM3: 1, iskPerM3: 1, totalIsk: 1, typeId: GAS_TYPE, ...values,
  };
}

const NOW = Date.parse('2026-10-12T12:00:00Z');

function fresh(): void {
  reset();
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  h.cacheLife.mockReset();
  h.cacheTag.mockReset();
  h.revalidateTag.mockReset();
  h.getTypesByIds.mockReset().mockResolvedValue([{ id: GAS_TYPE, volume: 1 }]);
  h.getEncounterStatsBatch.mockReset().mockResolvedValue(new Map());
  h.overlayLivePrices.mockReset();
  h.overlayLivePrices.mockImplementation(async (sites: unknown[]) => sites);
  h.withColdStartRetry.mockReset();
  h.withColdStartRetry.mockImplementation(
    (read: () => Promise<unknown>) => read(),
  );
}

test('tags the price-overlaid catalogue for both price writes and SDE publication', async () => {
  fresh();
  const site = siteRow(1);
  state.results = [[site], [], [gasRow(1)]];

  const priced = await listPricedSiteDetails();

  expect(priced).toHaveLength(1);
  expect(h.overlayLivePrices).toHaveBeenCalledWith(priced);
  expect(h.cacheTag.mock.calls).toEqual([
    ['eve:market_prices_wh_sites', SDE_CACHE_TAG],
    [SDE_CACHE_TAG],
  ]);
  expect(h.cacheLife.mock.calls).toEqual([['max'], ['max']]);
});

test('tags the scanner index for both price writes and SDE publication', async () => {
  fresh();
  state.results = [[]];
  await expect(getScannerSiteIndex()).resolves.toEqual([]);
  expect(h.cacheTag.mock.calls[0]).toEqual(['eve:market_prices_wh_sites', SDE_CACHE_TAG]);
});

test('takes a site from the shared catalogue, reading prices only for one that has something to price', async () => {
  fresh();
  const catalogue = () => [[siteRow(8), siteRow(9)], [], [gasRow(8)], []];
  state.results = catalogue();
  await expect(getPricedSiteDetail(9)).resolves.toEqual({ ...siteRow(9), waves: [], resources: [] });
  expect(h.overlayLivePrices).not.toHaveBeenCalled();
  // Nothing carries the price tag into this site's page.
  expect(h.cacheTag.mock.calls).toEqual([[SDE_CACHE_TAG]]);

  state.results = [...catalogue(), ...catalogue()];
  h.overlayLivePrices.mockImplementationOnce(async (sites: SiteListItem[]) =>
    sites.map((site) => ({ ...site, resourceValueIsk: 42 })));
  await expect(getPricedSiteDetail(8)).resolves.toMatchObject({ id: 8, resourceValueIsk: 42 });

  state.results = catalogue();
  await expect(getPricedSiteDetail(10)).resolves.toBeNull();
});

test('prices a resource live only when its type has a volume and it has units', async () => {
  fresh();
  const sites = [1, 2, 3, 4, 5, 6].map((id) => siteRow(id));
  state.results = [sites, [], [
    gasRow(1),
    gasRow(2, { typeId: null }),
    gasRow(3, { units: null }),
    gasRow(4, { units: 0 }),
    gasRow(5, { typeId: 40 }),
    gasRow(6, { typeId: 50 }),
  ], []];
  h.getTypesByIds.mockResolvedValue([{ id: GAS_TYPE, volume: 1 }, { id: 40, volume: 0 }]);

  const details = await listSiteDetails();

  expect(h.getTypesByIds).toHaveBeenCalledExactlyOnceWith([GAS_TYPE, 40, 50]);
  expect(details.map((site) => site.resources[0]?.liveEligible)).toEqual([true, false, false, false, false, false]);
});

test('a price write marks the catalogue stale only when it is built from one of the types written', async () => {
  fresh();
  const catalogue = () => [[gasRow(1), gasRow(2, { typeId: 34, units: 0 })]];
  state.results = catalogue();
  await noteSitePricesWritten([34, 35]);
  expect(h.revalidateTag).not.toHaveBeenCalled();

  state.results = catalogue();
  await noteSitePricesWritten([34, GAS_TYPE]);
  expect(h.getEncounterStatsBatch).not.toHaveBeenCalled();
  expect(h.revalidateTag).toHaveBeenCalledExactlyOnceWith('eve:market_prices_wh_sites', 'max');
});

test('a failed type lookup still invalidates the catalogue after a successful price write', async () => {
  fresh();
  const failure = new Error('lookup unavailable');
  h.withColdStartRetry.mockRejectedValueOnce(failure);
  await expect(noteSitePricesWritten([GAS_TYPE])).rejects.toBe(failure);
  expect(h.revalidateTag).toHaveBeenCalledExactlyOnceWith('eve:market_prices_wh_sites', 'max');
});

test('caches an empty catalogue under the SDE tag, then assembles every site with weighted combat, per-type EWAR, and raw resources', async () => {
  fresh();
  state.results = [[]];
  await expect(listSiteDetails()).resolves.toEqual([]);
  expect(h.cacheLife.mock.calls).toEqual([['max']]);
  expect(h.cacheTag.mock.calls).toEqual([[SDE_CACHE_TAG]]);

  reset();
  const fought = siteRow(1);
  const emptyDetail = siteRow(3, { name: 'Empty C3 site' });
  const statsA = combatStats({
    dps: 10.4,
    alpha: 20.2,
    ehp: 100.1,
    scram: 2,
    web: -60,
    neut: 3,
    sig: 45,
    speed: 120,
    distance: 15_000,
    velocity: 80,
  });
  const statsB = combatStats({
    dps: 5.1,
    alpha: 7.6,
    ehp: 50.4,
    rrep: 4,
    sig: 60,
    speed: 90,
    distance: 20_000,
    velocity: 70,
  });
  const resourceA = {
    id: 501,
    siteId: 1,
    orderInSite: 1,
    resourceKind: 'gas',
    resourceName: 'Fullerite-A',
    units: 10,
    volumeM3: 100,
    iskPerM3: 50,
    totalIsk: 5_000,
    typeId: 1_001,
  };
  const resourceB = {
    id: 502,
    siteId: 1,
    orderInSite: 2,
    resourceKind: 'gas',
    resourceName: 'Fullerite-B',
    units: null,
    volumeM3: null,
    iskPerM3: null,
    totalIsk: null,
    typeId: null,
  };

  state.results = [
    [fought, emptyDetail],
    [
      { id: 11, siteId: 1, waveNumber: 1, waveLabel: 'Initial' },
      { id: 12, siteId: 1, waveNumber: 2, waveLabel: 'Reinforcement' },
      { id: 13, siteId: 1, waveNumber: 3, waveLabel: 'Empty' },
    ],
    [resourceA, resourceB],
    [
      {
        id: 101,
        waveId: 11,
        typeId: 100,
        orderInWave: 1,
        triggerLabel: 'Trigger',
        quantity: 3,
        sleeperName: 'Scramming Sleeper',
        sleeperClassCode: 'F',
      },
      {
        id: 102,
        waveId: 11,
        typeId: 200,
        orderInWave: 2,
        triggerLabel: null,
        quantity: 2,
        sleeperName: 'Repairing Sleeper',
        sleeperClassCode: 'C',
      },
      {
        id: 103,
        waveId: 11,
        typeId: 300,
        orderInWave: 3,
        triggerLabel: null,
        quantity: 4,
        sleeperName: 'Unknown Sleeper',
        sleeperClassCode: 'B',
      },
      {
        id: 104,
        waveId: 12,
        typeId: 100,
        orderInWave: 1,
        triggerLabel: null,
        quantity: 1,
        sleeperName: 'Scramming Sleeper',
        sleeperClassCode: 'F',
      },
    ],
  ];
  h.getEncounterStatsBatch.mockResolvedValue(new Map([
    [100, statsA],
    [200, statsB],
  ]));

  const result = await listSiteDetails();

  expect(result.map((site) => site.id)).toEqual([1, 3]);

  const firstWave = result[0]?.waves[0];
  expect(firstWave).toMatchObject({
    id: 11,
    waveNumber: 1,
    waveLabel: 'Initial',
    ewScram: 2,
    ewWeb: 1,
    ewNeut: -3,
    ewRrep: 4,
    dpsTotal: 41,
    alphaTotal: 76,
    ehpTotal: 401,
  });
  expect(firstWave?.npcs[0]).toEqual({
    id: 101,
    orderInWave: 1,
    triggerLabel: 'Trigger',
    quantity: 3,
    sleeperName: 'Scramming Sleeper',
    sleeperClassCode: 'F',
    scram: 2,
    web: 1,
    neut: -3,
    rrep: 0,
    sig: 45,
    speed: 120,
    distance: 15_000,
    velocity: 80,
    dps: 10,
    groupDps: 31,
    neutGjPerSecond: 6,
    alpha: 20,
    ehp: 100,
  });
  expect(firstWave?.npcs[1]).toMatchObject({
    id: 102,
    scram: 0,
    web: 0,
    neut: -0,
    rrep: 4,
    dps: 5,
    alpha: 8,
    ehp: 50,
  });
  expect(firstWave?.npcs[2]).toMatchObject({
    id: 103,
    scram: null,
    web: null,
    neut: null,
    rrep: null,
    sig: null,
    speed: null,
    distance: null,
    velocity: null,
    dps: null,
    alpha: null,
    ehp: null,
  });
  expect(result[0]?.waves[1]).toMatchObject({
    dpsTotal: 10,
    alphaTotal: 20,
    ehpTotal: 100,
    ewScram: 2,
    ewWeb: 1,
    ewNeut: -3,
    ewRrep: null,
  });
  expect(result[0]?.waves[2]).toEqual({
    id: 13,
    waveNumber: 3,
    waveLabel: 'Empty',
    ewScram: null,
    ewWeb: null,
    ewNeut: null,
    ewRrep: null,
    dpsTotal: 0,
    alphaTotal: 0,
    ehpTotal: 0,
    npcs: [],
  });
  expect(result[0]?.resources).toEqual([
    {
      id: 501,
      orderInSite: 1,
      resourceKind: 'gas',
      resourceName: 'Fullerite-A',
      units: 10,
      volumeM3: 100,
      iskPerM3: 50,
      totalIsk: 5_000,
      typeId: 1_001,
      liveIsk: null,
      effectiveIsk: 5_000,
      liveEligible: true,
    },
    {
      id: 502,
      orderInSite: 2,
      resourceKind: 'gas',
      resourceName: 'Fullerite-B',
      units: null,
      volumeM3: null,
      iskPerM3: null,
      totalIsk: null,
      typeId: null,
      liveIsk: null,
      effectiveIsk: null,
      liveEligible: false,
    },
  ]);
  expect(result[1]).toEqual({ ...emptyDetail, waves: [], resources: [] });
});
