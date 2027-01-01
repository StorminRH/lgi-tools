import { expect, test, vi } from 'vitest';
import { atlasVersions, catalogueVersions, staticsVersion } from '@/composition/catalogue-assets';
import { GET as directory } from './[version]/directory/route';
import { GET as blueprints } from './[version]/blueprints/route';
import { GET as stations } from './[version]/stations/route';
import { GET as systems } from './[version]/system-search/route';
import { GET as skills } from './[version]/skills/route';
import { GET as statics } from './[version]/statics/route';

const data = vi.hoisted(() => ({
  stations: vi.fn(async (): Promise<object[]> => []),
  sde: vi.fn(async () => ({ version: '777' })),
}));
vi.mock('next/cache', () => ({ cacheLife: vi.fn(), cacheTag: vi.fn() }));
vi.mock('@/data/eve-data/queries', () => ({ getManufacturingStationIndex: data.stations }));
vi.mock('@/data/eve-data/character-facts', () => ({ getSkillCatalog: async () => [] }));
vi.mock('@/features/industry-planner/queries', () => ({ getBlueprintSearchIndex: async () => [] }));
vi.mock('@/data/wh-statics/queries', () => ({
  getSystemStatics: async () => ({ systems: [{ systemId: 31000001, codes: ['B274'] }] }),
}));
vi.mock('@/data/eve-data/meta', () => ({ getCachedSdeVersion: data.sde }));
vi.mock('@/data/eve-data/universe-assets', async load => ({
  ...await load<typeof import('@/data/eve-data/universe-assets')>(),
  getSystemSearchIndex: async () => [],
  getSystemDirectory: async () => ({ version: '777+u6', systems: [] }),
}));

function request(get: typeof stations, version: string) {
  return get(new Request('http://localhost'), { params: Promise.resolve({ version }) });
}

test('the statics digest is available independently of SDE metadata', async () => {
  data.sde.mockClear();
  const version = await staticsVersion();
  expect(data.sde).not.toHaveBeenCalled();
  expect((await request(statics, version)).status).toBe(200);
});

test('the shell advertises only current immutable URLs and a station rename invalidates its own address', async () => {
  const seed = await catalogueVersions();
  const atlas = await atlasVersions();
  for (const [get, version, payload] of [
    [blueprints, seed.blueprints, { blueprints: [] }],
    [stations, seed.stations, { stations: [] }],
    [systems, seed.systems, { systems: [] }],
    [skills, seed.groups, { groups: [] }],
    [statics, atlas.statics, { systems: [[31000001, ['B274']]] }],
    [directory, atlas.universe!, { regions: [], rows: [] }],
  ] as const) {
    const response = await request(get, version);
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toContain('immutable');
    expect(await response.json()).toEqual({ version, ...payload });
    expect((await request(get, 'old')).status).toBe(404);
  }
  data.stations.mockResolvedValue([{ name: 'New name' }]);
  const next = await catalogueVersions();
  expect(next.stations).not.toBe(seed.stations);
  expect(next).toEqual({ ...seed, stations: next.stations });
  expect((await request(stations, seed.stations)).status).toBe(404);
});
