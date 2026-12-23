import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createDbTestHarness } from '@/db/__tests__/support/db-test-harness';
import { systemDirectoryEndpoint } from './api-contract';
import { SDE_ASSET_IDENTITY, SDE_GENERATION, SDE_META_KEY_VERSION } from './constants';
import * as meta from './meta';
import {
  dgmAttributeTypes,
  eveCategories,
  eveConstellations,
  eveDataMeta,
  eveGroups,
  eveRegions,
  eveSolarSystems,
  eveSystemJumps,
  eveTypes,
  sdeUniverseAssets,
  typeDogma,
} from './schema';
import {
  ensureUniverseAssets,
  getAdjacencyGraph,
  getSystemDirectory,
  getSystemSearchIndex,
  getWormholeCodex,
  prepareUniverseAssets,
  readAdjacencyGraph,
  readSystemDirectory,
  readUniverseSnapshot,
  readWormholeCodex,
  UNIVERSE_FORMAT,
} from './universe-assets';

vi.mock('next/cache', () => ({ cacheLife: vi.fn(), cacheTag: vi.fn() }));

const harness = await createDbTestHarness({
  schema: 'test_universe_assets',
  tables: [
    'eve_categories',
    'eve_groups',
    'eve_types',
    'dgm_attribute_types',
    'type_dogma',
    'eve_regions',
    'eve_constellations',
    'eve_solar_systems',
    'eve_system_jumps',
    'eve_data_meta',
    'sde_universe_assets',
  ],
  steerDbProxy: true,
  resetBetweenTests: 'truncate',
});

beforeEach(async () => {
  if (!harness.reachable) return;
  await harness.db.insert(eveDataMeta).values({
    key: 'sde_version',
    value: '3444265',
  });
  await harness.db.insert(eveCategories).values({
    id: 1,
    name: 'Entity',
    published: true,
  });
  await harness.db.insert(eveGroups).values({
    id: 988,
    categoryId: 1,
    name: 'Wormhole',
    useBasePrice: false,
    anchored: false,
    anchorable: false,
    fittableNonSingleton: false,
    published: true,
  });
  await harness.db.insert(eveGroups).values({
    id: 920,
    categoryId: 1,
    name: 'Effect Beacon',
    useBasePrice: false,
    anchored: false,
    anchorable: false,
    fittableNonSingleton: false,
    published: false,
  });
  await harness.db.insert(eveTypes).values([
    {
      id: 30_883,
      groupId: 920,
      name: 'Wolf Rayet Effect Beacon Class 1',
      published: false,
    },
    {
      id: 30647,
      groupId: 988,
      name: 'Wormhole B274',
      published: true,
    },
    {
      id: 30831,
      groupId: 988,
      name: 'Wormhole K162',
      published: false,
    },
    {
      id: 32894,
      groupId: 988,
      name: 'QA Wormhole A',
      published: false,
    },
    {
      id: 32895,
      groupId: 988,
      name: 'QA Wormhole B',
      published: false,
    },
  ]);
  await harness.db.insert(dgmAttributeTypes).values([
    {
      id: 1381,
      name: 'wormholeTargetSystemClass',
      published: true,
      stackable: false,
      highIsGood: false,
    },
    {
      id: 1382,
      name: 'wormholeMaxStableTime',
      published: true,
      stackable: false,
      highIsGood: false,
    },
    {
      id: 1383,
      name: 'wormholeMaxStableMass',
      published: true,
      stackable: false,
      highIsGood: false,
    },
    {
      id: 1384,
      name: 'wormholeMassRegeneration',
      published: true,
      stackable: false,
      highIsGood: false,
    },
    {
      id: 1385,
      name: 'wormholeMaxJumpMass',
      published: true,
      stackable: false,
      highIsGood: false,
    },
    {
      id: 1_471,
      name: 'armorHpMultiplier',
      displayName: 'Armor HP',
      unitId: 104,
      published: true,
      stackable: false,
      highIsGood: true,
    },
  ]);
  await harness.db.insert(typeDogma).values({
    typeId: 30647,
    attributes: {
      1381: 7,
      1382: 1440,
      1383: 2_000_000_000,
      1384: 0,
      1385: 375_000_000,
    },
  });
  await harness.db.insert(typeDogma).values([
    { typeId: 32894, attributes: {} },
    { typeId: 32895, attributes: {} },
    { typeId: 30_883, attributes: { 1471: 1.3 } },
  ]);
  await harness.db.insert(eveRegions).values({
    id: 10_000_002,
    name: 'The Forge',
  });
  await harness.db.insert(eveConstellations).values({
    id: 20_000_020,
    regionId: 10_000_002,
    name: 'Kimotoro',
  });
  await harness.db.insert(eveSolarSystems).values([
    {
      id: 30_000_142,
      constellationId: 20_000_020,
      regionId: 10_000_002,
      name: 'Jita',
      securityStatus: 0.9,
      wormholeClassId: 7,
    },
    {
      id: 30_000_144,
      constellationId: 20_000_020,
      regionId: 10_000_002,
      name: 'Perimeter',
      securityStatus: 1,
      wormholeClassId: 7,
    },
    {
      id: 31_000_001,
      constellationId: 20_000_020,
      regionId: 10_000_002,
      name: 'J100001',
      securityStatus: -0.99,
      wormholeClassId: 1,
      wormholeEffect: 'wolf-rayet',
    },
  ]);
  await harness.db.insert(eveSystemJumps).values([
    { fromSystemId: 30_000_142, toSystemId: 30_000_144 },
    { fromSystemId: 30_000_144, toSystemId: 30_000_142 },
  ]);
});

describe.skipIf(!harness.reachable)('universe asset database reads', () => {
  it('retries the asset fallback when publication changes the version mid-read', async () => {
    const readVersion = meta.readSdeVersion;
    const version = vi.spyOn(meta, 'readSdeVersion').mockImplementationOnce(async database => {
      const previous = await readVersion(database);
      await harness.db.transaction(async tx => {
        await meta.setSdeMetaValue(tx, SDE_META_KEY_VERSION, '3444266');
        await meta.setSdeMetaValue(tx, SDE_GENERATION, '1');
        await tx.update(eveSolarSystems).set({ name: 'New system' });
      });
      return previous;
    });
    try {
      const directory = await getSystemDirectory();
      expect(version).toHaveBeenCalledTimes(2);
      expect(directory.version).toBe('3444266+u6');
      expect(directory.systems[0]?.name).toBe('New system');
    } finally {
      version.mockRestore();
    }
  });

  it('reads the three prebuilt payloads and falls back to a snapshot when the installed release changes', async () => {
    const expected = await Promise.all([
      readSystemDirectory(harness.db),
      readAdjacencyGraph(harness.db),
      readWormholeCodex(harness.db),
    ]);
    const search = await getSystemSearchIndex();
    expect(search).toEqual(expected[0].systems.map(({ id, name, security }) => ({ id, name, security }))
      .sort((a, b) => a.name.localeCompare(b.name)));
    // Migrated legacy installs have no prepared payloads yet.
    await expect(getSystemDirectory()).resolves.toEqual(expected[0]);
    await harness.db.transaction(prepareUniverseAssets);
    await harness.db.transaction(async tx => {
      await tx.update(eveSolarSystems).set({ name: 'Changed system' });
      await tx.delete(eveSystemJumps);
      await tx.delete(typeDogma);
    });
    expect(await getSystemSearchIndex()).toEqual(search);
    await expect(Promise.all([getSystemDirectory(), getAdjacencyGraph(), getWormholeCodex()]))
      .resolves.toEqual(expected);

    await harness.db.insert(eveDataMeta).values({ key: 'sde_installed_release', value: '20261217T111834Z' });
    const directory = await getSystemDirectory();
    expect(directory.version).toBe('3444265+20261217T111834Z+u6');
    expect(directory.systems[0]?.name).toBe('Changed system');
  });

  it('reads all three assets at one version when a publication lands mid-read', async () => {
    const { db } = harness;
    await db.transaction(prepareUniverseAssets);
    const readMeta = meta.getSdeMetaValue;
    const probe = vi.spyOn(meta, 'getSdeMetaValue').mockImplementationOnce(async (database, key) => {
      const generation = await readMeta(database, key);
      await db.transaction(async tx => {
        await meta.setSdeMetaValue(tx, SDE_META_KEY_VERSION, '3444266');
        await meta.setSdeMetaValue(tx, SDE_GENERATION, '1');
        await prepareUniverseAssets(tx);
      });
      return generation;
    });
    try {
      const { systems, adjacency, codex } = await readUniverseSnapshot();
      expect([systems.version, adjacency.version, codex.version]).toEqual(Array(3).fill('3444266+u6'));
      expect(probe).toHaveBeenCalledTimes(4);
    } finally {
      probe.mockRestore();
    }
  });

  it('keeps the previous payloads visible until commit and restores them on rollback', async () => {
    await harness.db.transaction(prepareUniverseAssets);
    await expect(harness.db.transaction(async tx => {
      await tx.insert(eveDataMeta).values({ key: 'sde_installed_release', value: '20261217T111834Z' });
      await prepareUniverseAssets(tx);
      expect((await tx.select().from(sdeUniverseAssets)).map(row => row.version))
        .toEqual(Array(4).fill('3444265+20261217T111834Z+u6'));
      expect((await getSystemDirectory()).version).toBe('3444265+u6');
      throw new Error('cancel activation');
    })).rejects.toThrow('cancel activation');
    expect((await harness.db.select().from(sdeUniverseAssets)).map(row => row.version))
      .toEqual(Array(4).fill('3444265+u6'));
  });

  it('rebuilds an old format once without switching the installed release', async () => {
    const { db } = harness;
    await meta.setSdeMetaValue(db, 'sde_installed_release', '20261217T111834Z');
    await db.transaction(prepareUniverseAssets);
    await db.update(sdeUniverseAssets).set({ version: '3444265+20261217T111834Z+u5' });
    expect(await db.transaction(ensureUniverseAssets)).toBe(true);
    expect(await db.transaction(ensureUniverseAssets)).toBe(false);
    await meta.setSdeMetaValue(db, 'sde_published_release', '20261218T111834Z');
    expect(await db.transaction(ensureUniverseAssets)).toBe(false);
    expect((await getAdjacencyGraph()).version).toBe('3444265+20261217T111834Z+u6');
    await meta.setSdeMetaValue(db, 'sde_installed_release', '20261218T111834Z');
    expect(await db.transaction(ensureUniverseAssets)).toBe(true);
    expect((await getAdjacencyGraph()).version).toBe('3444265+20261218T111834Z+u6');
  });

  it('gives two ZIPs of one build their own URLs, and a rollback its original one', async () => {
    const { db } = harness;
    await meta.setSdeMetaValue(db, 'sde_version', '9'.repeat(19));
    await meta.setSdeMetaValue(db, 'sde_installed_release', 'zip');
    const install = async (identity: string, name: string) => {
      await meta.setSdeMetaValue(db, SDE_ASSET_IDENTITY, identity);
      await db.update(eveSolarSystems).set({ name });
      expect(await db.transaction(ensureUniverseAssets)).toBe(true);
      const { version, systems } = await getSystemDirectory();
      expect(systems[0]?.name).toBe(name);
      return systemDirectoryEndpoint.responses[200].schema.parse({ version, systems }).version;
    };
    const first = await install('a1b2c3d4e5f6', 'First');
    const second = await install('0f1e2d3c4b5a', 'Second');
    expect(second).not.toBe(first);
    expect(await install('a1b2c3d4e5f6', 'First')).toBe(first);
  });

  it('requires a new format whenever a stored payload changes', async () => {
    await harness.db.transaction(prepareUniverseAssets);
    const [stored] = await harness.db.execute<{ hash: string }>(sql`
      SELECT md5(string_agg(name || (payload - 'version')::text, ',' ORDER BY name COLLATE "C")) AS hash
      FROM sde_universe_assets
    `);
    expect(
      { format: UNIVERSE_FORMAT, hash: stored?.hash },
      'Stored Atlas data changed. Change UNIVERSE_FORMAT, then record the new format and hash here',
    ).toEqual({ format: '+u6', hash: '8a72e68a86f5153494e42132c4fa23e1' });
  });

  it('refuses to prepare empty geography', async () => {
    await harness.db.delete(eveSystemJumps);
    await expect(harness.db.transaction(prepareUniverseAssets)).rejects.toThrow('Incomplete universe assets');
    expect(await harness.db.select().from(sdeUniverseAssets)).toEqual([]);
  });

  it('stamps the system and adjacency assets and leaves gateless systems absent', async () => {
    const directory = await readSystemDirectory(harness.db);
    const adjacency = await readAdjacencyGraph(harness.db);

    expect(directory.version).toBe('3444265+u6');
    expect(directory.systems).toContainEqual({
      id: 31_000_001,
      name: 'J100001',
      regionName: 'The Forge',
      security: -0.99,
      whClassId: 1,
      effect: 'wolf-rayet',
    });
    expect(directory.systems).toContainEqual({
      id: 30_000_142,
      name: 'Jita',
      regionName: 'The Forge',
      security: 0.9,
      whClassId: 7,
      effect: null,
    });
    expect(adjacency).toEqual({
      version: '3444265+u6',
      hubDistances: [0, null, null, null, null, 1, null, null, null, null],
      adjacency: [
        [30_000_142, [30_000_144]],
        [30_000_144, [30_000_142]],
      ],
    });
    expect(adjacency.adjacency.flatMap((entry) => entry)).not.toContain(
      31_000_001,
    );
  });

  it('includes unpublished K162 without dogma and resolves typed attributes by name', async () => {
    await expect(readWormholeCodex(harness.db)).resolves.toEqual({
      version: '3444265+u6',
      types: [
        {
          code: 'B274',
          typeId: 30647,
          farSide: false,
          totalMass: 2_000_000_000,
          maxJumpMass: 375_000_000,
          massRegen: 0,
          lifetimeMinutes: 1440,
          sizeClass: 'L',
          targetClass: 7,
        },
        { code: 'K162', typeId: 30831, farSide: true },
      ],
      effects: [
        {
          effect: 'wolf-rayet',
          wormholeClass: 1,
          typeId: 30_883,
          modifiers: [{ attributeId: 1_471, label: 'Armor HP', percent: 30 }],
        },
      ],
    });
  });
});

it.skipIf(!harness.reachable)('versions immutable assets by installed release even when the build repeats', async () => {
  await harness.db.insert(eveDataMeta).values([
    { key: 'sde_installed_release', value: '20261217T111834Z' },
    { key: 'sde_published_release', value: '20261218T111834Z' },
  ]);
  const version = '3444265+20261217T111834Z+u6';
  expect((await readSystemDirectory(harness.db)).version).toBe(version);
  expect((await readAdjacencyGraph(harness.db)).version).toBe(version);
  expect((await readWormholeCodex(harness.db)).version).toBe(version);
});

it.skipIf(!harness.reachable)('serves an empty system search before any SDE is installed, and still refuses a versionless directory', async () => {
  await harness.db.delete(eveSystemJumps);
  await harness.db.delete(eveSolarSystems);
  await harness.db.delete(eveDataMeta);

  await expect(getSystemSearchIndex()).resolves.toEqual([]);
  await expect(readSystemDirectory(harness.db)).rejects.toThrow('no sde_version row');
});
