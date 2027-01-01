import { expect, test, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  after: vi.fn(),
  connection: vi.fn(),
  refreshDue: vi.fn(),
  countCorpStructures: vi.fn(),
  getCorpStructures: vi.fn(),
  getCorpStructureRigs: vi.fn(),
  listCorpStructureSyncStates: vi.fn(),
  readCorpViewer: vi.fn(),
  resolveCorpViewer: vi.fn(),
  resolveEntityNames: vi.fn(),
  refreshCorpStructuresForUser: vi.fn(),
}));

vi.mock('next/server', () => ({
  after: mocks.after,
  connection: mocks.connection,
}));

vi.mock('@/composition/corp-viewer', () => ({
  readCorpViewer: mocks.readCorpViewer,
  resolveCorpViewer: mocks.resolveCorpViewer,
}));

vi.mock('@/features/owned-structures/queries', () => ({
  getCorpStructureRigs: mocks.getCorpStructureRigs,
  countCorpStructures: mocks.countCorpStructures,
  getCorpStructures: mocks.getCorpStructures,
  listCorpStructureSyncStates: mocks.listCorpStructureSyncStates,
  saveCorpStructures: vi.fn(),
  stampCorpStructuresFresh: vi.fn(),
}));

vi.mock('@/features/owned-structures/refresh', () => ({
  refreshCorpStructuresForUser: mocks.refreshCorpStructuresForUser,
}));

vi.mock('@/data/eve-data/entity-names', () => ({
  resolveEntityNames: mocks.resolveEntityNames,
}));

vi.mock('./owner-sync-port', () => ({
  listCharactersWithHealth: vi.fn(),
  readRolesForSync: vi.fn(),
  vendTokenFor: vi.fn(),
}));
vi.mock('./live-dataset-view', () => ({ refreshDue: mocks.refreshDue }));
vi.mock('@/data/esi-store', () => ({ isDue: vi.fn() }));
vi.mock('@/data/esi-store/session', () => ({ openReadSession: vi.fn() }));

import { buildCorpHoldingContext } from '@/data/corp-holdings/context';
import { narrowCorpRoles } from '@/platform/auth/corp-roles';
import { compileCorpGrant, type SharingState } from '@/platform/auth/corp-visibility';
import {
  getAvailableCorpStructuresForUser,
  getCorporationsFirstDraw,
  getCorporationsOnView,
  getCorpStructuresPageData,
} from './corp-structures-sync';

const SHARED_CORP = 2001;
const MANAGED_CORP = 2002;
const PRIVATE_CORP = 2003;

function viewerCorp(corporationId: number, sharing: SharingState, roles: string[]) {
  const grant = compileCorpGrant({
    corporationId,
    sharing,
    context: buildCorpHoldingContext(corporationId, [], null),
    members: [
      {
        characterId: 90001,
        roles: { kind: 'known', roles: narrowCorpRoles({ roles, rolesAtHq: [], rolesAtBase: [], rolesAtOther: [] }) },
        base: { kind: 'unknown' },
      },
    ],
  });
  return { corporationId, sharing, grant };
}

const fort = (structureId: number) => ({
  structureId,
  typeId: 35832,
  systemId: 30000142,
  securityClass: 'high',
  name: `Fort ${structureId}`,
});

function setup(): void {
  vi.clearAllMocks();
  mocks.connection.mockResolvedValue(undefined);
  mocks.refreshDue.mockResolvedValue(false);
  mocks.getCorpStructures.mockResolvedValue(new Map());
  mocks.listCorpStructureSyncStates.mockResolvedValue([]);
  mocks.getCorpStructureRigs.mockResolvedValue(new Map());
  mocks.resolveCorpViewer.mockResolvedValue({ corporations: [], characters: [] });
  mocks.readCorpViewer.mockResolvedValue({ corporations: [], characters: [] });
  mocks.resolveEntityNames.mockResolvedValue({});
}

function viewWithThreeCorps(): Map<number, ReturnType<typeof fort>[]> {
  const viewer = {
    characters: [],
    corporations: [
      viewerCorp(SHARED_CORP, 'on', []),
      viewerCorp(MANAGED_CORP, 'off', ['Station_Manager']),
      viewerCorp(PRIVATE_CORP, 'off', []),
    ],
  };
  mocks.resolveCorpViewer.mockResolvedValue(viewer);
  mocks.readCorpViewer.mockResolvedValue(viewer);
  const structuresByCorp = new Map([
    [SHARED_CORP, [fort(1)]],
    [MANAGED_CORP, [fort(2)]],
    [PRIVATE_CORP, [fort(3)]],
  ]);
  mocks.getCorpStructures.mockResolvedValue(structuresByCorp);
  return structuresByCorp;
}

test('both read seams wait for a real request before resolving the viewer, and neither starts work for fresh answers', async () => {
  setup();
  await expect(getCorpStructuresPageData('user-1')).resolves.toEqual({ corporations: [], refreshing: false });
  expect(mocks.after).not.toHaveBeenCalled();

  await expect(getAvailableCorpStructuresForUser('user-1')).resolves.toEqual({ structures: [], refreshing: false });
  expect(mocks.after).not.toHaveBeenCalled();

  expect(mocks.connection).toHaveBeenCalledTimes(2);
  expect(mocks.resolveCorpViewer).toHaveBeenCalledTimes(2);
  expect(mocks.connection.mock.invocationCallOrder[0]).toBeLessThan(
    mocks.resolveCorpViewer.mock.invocationCallOrder[0]!,
  );
});

test('offers the planner the structures of shared corps and of corps the viewer manages', async () => {
  setup();
  const structuresByCorp = viewWithThreeCorps();
  const structures = Promise.withResolvers<typeof structuresByCorp>();
  mocks.getCorpStructures.mockReturnValue(structures.promise);
  mocks.getCorpStructureRigs.mockResolvedValue(new Map([[2, { rigTypeIds: [37178], taxPct: 1.5 }]]));

  mocks.refreshDue.mockResolvedValue(true);

  const pending = getAvailableCorpStructuresForUser('user-1');
  await vi.waitFor(() => expect(mocks.getCorpStructures).toHaveBeenCalledOnce());

  // Rigs are read beside the structures, not after them.
  expect(mocks.getCorpStructureRigs).toHaveBeenCalledWith([SHARED_CORP, MANAGED_CORP, PRIVATE_CORP]);
  structures.resolve(structuresByCorp);

  expect(await pending).toEqual({
    structures: [
      { structureId: 1, typeId: 35832, systemId: 30000142, securityClass: 'high', name: 'Fort 1', rigTypeIds: [], taxPct: null },
      { structureId: 2, typeId: 35832, systemId: 30000142, securityClass: 'high', name: 'Fort 2', rigTypeIds: [37178], taxPct: 1.5 },
    ],
    refreshing: true,
  });
  // The planner read has no use for the sync state, so it never queries it.
  expect(mocks.listCorpStructureSyncStates).not.toHaveBeenCalled();
  expect(mocks.after).toHaveBeenCalledOnce();
});

test('gives the structures drawer each corp with the viewer grant, and schedules the refresh behind the route read', async () => {
  setup();
  viewWithThreeCorps();
  mocks.resolveEntityNames.mockResolvedValue({ [SHARED_CORP]: 'Shared Corp' });
  mocks.refreshDue.mockResolvedValueOnce(true);

  const pages = await getCorpStructuresPageData('user-1');

  // The viewer waits on these names, so a maintenance pause must not hold them back.
  expect(mocks.resolveEntityNames).toHaveBeenCalledWith([SHARED_CORP, MANAGED_CORP, PRIVATE_CORP], { interactive: true });
  expect(pages.refreshing).toBe(true);
  expect(mocks.refreshDue).toHaveBeenCalledOnce();
  expect(mocks.resolveCorpViewer).toHaveBeenCalledWith('user-1');
  expect(mocks.readCorpViewer).not.toHaveBeenCalled();
  expect(mocks.after).toHaveBeenCalledOnce();
  expect(pages.corporations.map(({ corporationId, corporationName, structureAccess, canManageSharing, sharing, structures }) => ({
    corporationId,
    corporationName,
    structureAccess,
    canManageSharing,
    sharing,
    structureIds: structures.map((s) => s.structureId),
  }))).toEqual([
    { corporationId: SHARED_CORP, corporationName: 'Shared Corp', structureAccess: 'use', canManageSharing: false, sharing: 'on', structureIds: [1] },
    { corporationId: MANAGED_CORP, corporationName: `Corporation ${MANAGED_CORP}`, structureAccess: 'manage', canManageSharing: false, sharing: 'off', structureIds: [2] },
    { corporationId: PRIVATE_CORP, corporationName: `Corporation ${PRIVATE_CORP}`, structureAccess: 'none', canManageSharing: false, sharing: 'off', structureIds: [] },
  ]);

  await expect(getCorpStructuresPageData('user-1')).resolves.toEqual({ ...pages, refreshing: false });
  expect(mocks.refreshDue).toHaveBeenCalledTimes(2);
});

test('keeps transient affiliation misses cold until the live read verifies memberships', async () => {
  setup();
  const pending = { corporations: [], characters: [], affiliationsPending: true };
  mocks.readCorpViewer.mockResolvedValueOnce(pending);
  mocks.resolveCorpViewer.mockResolvedValueOnce(pending);
  const empty = { corporations: [], refreshing: false, affiliationsPending: true };
  expect(await getCorporationsFirstDraw('user-1')).toEqual(empty);
  expect(await getCorporationsOnView('user-1')).toEqual(empty);
  expect(mocks.countCorpStructures).not.toHaveBeenCalled();
  expect(mocks.after).not.toHaveBeenCalled();

  mocks.countCorpStructures.mockResolvedValue(new Map());
  mocks.resolveCorpViewer.mockResolvedValueOnce({
    corporations: [viewerCorp(SHARED_CORP, 'on', [])], characters: [], affiliationsPending: false,
  });
  const recovered = await getCorporationsOnView('user-1');
  expect(recovered.affiliationsPending).toBe(false);
  expect(recovered.corporations[0]?.corporationId).toBe(SHARED_CORP);
});

test('renders only permitted counts, and starts due refreshes from the handler alone', async () => {
  setup();
  viewWithThreeCorps();
  mocks.countCorpStructures.mockResolvedValue(new Map([[SHARED_CORP, 3], [PRIVATE_CORP, 9]]));
  mocks.refreshDue.mockResolvedValue(true);

  const firstDraw = await getCorporationsFirstDraw('user-1');
  expect(firstDraw.refreshing).toBe(true);
  expect(mocks.connection).not.toHaveBeenCalled();
  expect(mocks.readCorpViewer).toHaveBeenCalledWith('user-1');
  expect(mocks.resolveCorpViewer).not.toHaveBeenCalled();
  expect(mocks.after).not.toHaveBeenCalled();
  expect(mocks.countCorpStructures).toHaveBeenCalledWith([SHARED_CORP, MANAGED_CORP]);
  expect(firstDraw.corporations.map((corp) => corp.structureCount)).toEqual([3, 0, null]);
  expect(await getCorporationsOnView('user-1')).toEqual(firstDraw);
  expect(mocks.after).toHaveBeenCalledOnce();
  expect(mocks.getCorpStructures).not.toHaveBeenCalled();
  expect(mocks.getCorpStructureRigs).not.toHaveBeenCalled();
  expect(mocks.listCorpStructureSyncStates).not.toHaveBeenCalled();
});

test('shares one in-flight structures refresh per user across the route reads that schedule it', async () => {
  setup();
  viewWithThreeCorps();
  mocks.refreshDue.mockResolvedValue(true);
  const scheduled: Array<() => unknown> = [];
  mocks.after.mockImplementation((fn: () => unknown) => scheduled.push(fn));
  const runs: Array<PromiseWithResolvers<void>> = [];
  mocks.refreshCorpStructuresForUser.mockImplementation(() => {
    const run = Promise.withResolvers<void>();
    runs.push(run);
    return run.promise;
  });
  const users = () => mocks.refreshCorpStructuresForUser.mock.calls.map((call) => call[1]);

  await Promise.all([getCorpStructuresPageData('user-1'), getCorpStructuresPageData('user-1'), getCorpStructuresPageData('user-2')]);
  const concurrent = scheduled.splice(0).map((fn) => fn());
  expect(users()).toEqual(['user-1', 'user-2']);
  for (const run of runs) run.resolve();
  await Promise.all(concurrent);

  await getCorpStructuresPageData('user-1');
  const later = scheduled.splice(0).map((fn) => fn());
  expect(users()).toEqual(['user-1', 'user-2', 'user-1']);
  runs.at(-1)!.resolve();
  await Promise.all(later);
});
