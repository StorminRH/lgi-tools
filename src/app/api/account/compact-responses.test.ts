import { afterEach, expect, test, vi } from 'vitest';
import { boardEndpoint } from '@/composition/board/api-contract';
import { availableStructuresEndpoint } from '@/features/industry-planner/api-contract';
import { apiFetch } from '@/transport/api-client';
import { GET as board } from './board/route';
import { GET as structures } from './structures/route';

const h = vi.hoisted(() => ({
  user: vi.fn().mockResolvedValue('pilot'),
  catalog: vi.fn().mockResolvedValue([{ groupId: 1, name: 'Science', skills: [] }]),
}));
vi.mock('@/composition/session', () => ({ getCurrentUserId: h.user }));
vi.mock('@/data/eve-data/character-facts', () => ({ getSkillCatalog: h.catalog }));
vi.mock('@/composition/board/board-view', () => ({
  getBoardForUserOnView: async () => ({ characters: [], history: [], refreshing: false }),
}));
vi.mock('@/app/api/owned-data-telemetry', () => ({
  measureOwnedDataRead: ({ read }: { read: () => Promise<unknown> }) => read(),
}));
vi.mock('@/composition/sync/corp-structures-sync', () => ({
  getAvailableCorpStructuresForUser: async () => ({ structures: [], refreshing: false }),
}));
vi.mock('@/features/custom-structures/queries', () => ({
  listCustomStructures: async () => [{
    id: 'home', name: 'Home', structureTypeId: 35825, rigTypeIds: [], systemId: null, taxPct: null, bonuses: null,
  }],
}));
vi.mock('@/data/eve-data/queries', () => ({
  getStructureTypes: async () => [{ typeId: 35825, name: 'Raitaru', groupId: 1404 }],
  getCapitalShipyardHullIds: async () => [],
  getProductionModifiers: async () => new Map(),
  getIndustryTargetFilterSets: async () => [[34]],
}));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

test('tabs opened before the split still receive the skill catalogue and per-structure filters', async () => {
  const request = new Request('https://example.org/api/account/board');
  const response = await board(request);
  expect(response.headers.get('Vary')).toContain('X-LGI-Compact');
  expect(response.headers.get('Cache-Control')).toContain('no-store');
  expect((await response.json()).skillCatalog).toEqual([{ groupId: 1, name: 'Science', skills: [] }]);
  h.user.mockResolvedValueOnce(null);
  expect(await (await board(request)).json()).toEqual({
    characters: [], history: [], refreshing: false, skillCatalog: [],
  });
  expect(h.catalog).toHaveBeenCalledOnce();
  const result = await structures(new Request('https://example.org/api/account/structures'));
  expect((await result.json()).structures).toMatchObject([{ id: 'home', targetFilterSets: [[34]] }]);
});

test('current clients opt into smaller responses without reading the skill catalogue or repeating filters', async () => {
  vi.stubGlobal('fetch', async (path: string, init: RequestInit) => {
    const request = new Request(new URL(path, 'https://example.org'), init);
    const response = await (path === boardEndpoint.path ? board : structures)(request);
    const data = await response.clone().json();
    expect(data).not.toHaveProperty('skillCatalog');
    if (data.structures) expect(data.structures[0]).not.toHaveProperty('targetFilterSets');
    return response;
  });
  await expect(apiFetch(boardEndpoint)).resolves.toMatchObject({ ok: true, data: { characters: [] } });
  expect(h.catalog).not.toHaveBeenCalled();
  await expect(apiFetch(availableStructuresEndpoint)).resolves.toMatchObject({
    ok: true, data: { structures: [{ id: 'home' }], targetFilterSets: [[34]] },
  });
});
