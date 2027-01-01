import { eq } from 'drizzle-orm';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { EVE_SCOPES } from '@/config/eve-scopes';
import * as store from '@/data/esi-store';
import { commitWithWrite } from '@/data/esi-store';
import {
  createDbTestHarness,
  seedCharacter,
  seedEveAccount,
  seedUser,
} from '@/db/__tests__/support/db-test-harness';
import {
  dgmAttributeTypes,
  eveGroups,
  eveNpcStations,
  eveSolarSystems,
  eveTypes,
  typeDogma,
} from '@/data/eve-data/schema';
import { adjustedPrices } from '@/data/industry-indices/schema';
import { marketPrices } from '@/data/market-prices/schema';
import { characterSheets } from '@/features/character-sheet/schema';
import * as sheetQueries from '@/features/character-sheet/queries';
import * as sheetRefresh from '@/features/character-sheet/refresh';
import type { SheetSections } from '@/features/character-sheet/types';
import * as netWorthQueries from '@/features/net-worth/queries';
import { getJobsForCharacters } from '@/features/industry-jobs/queries';
import * as assetQueries from '@/features/owned-assets/queries';
import * as skillQueries from '@/features/skill-queue/queries';
import { listLinkedCharacters } from '@/platform/auth/linked-characters';
import { setDependencyTimingSink } from '@/lib/dependency-timing';
import { netWorthDays } from '@/features/net-worth/schema';
import { ownedAssetsKey } from '@/features/owned-assets/keys';
import { ownedAssets, ownedAssetSyncs } from '@/features/owned-assets/schema';
import { characterSkills, characterSkillSyncs } from '@/features/skill-queue/schema';
import { setEsiPause } from '@/platform/esi/maintenance';
import { BOARD_GAPS, boardResponseSchema } from './api-contract';

const mocks = vi.hoisted(() => ({
  after: vi.fn(),
  resolveEntityNames: vi.fn(),
  refreshSheets: vi.fn(),
}));

vi.mock('next/server', () => ({ after: mocks.after }));
vi.mock('next/cache', () => ({ cacheLife: vi.fn(), cacheTag: vi.fn(), revalidateTag: vi.fn() }));
vi.mock('@/data/eve-data/entity-names', () => ({ resolveEntityNames: mocks.resolveEntityNames }));
vi.mock('@/composition/sync/skills-sync', () => ({ refreshSkillsOnView: vi.fn() }));
vi.mock('@/composition/sync/industry-jobs-sync', () => ({ refreshJobsOnView: vi.fn() }));
vi.mock('@/composition/sync/character-sheet-sync', () => ({ refreshCharacterSheetsOnView: mocks.refreshSheets }));
vi.mock('@/composition/sync/owned-assets-sync', () => ({ refreshCharacterAssetsOnView: vi.fn() }));

import { type BoardMetrics, getBoardFirstDraw, getBoardForUserOnView, getBoardFreshnessOnView, recordNetWorthSnapshot } from './board-view';

const harness = await createDbTestHarness({
  schema: 'test_board_view',
  tables: [
    'user',
    'account',
    'characters',
    'character_sheets',
    'character_skills',
    'character_skill_syncs',
    'character_industry_jobs',
    'character_industry_job_syncs',
    'eve_groups',
    'eve_types',
    'eve_solar_systems',
    'eve_npc_stations',
    'type_dogma',
    'dgm_attribute_types',
    'owned_assets',
    'owned_asset_syncs',
    'market_prices',
    'adjusted_prices',
    'net_worth_days',
    'esi_responses',
  ],
  foreignKeys: [
    { table: 'net_worth_days', column: 'user_id', refTable: 'user', refColumn: 'id', onDelete: 'cascade' },
  ],
  steerDbProxy: true,
});

const USER_ID = 'board-user';
const AUREL = 90000101;
const BRAM = 90000102;
const ILYANA = 90000103;
const CALDARI_NAVY = 1000035;
const ALLIANCE = 99000001;
const JITA = 30000142;
const AMARR = 30002187;
const JITA_4_4 = 60003760;
const AMARR_ORIS = 60008494;
const ANCHORAGE = 1099000000001;
const TENGU = 29984;
const OCULAR_IMPROVED = 10217;
const TRITANIUM = 34;
const PYERITE = 35;
const PLEX = 44992;
const RIFTER_BLUEPRINT = 787;
const TENGU_SKIN = 45843;
const CALDARI_CRUISER_SKILLBOOK = 3334;
const ISHTAR = 12005;
const CARACAL = 621;

const WALLET = 3204115882.15;
/** Tritanium min(4.0, 3.5); Tengu min(228M, 224M); PLEX at average; Ishtar's junk bid is floored away so min(ask 139.095M, average); Caracal likewise, no average, so the ask. */
const ASSET_VALUE = 1_000_000 * 3.5 + 224_000_000 + 10 * 4_690_000 + 138_145_641.51 + 12_000_000;
const SELL_ORDERS = 2 * 224_000_000;
const BUY_ESCROW = 1_750;
const IMPLANTS = 2 * 90_000_000;
const NET_WORTH = Math.round((WALLET + ASSET_VALUE + SELL_ORDERS + BUY_ESCROW + IMPLANTS) * 100) / 100;

const STAMP = '2026-09-27T11:58:00.000Z';
const STAMP_MS = Date.parse(STAMP);

const ENTITY_NAMES: Record<string, string> = {
  [CALDARI_NAVY]: 'Caldari Navy',
  [ALLIANCE]: 'Halcyon Drift',
  [AMARR_ORIS]: 'Amarr VIII (Oris) - Emperor Family Academy',
};

const envelope = <T>(data: T) => ({ data, refreshedAt: STAMP });

const AUREL_SHEET: SheetSections = {
  profile: envelope({ character: { birthday: '2014-03-11T09:42:00Z', securityStatus: 2.31 } }),
  status: envelope({
    location: { solarSystemId: JITA, stationId: JITA_4_4, structureId: null },
    ship: { shipTypeId: TENGU, shipItemId: 1, shipName: 'Quiet Ledger' },
    online: { online: true, lastLogin: '2026-09-27T09:00:00Z', lastLogout: null },
  }),
  attributes: envelope({
    attributes: {
      intelligence: 27, memory: 21, perception: 17, willpower: 17, charisma: 17,
      bonusRemaps: 1, lastRemapDate: null, accruedRemapCooldownDate: '2027-03-11T00:00:00Z',
    },
  }),
  implants: envelope({ implants: [OCULAR_IMPROVED] }),
  clones: envelope({
    clones: {
      home: { locationId: AMARR_ORIS, locationType: 'station' as const },
      jumpClones: [
        {
          jumpCloneId: 7,
          location: { locationId: ANCHORAGE, locationType: 'structure' as const },
          implantTypeIds: [OCULAR_IMPROVED],
          name: null,
        },
      ],
      lastCloneJumpDate: '2026-09-18T12:00:00Z',
    },
  }),
  wallet: envelope({ balance: WALLET }),
  journal: envelope({
    journal: {
      windowStart: '2026-08-28T12:00:00.000Z',
      inflow: 100,
      outflow: 40,
      series: [{ t: 1, balance: 60 }],
      recent: [{ id: 9, date: '2026-09-26T00:00:00Z', refType: 'bounty_prizes', amount: 100, balance: 60, description: 'b' }],
    },
  }),
  structures: envelope({ names: { [ANCHORAGE]: { kind: 'named', name: 'Sobaseki - Driftwood Anchorage' } } }),
  orders: envelope({
    orders: {
      open: [
        { typeId: TENGU, volumeRemain: 2, isBuyOrder: false, escrow: 0 },
        { typeId: TRITANIUM, volumeRemain: 500, isBuyOrder: true, escrow: BUY_ESCROW },
      ],
    },
  }),
};

const group = (id: number, categoryId: number, name: string) => ({
  id, categoryId, name, useBasePrice: false, anchored: false, anchorable: false, fittableNonSingleton: false, published: true,
});
const attribute = (id: number, name: string) => ({ id, name, published: true, stackable: true, highIsGood: true });

async function seedSde() {
  await harness.db.insert(eveGroups).values([
    group(257, 16, 'Spaceship Command'),
    group(963, 6, 'Strategic Cruiser'),
    group(300, 20, 'Cyberimplant'),
    group(18, 4, 'Mineral'),
    group(1875, 5, 'PLEX'),
    group(105, 9, 'Frigate Blueprint'),
    group(1950, 91, 'Ship SKINs'),
  ]);
  await harness.db.insert(eveTypes).values([
    { id: TENGU, groupId: 963, name: 'Tengu', published: true, marketGroupId: 1139 },
    { id: OCULAR_IMPROVED, groupId: 300, name: 'Ocular Filter - Improved', published: true, marketGroupId: 1000 },
    { id: CALDARI_CRUISER_SKILLBOOK, groupId: 257, name: 'Caldari Cruiser', published: true, marketGroupId: 377 },
    { id: 3327, groupId: 257, name: 'Spaceship Command', published: true },
    { id: TRITANIUM, groupId: 18, name: 'Tritanium', published: true, marketGroupId: 1857 },
    { id: PYERITE, groupId: 18, name: 'Pyerite', published: true, marketGroupId: 1857 },
    { id: PLEX, groupId: 1875, name: 'PLEX', published: true, marketGroupId: 1923 },
    { id: RIFTER_BLUEPRINT, groupId: 105, name: 'Rifter Blueprint', published: true, marketGroupId: 1361 },
    { id: TENGU_SKIN, groupId: 1950, name: 'Tengu Exoplanets Hunter SKIN', published: true, marketGroupId: 2370 },
    { id: ISHTAR, groupId: 963, name: 'Ishtar', published: true, marketGroupId: 1139 },
    { id: CARACAL, groupId: 963, name: 'Caracal', published: true, marketGroupId: 75 },
  ]);
  await harness.db.insert(dgmAttributeTypes).values([
    attribute(331, 'implantness'),
    attribute(178, 'perceptionBonus'),
    attribute(275, 'skillTimeConstant'),
  ]);
  await harness.db.insert(typeDogma).values([
    { typeId: OCULAR_IMPROVED, attributes: { 331: 1, 178: 5 } },
    { typeId: 3334, attributes: { 275: 5 } },
    { typeId: 3327, attributes: { 275: 1 } },
  ]);
  await harness.db.insert(eveSolarSystems).values([
    { id: JITA, constellationId: 1, regionId: 1, name: 'Jita', securityStatus: 0.945913 },
    { id: AMARR, constellationId: 1, regionId: 1, name: 'Amarr', securityStatus: 0.949 },
  ]);
  await harness.db.insert(eveNpcStations).values([
    {
      id: JITA_4_4, solarSystemId: JITA, operationId: 14, typeId: 52678, ownerId: CALDARI_NAVY,
      name: 'Jita IV - Moon 4 - Caldari Navy Assembly Plant',
      manufacturingCapable: true, researchCapable: true, industryCapable: true,
    },
    {
      id: AMARR_ORIS, solarSystemId: AMARR, operationId: 32, typeId: 1932, ownerId: 1000086, name: null,
      manufacturingCapable: false, researchCapable: false, industryCapable: false,
    },
  ]);
}

async function seedRoster() {
  await seedUser(harness.db, USER_ID);
  await seedCharacter(harness.db, AUREL, {
    name: 'Aurel Vantesse', portraitUrl: 'https://p/1', corporationId: CALDARI_NAVY, allianceId: ALLIANCE,
  });
  await seedCharacter(harness.db, BRAM, { name: 'Bram Oskarsen', portraitUrl: 'https://p/2' });
  await seedCharacter(harness.db, ILYANA, { name: 'Ilyana Mirek', portraitUrl: 'https://p/3', corporationId: 1000086 });
  await seedEveAccount(harness.db, { id: 'a1', characterId: AUREL, userId: USER_ID }, {
    refreshToken: 'rt', scope: EVE_SCOPES.join(' '), createdAt: new Date('2026-07-01T00:00:00Z'),
  });
  await seedEveAccount(harness.db, { id: 'a2', characterId: BRAM, userId: USER_ID }, {
    refreshToken: null, scope: EVE_SCOPES.join(' '), createdAt: new Date('2026-07-02T00:00:00Z'),
  });
  await seedEveAccount(harness.db, { id: 'a3', characterId: ILYANA, userId: USER_ID }, {
    refreshToken: 'rt', scope: 'publicData', createdAt: new Date('2026-07-03T00:00:00Z'),
  });
}

function priceRow(typeId: number, pct5: number) {
  return {
    typeId,
    bestBuy: pct5,
    bestSell: pct5,
    pct5Buy: pct5,
    pct5Sell: pct5,
    updatedAt: new Date(STAMP),
    staleAfter: new Date('2026-09-28T00:00:00Z'),
    source: 'esi' as const,
  };
}

async function seedWealth() {
  const hangar = (typeId: number, quantity: number, locationFlag = 'Hangar') => ({
    ownerType: 'character' as const, ownerId: AUREL, typeId, quantity, locationId: JITA_4_4, locationFlag, locationType: 'station',
  });
  await harness.db.insert(ownedAssets).values([
    hangar(TRITANIUM, 1_000_000),
    hangar(PYERITE, 500),
    hangar(TENGU, 1),
    hangar(PLEX, 10),
    hangar(RIFTER_BLUEPRINT, 1),
    hangar(TENGU_SKIN, 1),
    hangar(CALDARI_CRUISER_SKILLBOOK, 1, 'Skill'),
    hangar(ISHTAR, 1),
    hangar(CARACAL, 1),
  ]);
  await harness.db.insert(ownedAssetSyncs).values({
    ownerType: 'character', ownerId: AUREL, lastRefreshedAt: new Date(STAMP), pageEtags: [],
  });
  await harness.db.insert(marketPrices).values([
    { ...priceRow(TRITANIUM, 4), pct5Buy: 3.95, pct5Sell: 4.05 },
    { ...priceRow(TENGU, 228_000_000), pct5Buy: 227_900_000, pct5Sell: 228_100_000 },
    priceRow(OCULAR_IMPROVED, 90_000_000),
    priceRow(PLEX, 1),
    priceRow(RIFTER_BLUEPRINT, 2_000_000),
    priceRow(TENGU_SKIN, 500_000_000),
    priceRow(CALDARI_CRUISER_SKILLBOOK, 1_000_000),
    { ...priceRow(ISHTAR, 139_095_000), bestBuy: 3_300_000, pct5Buy: 3_275_400, pct5Sell: 139_095_000 },
    { ...priceRow(CARACAL, 12_000_000), bestBuy: 500_000, pct5Buy: 490_497, pct5Sell: 12_000_000 },
  ]);
  await harness.db.insert(adjustedPrices).values([
    { typeId: TRITANIUM, adjustedPrice: 3.07, averagePrice: 3.5, updatedAt: new Date(STAMP) },
    { typeId: TENGU, adjustedPrice: 149_000_000, averagePrice: 224_000_000, updatedAt: new Date(STAMP) },
    { typeId: OCULAR_IMPROVED, adjustedPrice: 78_000_000, averagePrice: 97_000_000, updatedAt: new Date(STAMP) },
    { typeId: PLEX, adjustedPrice: 0, averagePrice: 4_690_000, updatedAt: new Date(STAMP) },
    { typeId: RIFTER_BLUEPRINT, adjustedPrice: 0, averagePrice: 2_900_000, updatedAt: new Date(STAMP) },
    { typeId: ISHTAR, adjustedPrice: 100_000_000, averagePrice: 138_145_641.51, updatedAt: new Date(STAMP) },
  ]);
  await harness.db.insert(netWorthDays).values([
    { userId: USER_ID, day: '2026-09-25', netWorth: 100, liquidIsk: 50, pilotsIncluded: 1, pilotsTotal: 3, pilots: { [AUREL]: { netWorth: 100, liquidIsk: 50 } }, recordedAt: new Date(STAMP) },
    { userId: USER_ID, day: '2026-09-20', netWorth: 90, liquidIsk: 40, pilotsIncluded: 1, pilotsTotal: 3, pilots: { [AUREL]: { netWorth: 90, liquidIsk: 40 } }, recordedAt: new Date(STAMP) },
  ]);
}

async function seedDatasets() {
  await seedWealth();
  await harness.db.insert(characterSheets).values({
    characterId: AUREL, sections: AUREL_SHEET, lastRefreshedAt: new Date(STAMP),
  });
  await harness.db.insert(characterSkills).values({
    characterId: AUREL,
    totalSp: 41_512_880,
    unallocatedSp: 405_000,
    queue: [{ skill_id: 3334, queue_position: 0, finished_level: 5 }],
    skillLevels: { '3334': 5, '3327': 5, '3387': 4 },
  });
  await harness.db.insert(characterSkillSyncs).values({
    characterId: AUREL, lastRefreshedAt: new Date(STAMP), queueEtag: null, skillsEtag: null,
  });
  const jobs = [
    { job_id: 1, activity_id: 1, blueprint_type_id: 1002, runs: 1, status: 'active', start_date: '2026-09-27T00:00:00Z', end_date: '2099-01-01T00:00:00Z' },
    { job_id: 2, activity_id: 1, blueprint_type_id: 1002, runs: 1, status: 'active', start_date: '2026-09-26T00:00:00Z', end_date: '2026-09-27T01:00:00Z' },
  ];
  await harness.sql`
    INSERT INTO character_industry_jobs (character_id, jobs) VALUES (${AUREL}, ${JSON.stringify(jobs)}::jsonb)
  `;
  await harness.sql`
    INSERT INTO character_industry_job_syncs (character_id, last_refreshed_at, jobs_etag)
    VALUES (${AUREL}, ${STAMP}::timestamptz, NULL)
  `;
}

type Board = Awaited<ReturnType<typeof getBoardForUserOnView>>;

/** Runs every after() callback, including those registered while earlier ones run. */
async function drainAfter(): Promise<void> {
  for (let i = 0; i < mocks.after.mock.calls.length; i += 1) {
    await (mocks.after.mock.calls[i]![0] as () => unknown)();
  }
}

function pilotAt(board: Board, index: number): Board['characters'][number] {
  const pilot = board.characters[index];
  if (pilot === undefined) throw new Error(`expected a pilot at index ${index}`);
  return pilot;
}

describe.skipIf(!harness.reachable)('getBoardForUserOnView assembles the board from Neon', () => {
  beforeAll(async () => {
    mocks.resolveEntityNames.mockImplementation(async (ids: number[]) =>
      Object.fromEntries(ids.flatMap((id) => (ENTITY_NAMES[id] ? [[String(id), ENTITY_NAMES[id]]] : []))),
    );
    await seedSde();
    await seedRoster();
    await seedDatasets();
  });

  it('returns a contract-valid board with no scope strings and one write-behind', async () => {
    mocks.after.mockClear();
    const board = await getBoardForUserOnView(USER_ID);

    expect(boardResponseSchema.parse(board)).toEqual(board);
    expect(JSON.stringify(board)).not.toContain('esi-');
    expect(board.characters.map((c) => c.characterId)).toEqual([AUREL, BRAM, ILYANA]);
    expect(mocks.after).toHaveBeenCalledTimes(1);
    expect(mocks.resolveEntityNames).toHaveBeenCalledWith([CALDARI_NAVY, 1000086, ALLIANCE], { interactive: true });
    expect(mocks.resolveEntityNames).toHaveBeenCalledWith([AMARR_ORIS], { interactive: true });
  });

  it('streams the same board and identifies due work without starting it during render', async () => {
    const metrics: BoardMetrics = {};
    mocks.after.mockClear();
    const board = await getBoardFirstDraw(USER_ID, metrics);
    expect(boardResponseSchema.parse(board)).toEqual(board);
    expect(metrics.dueDatasets?.length).toBeGreaterThan(0);
    expect(mocks.after).not.toHaveBeenCalled();
  });

  it('starts overdue work with just roster and expiry reads when the sheet is already due', async () => {
    const expiry = vi.spyOn(store, 'storedExpiries').mockImplementationOnce(async (keys) => keys.map(() => null));
    const sheets = vi.spyOn(sheetQueries, 'getCharacterSheets');
    const skills = vi.spyOn(skillQueries, 'getSkillRowsForCharacters');
    const history = vi.spyOn(netWorthQueries, 'getNetWorthHistory');
    mocks.resolveEntityNames.mockClear();
    mocks.after.mockClear();
    mocks.refreshSheets.mockClear();
    try {
      const metrics: BoardMetrics = {};
      await expect(getBoardFreshnessOnView(USER_ID, metrics)).resolves.toBe(true);
      expect(metrics.dueDatasets).toContain('sheet');
      expect(expiry).toHaveBeenCalledOnce();
      for (const read of [sheets, skills, history, mocks.resolveEntityNames]) expect(read).not.toHaveBeenCalled();
      expect(mocks.after).toHaveBeenCalledOnce();
      expect(mocks.refreshSheets).not.toHaveBeenCalled();
      await drainAfter();
      expect(mocks.refreshSheets).toHaveBeenCalledExactlyOnceWith(USER_ID);
    } finally {
      for (const spy of [expiry, sheets, skills, history]) spy.mockRestore();
    }
  });

  it('still schedules expired skills when the optional sheet lookup fails', async () => {
    const expiry = vi.spyOn(store, 'storedExpiries').mockImplementationOnce(async (keys) =>
      keys.map((key) => key.route === '/characters/{character_id}/skills/' ? null : Date.now() + 60_000));
    const sheets = vi.spyOn(sheetQueries, 'getCharacterSheets').mockRejectedValueOnce(new Error('sheet unavailable'));
    mocks.after.mockClear();
    try {
      const metrics: BoardMetrics = {};
      await expect(getBoardFreshnessOnView(USER_ID, metrics)).resolves.toBe(true);
      expect(sheets).toHaveBeenCalledOnce();
      expect(metrics.dueDatasets).toEqual(['skills']);
      expect(mocks.after).toHaveBeenCalledOnce();
    } finally {
      sheets.mockRestore();
      expiry.mockRestore();
    }
  });

  it('does no background work for fresh keys and schedules just the expired dataset', async () => {
    const expiry = vi.spyOn(store, 'storedExpiries');
    try {
      for (const stale of [false, true]) {
        mocks.after.mockClear();
        const metrics = {};
        expiry.mockImplementationOnce(async (keys) => keys.map((key) =>
          stale && key.route === '/characters/{character_id}/skills/' ? null : Date.now() + 60_000));
        const board = await getBoardForUserOnView(USER_ID, metrics);
        expect(board.refreshing).toBe(stale);
        expect(mocks.after).toHaveBeenCalledTimes(stale ? 1 : 0);
        expect(metrics).toMatchObject({
          dueDatasets: stale ? ['skills'] : [],
          historyMs: expect.any(Number),
          freshnessMs: expect.any(Number),
        });
      }
    } finally {
      expiry.mockRestore();
    }
  });

  it('starts names before skills settle without reading asset rows or sync states', async () => {
    const assets = vi.spyOn(assetQueries, 'listCharacterAssetRows');
    const states = vi.spyOn(assetQueries, 'listCharacterAssetSyncStates');
    const gate = Promise.withResolvers<void>();
    const skills = vi.spyOn(skillQueries, 'getSkillRowsForCharacters').mockImplementationOnce(async () => {
      await gate.promise;
      return new Map();
    });
    mocks.resolveEntityNames.mockClear();
    const board = getBoardForUserOnView(USER_ID);
    try {
      try {
        await vi.waitFor(() => expect(mocks.resolveEntityNames).toHaveBeenCalled());
      } finally {
        gate.resolve();
        await board;
      }
      expect(skills).toHaveBeenCalledOnce();
      expect(assets).not.toHaveBeenCalled();
      expect(states).not.toHaveBeenCalled();
    } finally {
      skills.mockRestore();
      assets.mockRestore();
      states.mockRestore();
    }
  });

  it('reads the stored datasets in as many queries for three pilots as for one', async () => {
    let queries = 0;
    setDependencyTimingSink((kind) => { if (kind === 'neon') queries += 1; });
    try {
      const ids = (await listLinkedCharacters(USER_ID)).map((character) => character.characterId);
      for (const linked of [ids.slice(0, 1), ids]) {
        queries = 0;
        await Promise.all([
          sheetQueries.getCharacterSheets(linked), skillQueries.getSkillRowsForCharacters(linked),
          getJobsForCharacters(linked),
        ]);
        expect(queries).toBe(3);
      }
    } finally {
      setDependencyTimingSink(() => {});
    }
  });

  it('starts no dataset refresh while ESI is paused, only the status check', async () => {
    const expiry = vi.spyOn(store, 'storedExpiries').mockImplementation(async (keys) => keys.map(() => null));
    mocks.after.mockClear();
    await setEsiPause(60);
    try {
      const metrics = {};
      const board = await getBoardForUserOnView(USER_ID, metrics);
      expect(boardResponseSchema.parse(board)).toEqual(board);
      expect(board.refreshing).toBe('paused');
      expect(metrics).toMatchObject({ dueDatasets: [] });
      expect(mocks.after).toHaveBeenCalledTimes(1);
      mocks.after.mockClear();
      const check: BoardMetrics = {};
      await expect(getBoardFreshnessOnView(USER_ID, check)).resolves.toBe('paused');
      expect(check.dueDatasets).toEqual([]);
      expect(mocks.after).toHaveBeenCalledOnce();
    } finally {
      await setEsiPause(null);
      expiry.mockRestore();
    }
  });

  it('names every section of a fully synced character from the SDE, the sheet and the names resolver', async () => {
    const aurel = pilotAt(await getBoardForUserOnView(USER_ID), 0);
    const jita = { id: JITA, name: 'Jita', security: 0.945913, secClass: 'high' };
    const amarr = { id: AMARR, name: 'Amarr', security: 0.949, secClass: 'high' };

    expect(aurel).toMatchObject({
      name: 'Aurel Vantesse',
      portraitUrl: 'https://p/1',
      corporation: { id: CALDARI_NAVY, name: 'Caldari Navy' },
      alliance: { id: ALLIANCE, name: 'Halcyon Drift' },
      gaps: [],
    });
    expect(aurel.profile).toEqual({
      state: 'ready', refreshedAt: STAMP_MS, data: { birthday: '2014-03-11T09:42:00Z', securityStatus: 2.31 },
    });
    expect(aurel.status).toEqual({
      state: 'ready',
      refreshedAt: STAMP_MS,
      data: {
        online: true,
        lastLogin: '2026-09-27T09:00:00Z',
        system: jita,
        dock: { kind: 'station', id: JITA_4_4, name: 'Jita IV - Moon 4 - Caldari Navy Assembly Plant', system: jita },
        ship: { typeId: TENGU, typeName: 'Tengu', name: 'Quiet Ledger' },
      },
    });
    expect(aurel.attributes).toMatchObject({
      data: {
        values: [
          { key: 'intelligence', base: 27, implant: 0 },
          { key: 'memory', base: 21, implant: 0 },
          { key: 'perception', base: 12, implant: 5 },
          { key: 'willpower', base: 17, implant: 0 },
          { key: 'charisma', base: 17, implant: 0 },
        ],
        nextRemapDate: '2027-03-11T00:00:00Z',
      },
    });
    expect(aurel.implants).toEqual({
      state: 'ready',
      refreshedAt: STAMP_MS,
      data: { implants: [{ typeId: OCULAR_IMPROVED, name: 'Ocular Filter - Improved', slot: 1 }] },
    });
    expect(aurel.clones).toEqual({
      state: 'ready',
      refreshedAt: STAMP_MS,
      data: {
        home: { kind: 'station', id: AMARR_ORIS, name: 'Amarr VIII (Oris) - Emperor Family Academy', system: amarr },
        lastJumpDate: '2026-09-18T12:00:00Z',
        jumpClones: [
          {
            id: 7,
            name: null,
            location: { kind: 'structure', id: ANCHORAGE, name: 'Sobaseki - Driftwood Anchorage', system: null },
            implantCount: 1,
          },
        ],
      },
    });
    expect(aurel.wallet).toEqual({ state: 'ready', refreshedAt: STAMP_MS, data: { balance: WALLET } });
    expect(aurel.journal).toMatchObject({
      data: { recent: [{ id: 9, refLabel: 'Bounties', amount: 100, description: 'b' }] },
    });
    expect(aurel.skills).toEqual({
      state: 'ready',
      refreshedAt: STAMP_MS,
      data: {
        totalSp: 41_512_880,
        unallocatedSp: 405_000,
        queue: [{ skill_id: 3334, queue_position: 0, finished_level: 5 }],
        levels: { '3334': 5, '3327': 5, '3387': 4 },
        known: 3,
        atV: 2,
      },
    });
    expect(aurel.industry).toEqual({
      state: 'ready',
      refreshedAt: STAMP_MS,
      data: { active: 1, ready: 1, slots: { used: 2, max: 7 } },
    });
  });

  it('derives reconnect states from token and scope health', async () => {
    const board = await getBoardForUserOnView(USER_ID);
    const bram = pilotAt(board, 1);
    const ilyana = pilotAt(board, 2);
    expect(bram.gaps).toEqual([...BOARD_GAPS]);
    expect(bram.corporation).toBeNull();
    expect(bram.skills).toEqual({ state: 'reconnect' });
    expect(bram.wallet).toEqual({ state: 'reconnect' });

    expect(ilyana.gaps).toEqual(expect.arrayContaining(['skills', 'location', 'industry']));
    expect(ilyana.corporation).toEqual({ id: 1000086, name: null });
    expect(ilyana.profile).toEqual({ state: 'pending' });
    expect(ilyana.skills).toEqual({ state: 'reconnect' });
    expect(ilyana.status).toEqual({ state: 'reconnect' });
  });

  it("serves each pilot's latest recorded day without valuing on view, then records the day from stored prices only, flooring junk bids, excluding blueprints, SKINs and skillbooks, and seeding price rows for unpriced marketable types", async () => {
    const ownRows = () => harness.db.select().from(netWorthDays).where(eq(netWorthDays.userId, USER_ID)).orderBy(netWorthDays.day);
    const board = await getBoardForUserOnView(USER_ID);
    const aurel = pilotAt(board, 0);
    const bram = pilotAt(board, 1);
    const ilyana = pilotAt(board, 2);

    expect(aurel.netWorth).toEqual({
      state: 'ready',
      refreshedAt: Date.parse('2026-09-25T00:00:00Z'),
      data: { total: 100, liquid: 50 },
    });
    expect(bram.netWorth).toEqual({ state: 'reconnect' });
    expect(ilyana.netWorth).toEqual({ state: 'reconnect' });
    expect(board.history).toEqual([
      { day: '2026-09-20', netWorth: 90, liquidIsk: 40, included: 1, total: 3, pilots: { [AUREL]: { netWorth: 90, liquidIsk: 40 } } },
      { day: '2026-09-25', netWorth: 100, liquidIsk: 50, included: 1, total: 3, pilots: { [AUREL]: { netWorth: 100, liquidIsk: 50 } } },
    ]);
    expect(await ownRows()).toHaveLength(2);

    mocks.resolveEntityNames.mockClear();
    await recordNetWorthSnapshot(USER_ID, new Date(STAMP));
    expect(mocks.resolveEntityNames).not.toHaveBeenCalled();

    const rows = await ownRows();
    expect(rows.map((row) => row.day)).toEqual(['2026-09-20', '2026-09-25', '2026-09-27']);
    expect(rows[2]).toEqual({
      userId: USER_ID,
      day: '2026-09-27',
      netWorth: NET_WORTH,
      liquidIsk: WALLET,
      pilotsIncluded: 1,
      pilotsTotal: 3,
      pilots: { [AUREL]: { netWorth: NET_WORTH, liquidIsk: WALLET } },
      recordedAt: new Date(STAMP),
    });

    const [pyerite] = await harness.db.select().from(marketPrices).where(eq(marketPrices.typeId, PYERITE));
    expect(pyerite).toMatchObject({ typeId: PYERITE, pct5Buy: null, pct5Sell: null, staleAfter: new Date(0), source: 'esi' });
    const recorded = await getBoardForUserOnView(USER_ID);
    expect(recorded.history).toHaveLength(3);
    expect(pilotAt(recorded, 0).netWorth).toMatchObject({ data: { total: NET_WORTH, liquid: WALLET } });
  });

  it('still schedules the due refresh when a name read fails after planning', async () => {
    const expiry = vi.spyOn(store, 'storedExpiries').mockImplementationOnce(async (keys) => keys.map((key) =>
      key.route === '/characters/{character_id}/skills/' ? null : Date.now() + 60_000));
    mocks.resolveEntityNames.mockRejectedValueOnce(new Error('names outage'));
    mocks.after.mockClear();
    try {
      await expect(getBoardForUserOnView(USER_ID)).rejects.toThrow('names outage');
      await drainAfter();
      expect(mocks.after).toHaveBeenCalledTimes(2);
    } finally {
      expiry.mockRestore();
    }
  });

  it('registers due work before a failed history read fails the board', async () => {
    const expiry = vi.spyOn(store, 'storedExpiries').mockImplementationOnce(async (keys) => keys.map((key) =>
      key.route.includes('/assets/') ? null : Date.now() + 60_000));
    const history = vi.spyOn(netWorthQueries, 'getNetWorthHistory').mockRejectedValueOnce(new Error('history outage'));
    mocks.after.mockClear();
    try {
      await expect(getBoardForUserOnView(USER_ID)).rejects.toThrow('history outage');
      expect(mocks.after).toHaveBeenCalled();
      await drainAfter();
      expect(mocks.after).toHaveBeenCalledTimes(2);
    } finally {
      expiry.mockRestore();
      history.mockRestore();
    }
  });

  it('fails a broken rows read at once while the refresh plan is still pending', async () => {
    const expiry = vi.spyOn(store, 'storedExpiries').mockImplementationOnce(() => new Promise(() => {}));
    const sheets = vi.spyOn(sheetQueries, 'getCharacterSheets').mockRejectedValueOnce(new Error('rows outage'));
    mocks.after.mockClear();
    try {
      await expect(getBoardForUserOnView(USER_ID)).rejects.toThrow('rows outage');
      expect(mocks.after).toHaveBeenCalledTimes(1);
    } finally {
      expiry.mockRestore();
      sheets.mockRestore();
    }
  });

  it('falls back to refreshing every dataset when the refresh plan cannot be read', async () => {
    const expiry = vi.spyOn(store, 'storedExpiries').mockRejectedValueOnce(new Error('expiry read failed'));
    mocks.refreshSheets.mockClear();
    mocks.after.mockClear();
    try {
      await expect(getBoardForUserOnView(USER_ID)).rejects.toThrow('expiry read failed');
      expect(mocks.after).toHaveBeenCalled();
      await drainAfter();
      expect(mocks.refreshSheets).toHaveBeenCalled();
    } finally {
      expiry.mockRestore();
    }
  });

  it('keeps the due refresh when the structure check fails on a malformed sheet while history loads', async () => {
    const expiry = vi.spyOn(store, 'storedExpiries').mockImplementationOnce(async (keys) => keys.map((key) =>
      key.route === '/characters/{character_id}/skills/' ? null : Date.now() + 60_000));
    const structures = vi.spyOn(sheetRefresh, 'structuresDue').mockImplementation(() => {
      throw new TypeError('malformed structures section');
    });
    const history = vi.spyOn(netWorthQueries, 'getNetWorthHistory').mockImplementationOnce(
      () => new Promise((resolve) => setTimeout(() => resolve([]), 50)));
    mocks.after.mockClear();
    const metrics: BoardMetrics = {};
    try {
      await expect(getBoardForUserOnView(USER_ID, metrics)).resolves.toMatchObject({ refreshing: true });
      expect(structures).toHaveBeenCalled();
      expect(metrics.dueDatasets).toEqual(['skills']);
      expect(mocks.after).toHaveBeenCalledTimes(1);
    } finally {
      expiry.mockRestore();
      structures.mockRestore();
      history.mockRestore();
    }
  });

  it('stays idle while a fresh personal refusal stands in for the assets answer', async () => {
    const userId = 'refusal-user';
    const characterId = 90000401;
    await seedUser(harness.db, userId);
    await seedCharacter(harness.db, characterId);
    await seedEveAccount(harness.db, { id: userId, characterId, userId }, { refreshToken: 'rt', scope: EVE_SCOPES.join(' ') });
    const assets = ownedAssetsKey({ ownerType: 'character', ownerId: characterId });
    const readExpiries = store.storedExpiries;
    const expiry = vi.spyOn(store, 'storedExpiries').mockImplementation(async (keys) => {
      const stored = await readExpiries(keys);
      return keys.map((key, i) => (key.route === assets.route ? (stored[i] ?? null) : Date.now() + 60_000));
    });
    try {
      for (const refused of [false, true]) {
        if (refused) await store.recordRefusalFor(userId, [assets], Date.now() + 60_000);
        mocks.after.mockClear();
        const metrics: BoardMetrics = {};
        const board = await getBoardForUserOnView(userId, metrics);
        expect(board.refreshing).toBe(!refused);
        expect(metrics.dueDatasets).toEqual(refused ? [] : ['assets']);
        expect(mocks.after).toHaveBeenCalledTimes(refused ? 0 : 1);
        expect(await store.isDueFor(userId, [assets])).toBe(!refused);
      }
    } finally {
      expiry.mockRestore();
    }
  });

  async function expectPausedStructurePass(userId: string) {
    await setEsiPause(60);
    mocks.after.mockClear();
    try {
      const check: BoardMetrics = {};
      await expect(getBoardFreshnessOnView(userId, check)).resolves.toBe('paused');
      expect(check.dueDatasets).toEqual([]);
      expect(mocks.after).toHaveBeenCalledOnce();
      await expect(getBoardForUserOnView(userId)).resolves.toMatchObject({ refreshing: 'paused' });
    } finally {
      await setEsiPause(null);
    }
  }

  it.each([
    { label: 'a structure it never resolved', characterId: 90000301, names: null, stampedAt: STAMP, due: true },
    { label: 'a hidden name past its retry time', characterId: 90000302, names: { [ANCHORAGE]: { kind: 'hidden' as const } }, stampedAt: STAMP, due: true },
    { label: 'a hidden name inside its retry time', characterId: 90000303, names: { [ANCHORAGE]: { kind: 'hidden' as const } }, stampedAt: null, due: false },
  ])('schedules the sheet for $label while every stored answer is fresh, without reporting refreshing', async ({ characterId, names, stampedAt, due }) => {
    const userId = `structures-user-${characterId}`;
    await seedUser(harness.db, userId);
    await seedCharacter(harness.db, characterId);
    await seedEveAccount(harness.db, { id: userId, characterId, userId }, { refreshToken: 'rt', scope: EVE_SCOPES.join(' ') });
    const sections: SheetSections = {
      status: envelope({
        location: { solarSystemId: JITA, stationId: null, structureId: ANCHORAGE },
        ship: { shipTypeId: TENGU, shipItemId: 2, shipName: 'Far Ledger' },
        online: { online: false, lastLogin: null, lastLogout: null },
      }),
      ...(names === null ? {} : { structures: { data: { names }, refreshedAt: stampedAt ?? new Date().toISOString() } }),
    };
    await harness.db.insert(characterSheets).values({ characterId, sections, lastRefreshedAt: new Date(STAMP) });
    const expiry = vi.spyOn(store, 'storedExpiries').mockImplementation(async (keys) => keys.map(() => Date.now() + 60_000));
    mocks.after.mockClear();
    mocks.refreshSheets.mockClear();
    try {
      const metrics: BoardMetrics = {};
      const board = await getBoardForUserOnView(userId, metrics);
      expect(board.refreshing).toBe(false);
      const expected = due ? ['sheet'] : [];
      expect(metrics.dueDatasets).toEqual(expected);
      expect(mocks.after).toHaveBeenCalledTimes(expected.length);
      if (due) await (mocks.after.mock.lastCall?.[0] as () => Promise<unknown>)();
      expect(mocks.refreshSheets).toHaveBeenCalledTimes(expected.length);
      mocks.after.mockClear();
      const check: BoardMetrics = {};
      await expect(getBoardFreshnessOnView(userId, check)).resolves.toBe(false);
      expect(check.dueDatasets).toEqual(metrics.dueDatasets);
      expect(mocks.after).toHaveBeenCalledTimes(expected.length);
      if (due) await expectPausedStructurePass(userId);
    } finally {
      expiry.mockRestore();
    }
  });

  it('returns an empty roster for a user with no linked characters', async () => {
    await expect(getBoardForUserOnView('nobody')).resolves.toMatchObject({ characters: [], history: [] });
  });

  it.each([false, true])('refreshes through after without recording, and the snapshot reads what the refresh wrote (first view: %s)', async (firstView) => {
    const userId = `refresh-user-${firstView}`;
    const characterId = firstView ? 90000201 : 90000202;
    await seedUser(harness.db, userId);
    await seedCharacter(harness.db, characterId);
    await seedEveAccount(harness.db, { id: userId, characterId, userId }, {
      refreshToken: 'rt', scope: EVE_SCOPES.join(' '),
    });
    await harness.db.insert(ownedAssetSyncs).values({ ownerType: 'character', ownerId: characterId, lastRefreshedAt: new Date(STAMP) });
    if (!firstView) await commitWithWrite([], sheetQueries.mergeSheetSection(characterId, 'wallet', {
      data: { balance: 100 }, refreshedAt: STAMP,
    }));
    mocks.refreshSheets.mockImplementationOnce(async () => {
      await commitWithWrite([], sheetQueries.mergeSheetSection(characterId, 'wallet', {
        data: { balance: 750 }, refreshedAt: STAMP,
      }));
    });
    const before = await getBoardForUserOnView(userId);
    expect(before.characters[0]?.wallet).toMatchObject(firstView ? { state: 'pending' } : { data: { balance: 100 } });
    const callback = mocks.after.mock.lastCall?.[0] as () => Promise<void>;
    await callback();
    expect(await harness.db.select().from(netWorthDays).where(eq(netWorthDays.userId, userId))).toEqual([]);
    await recordNetWorthSnapshot(userId);
    const [row] = await harness.db.select().from(netWorthDays).where(eq(netWorthDays.userId, userId));
    expect(row).toMatchObject({ day: new Date().toISOString().slice(0, 10), liquidIsk: 750, netWorth: 750 });
    expect(row?.pilots).toEqual({ [characterId]: { liquidIsk: 750, netWorth: 750 } });
  });
});
