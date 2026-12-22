import { beforeAll, describe, expect, it, vi } from 'vitest';
import { createDbTestHarness } from '@/db/__tests__/support/db-test-harness';
import { SDE_GENERATION, STRUCTURE_RIG_SIZE_ATTR } from './constants';
import { setSdeMetaValue } from './meta';
import {
  eveGroups,
  eveTypes,
  industryBlueprints,
  industryModifiers,
  industryTargetFilters,
  typeDogma,
} from './schema';
import { INV_683, MFG_681, RXN_46175 } from './__fixtures__/blueprint-activities';

vi.mock('next/cache', () => ({
  cacheLife: vi.fn(),
  cacheTag: vi.fn(),
}));

import {
  getBlueprintActivities,
  getIndustryTargetFilters,
  getIndustryTargetFilterSets,
  getProductionModifiers,
  getStructureRigs,
  getTypeNameRecord,
  readShipMassByType,
  withSdeSnapshot,
} from './queries';

const harness = await createDbTestHarness({
  schema: 'test_eve_activities',
  tables: [
    'eve_data_meta',
    'industry_blueprints',
    'eve_groups',
    'eve_types',
    'type_dogma',
    'industry_target_filters',
    'industry_modifiers',
  ],
  steerDbProxy: true,
});

describe.skipIf(!harness.reachable)('withSdeSnapshot', () => {
  it('retries a failed read if the generation changed', async () => {
    const read = vi.fn(async () => 'current').mockImplementationOnce(async () => {
      await setSdeMetaValue(harness.db, SDE_GENERATION, '1');
      throw new Error('Missing label during publication');
    });
    await expect(withSdeSnapshot(read)).resolves.toBe('current');
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('propagates the original error without retrying on a stable generation', async () => {
    const failure = new Error('Invalid SDE data');
    const read = vi.fn().mockRejectedValue(failure);
    await expect(withSdeSnapshot(read)).rejects.toBe(failure);
    expect(read).toHaveBeenCalledOnce();
  });

  it('rejects after three consecutive generation changes', async () => {
    await setSdeMetaValue(harness.db, SDE_GENERATION, '0');
    let reads = 0;
    await expect(withSdeSnapshot(async () => {
      await setSdeMetaValue(harness.db, SDE_GENERATION, String(++reads));
      return 'stale';
    })).rejects.toThrow('SDE generation changed');
    expect(reads).toBe(3);
  });
});

describe.skipIf(!harness.reachable)('getBlueprintActivities executes against Postgres', () => {
  beforeAll(async () => {
    await harness.db
      .insert(industryBlueprints)
      .values([
        { blueprintTypeId: 681, maxProductionLimit: 1, activities: MFG_681 },
        { blueprintTypeId: 683, maxProductionLimit: 1, activities: INV_683 },
        { blueprintTypeId: 46175, maxProductionLimit: 1, activities: RXN_46175 },
      ]);
    await harness.db.insert(eveTypes).values([
      {
        id: 670,
        groupId: 25,
        name: 'Capsule',
        mass: 32_000,
        published: true,
      },
      {
        id: 999_999,
        groupId: 25,
        name: 'Massless fixture',
        mass: null,
        published: false,
      },
    ]);
  });

  it('reads invention probability, datacores, and skills from the stored blob', async () => {
    const map = await getBlueprintActivities([681, 683, 46175]);
    expect(map.size).toBe(3);

    const inv = map.get(683)?.activities.find((a) => a.name === 'invention');
    expect(inv?.activityId).toBe(8);
    expect(inv?.time).toBe(63900);
    expect(inv?.products).toEqual([{ typeId: 39581, quantity: 1, probability: 0.3 }]);
    expect(inv?.materials).toEqual([
      { typeId: 20416, quantity: 2 },
      { typeId: 25887, quantity: 2 },
    ]);
    expect(inv?.skills).toEqual([
      { typeId: 11442, level: 1 },
      { typeId: 11454, level: 1 },
      { typeId: 21790, level: 1 },
    ]);
  });

  it('leaves probability absent on non-invention products', async () => {
    const map = await getBlueprintActivities([681, 683, 46175]);

    const rxn = map.get(46175)?.activities.find((a) => a.name === 'reaction');
    expect(rxn?.activityId).toBe(11);
    expect(rxn?.products[0]?.probability).toBeUndefined();

    const mfg681 = map.get(681)?.activities.find((a) => a.name === 'manufacturing');
    expect(mfg681?.products[0]?.probability).toBeUndefined();
    expect(map.get(681)?.activities.find((a) => a.name === 'invention')).toBeUndefined();
  });

  it('returns an empty map for no ids', async () => {
    expect((await getBlueprintActivities([])).size).toBe(0);
  });

  it('reads one seeded ship mass and preserves missing values', async () => {
    await expect(readShipMassByType(harness.db, 670)).resolves.toBe(32_000);
    await expect(readShipMassByType(harness.db, 999_999)).resolves.toBeNull();
    await expect(readShipMassByType(harness.db, 123_456)).resolves.toBeNull();
  });

  it('keys type names by decimal id for any iterable of ids, repeated or unknown', async () => {
    function* requested() {
      yield 670;
      yield 123_456;
      yield 999_999;
      yield 670;
    }
    await expect(getTypeNameRecord(requested())).resolves.toEqual({
      '670': 'Capsule',
      '999999': 'Massless fixture',
    });
    await expect(getTypeNameRecord(new Set<number>())).resolves.toEqual({});
  });
});

describe.skipIf(!harness.reachable)('industry bonus sources execute against Postgres', () => {
  const RAITARU = 35825;
  const EQUIPMENT_RIG = 43920;
  const REACTOR_RIG = 46486;
  const COPY_RIG = 43891;
  const COMBAT_RIG = 47360;
  const RETIRED_RIG = 43921;
  const UNSUPPORTED_RIG = 77777;
  const SHIP_FILTERS = [
    { id: 3, name: 'Ships', categoryIds: [6, 32], groupIds: [] },
    { id: 7, name: 'Medium T1 Ships', categoryIds: [], groupIds: [26, 4902] },
    { id: 8, name: 'Medium T2 Ships', categoryIds: [32], groupIds: [358, 4902] },
  ];
  const RIG_GROUP = 1816;

  const group = (id: number, categoryId: number, name: string) => ({
    id,
    categoryId,
    name,
    useBasePrice: false,
    anchored: false,
    anchorable: false,
    fittableNonSingleton: false,
    published: true,
  });
  const modifier = (
    sourceTypeId: number,
    activity: string,
    kind: string,
    attributeId: number,
    filterId: number | null,
    [factorHigh, factorLow, factorNull]: [number, number, number],
  ) => ({ sourceTypeId, activity, kind, attributeId, filterId, factorHigh, factorLow, factorNull });

  beforeAll(async () => {
    await harness.db.insert(industryTargetFilters).values([
      { id: 2, name: 'Equipment', categoryIds: [7, 20, 22], groupIds: [12, 340, 448, 649] },
      ...SHIP_FILTERS,
      { id: 18, name: 'Composite Reactions', categoryIds: [], groupIds: [428, 429, 4932] },
    ]);
    await harness.db.insert(eveGroups).values([
      group(26, 6, 'Cruiser'),
      group(358, 6, 'Heavy Assault Cruiser'),
      group(954, 32, 'Defensive Subsystem'),
      group(4902, 6, 'Expedition Command Ship'),
      group(1404, 65, 'Engineering Complex'),
      group(RIG_GROUP, 66, 'Structure Engineering Rig'),
    ]);
    await harness.db.insert(eveTypes).values([
      { id: RAITARU, groupId: 1404, name: 'Raitaru', published: true },
      { id: EQUIPMENT_RIG, groupId: RIG_GROUP, name: 'Standup M-Set Equipment Manufacturing Material Efficiency I', published: true },
      { id: REACTOR_RIG, groupId: RIG_GROUP, name: 'Standup M-Set Composite Reactor Material Efficiency I', published: true },
      { id: COPY_RIG, groupId: RIG_GROUP, name: 'Standup M-Set Blueprint Copy Accelerator I', published: true },
      { id: COMBAT_RIG, groupId: RIG_GROUP, name: 'Standup M-Set Missile Application I', published: true },
      { id: UNSUPPORTED_RIG, groupId: RIG_GROUP, name: 'Unsupported Production Rig', published: true },
      { id: RETIRED_RIG, groupId: RIG_GROUP, name: 'Retired Equipment Rig', published: false },
    ]);
    const rigDogma = (typeId: number, canFit: number) => ({
      typeId,
      attributes: { [STRUCTURE_RIG_SIZE_ATTR]: 2, 1298: canFit },
    });
    await harness.db.insert(typeDogma).values([
      { typeId: RAITARU, attributes: { [STRUCTURE_RIG_SIZE_ATTR]: 2 } },
      rigDogma(EQUIPMENT_RIG, 1404),
      rigDogma(REACTOR_RIG, 1406),
      rigDogma(COPY_RIG, 1404),
      rigDogma(COMBAT_RIG, 1657),
      rigDogma(RETIRED_RIG, 1404),
      rigDogma(UNSUPPORTED_RIG, 1404),
    ]);
    await harness.db.insert(industryModifiers).values([
      modifier(RAITARU, 'copying', 'time', 2602, null, [0.85, 0.85, 0.85]),
      modifier(RAITARU, 'manufacturing', 'cost', 2601, null, [0.97, 0.97, 0.97]),
      modifier(RAITARU, 'manufacturing', 'material', 2600, null, [0.99, 0.99, 0.99]),
      modifier(RAITARU, 'manufacturing', 'time', 2602, null, [0.85, 0.85, 0.85]),
      modifier(EQUIPMENT_RIG, 'manufacturing', 'material', 2538, 2, [0.98, 0.962, 0.958]),
      // A kind the planner does not model is left out rather than misread.
      modifier(EQUIPMENT_RIG, 'manufacturing', 'probability', 9999, 2, [1.1, 1.1, 1.1]),
      modifier(REACTOR_RIG, 'reaction', 'material', 2718, 18, [1, 0.98, 0.978]),
      modifier(COPY_RIG, 'copying', 'time', 2539, null, [0.8, 0.62, 0.58]),
      modifier(UNSUPPORTED_RIG, 'manufacturing', 'probability', 9999, 2, [1.1, 1.1, 1.1]),
      modifier(RETIRED_RIG, 'manufacturing', 'material', 2538, 2, [0.98, 0.962, 0.958]),
    ]);
  });

  it('reads every target filter with its category and group lists', async () => {
    await expect(getIndustryTargetFilters()).resolves.toEqual([
      { id: 2, name: 'Equipment', categoryIds: [7, 20, 22], groupIds: [12, 340, 448, 649] },
      ...SHIP_FILTERS,
      { id: 18, name: 'Composite Reactions', categoryIds: [], groupIds: [428, 429, 4932] },
    ]);
  });

  it('returns only attainable filter sets, including Odysseus overlap and deduping shared group matches', async () => {
    await expect(getIndustryTargetFilterSets()).resolves.toEqual([[3, 7], [3, 8], [], [3, 7, 8]]);
  });

  it('groups the manufacturing and reaction bonuses by source type, leaving other activities out', async () => {
    const map = await getProductionModifiers([RAITARU, EQUIPMENT_RIG, REACTOR_RIG, COPY_RIG, COMBAT_RIG]);
    expect(map).toEqual(
      new Map([
        [
          RAITARU,
          [
            { activity: 'manufacturing', kind: 'cost', filterId: null, factor: { high: 0.97, low: 0.97, null: 0.97 } },
            { activity: 'manufacturing', kind: 'material', filterId: null, factor: { high: 0.99, low: 0.99, null: 0.99 } },
            { activity: 'manufacturing', kind: 'time', filterId: null, factor: { high: 0.85, low: 0.85, null: 0.85 } },
          ],
        ],
        [EQUIPMENT_RIG, [{ activity: 'manufacturing', kind: 'material', filterId: 2, factor: { high: 0.98, low: 0.962, null: 0.958 } }]],
        [REACTOR_RIG, [{ activity: 'reaction', kind: 'material', filterId: 18, factor: { high: 1, low: 0.98, null: 0.978 } }]],
      ]),
    );
  });

  it('returns an empty map for no ids', async () => {
    expect((await getProductionModifiers([])).size).toBe(0);
  });

  it('lists only published structure rigs that carry a supported production bonus', async () => {
    await expect(getStructureRigs()).resolves.toEqual([
      { typeId: REACTOR_RIG, name: 'Standup M-Set Composite Reactor Material Efficiency I', canFitGroups: [1406], rigSize: 2 },
      { typeId: EQUIPMENT_RIG, name: 'Standup M-Set Equipment Manufacturing Material Efficiency I', canFitGroups: [1404], rigSize: 2 },
    ]);
  });
});
