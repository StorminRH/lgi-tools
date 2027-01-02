import { beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  resolveUserCorpAccess: vi.fn(),
  listCorpJobSyncStates: vi.fn(),
  getCorpJobsForUser: vi.fn(),
  after: vi.fn(),
  entityNames: vi.fn(),
  listCharactersWithHealth: vi.fn(),
  isDueFor: vi.fn(),
}));
vi.mock('next/server', () => ({ after: mocks.after }));
vi.mock('@/composition/corp-access', () => ({ resolveUserCorpAccess: mocks.resolveUserCorpAccess }));
vi.mock('@/features/industry-jobs/queries', () => ({
  listCorpJobSyncStates: mocks.listCorpJobSyncStates,
  getCorpJobsForUser: mocks.getCorpJobsForUser,
  saveCorpJobs: vi.fn(), saveCorpNeedsRole: vi.fn(), stampCorpJobsFresh: vi.fn(),
}));
vi.mock('@/features/industry-jobs/corp-refresh', () => ({ refreshCorpJobsForUser: vi.fn() }));
vi.mock('@/data/eve-data/queries', () => ({ getTypeNameRecord: vi.fn().mockResolvedValue({}) }));
vi.mock('@/data/eve-data/entity-names', () => ({ readCachedEntityNames: mocks.entityNames }));
vi.mock('./owner-sync-port', () => ({
  listCharactersWithHealth: mocks.listCharactersWithHealth,
  readRolesForSync: vi.fn(),
  vendTokenFor: vi.fn(),
}));
vi.mock('@/data/esi-store', () => ({ isDue: vi.fn(async () => false), isDueFor: mocks.isDueFor }));
vi.mock('@/data/esi-store/session', () => ({ openReadSession: vi.fn() }));

import { corpJobsKey } from '@/features/industry-jobs/keys';
import { ownerFixture } from '@/platform/owner-sync/__tests__/owner-fixtures';
import { getCorpJobsForUserOnView } from './corp-industry-jobs-sync';

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getCorpJobsForUser.mockResolvedValue(new Map());
  mocks.listCharactersWithHealth.mockResolvedValue([]);
  mocks.isDueFor.mockResolvedValue(false);
  mocks.entityNames.mockImplementation(async (ids: number[]) => ({
    names: Object.fromEntries(ids.map((id) => [String(id), `Corp ${id}`])), pending: [],
  }));
});

it('excludes a departed corporation before cached jobs are read, even with historical sync state', async () => {
  mocks.resolveUserCorpAccess.mockResolvedValue({ characterIdsByCorporation: { 3000: [101] } });
  mocks.listCorpJobSyncStates.mockResolvedValue([
    { corporationId: 2000, lastRefreshedAt: new Date(), syncError: null },
    { corporationId: 3000, lastRefreshedAt: null, syncError: null },
  ]);
  await expect(getCorpJobsForUserOnView('u1')).resolves.toEqual({
    corporations: [{ corporationId: 3000, data: null, lastRefreshedAt: null, syncError: null }],
    names: {},
    entityNames: { '3000': 'Corp 3000' },
    pendingEntityIds: [],
    refreshing: false,
  });
  expect(mocks.getCorpJobsForUser).toHaveBeenCalledWith('u1', [3000]);
  expect(mocks.resolveUserCorpAccess).toHaveBeenCalledOnce();
});

it.each([null, 2000])('plans the refresh for the corporation a pilot has just joined (listed in %s)', async (listedIn) => {
  mocks.resolveUserCorpAccess.mockResolvedValue({ characterIdsByCorporation: { 3000: [101] } });
  mocks.listCharactersWithHealth.mockResolvedValue([ownerFixture(101, { corporationId: listedIn })]);
  mocks.listCorpJobSyncStates.mockResolvedValue([{ corporationId: 2000, lastRefreshedAt: new Date(), syncError: null }]);
  mocks.isDueFor.mockResolvedValue(true);

  await expect(getCorpJobsForUserOnView('u1')).resolves.toMatchObject({ corporations: [], refreshing: true });
  expect(mocks.isDueFor).toHaveBeenCalledExactlyOnceWith('u1', [corpJobsKey('u1', 3000)]);
  expect(mocks.after).toHaveBeenCalledOnce();
});
