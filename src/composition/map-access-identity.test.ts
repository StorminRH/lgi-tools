import { expect, test, vi } from 'vitest';
import { silenceConsolePrefixes } from '@/lib/__tests__/console-tags';

vi.mock('@/composition/account-lifecycle/tracking-merge-retry', () => ({
  reconcileTrackingMerges: vi.fn().mockResolvedValue({ succeeded: 0, failed: 0, deferred: 0 }),
}));

const mocks = vi.hoisted(() => ({
  projectMapAccess: vi.fn(),
  purgeOwnedMapChains: vi.fn(),
  purgeUserMapAccessProjection: vi.fn(),
  revokeUserMapClaims: vi.fn(),
  teardownLocationTracking: vi.fn(),
  enqueueAffectedMapAccessChanges: vi.fn(),
  getGrantedMapIdsForCharacter: vi.fn(),
  acknowledgeMapAccessChanges: vi.fn(),
  readPendingMapAccessChanges: vi.fn(),
  eraseNetWorthHistoryForCharacter: vi.fn(),
  revalueAfterRosterChange: vi.fn(),
  reopenOwnedMaps: vi.fn(),
}));

vi.mock('@/features/net-worth/purge', () => ({
  eraseNetWorthHistoryForCharacter: mocks.eraseNetWorthHistoryForCharacter,
}));

vi.mock('@/composition/board/net-worth-link', () => ({
  revalueAfterRosterChange: mocks.revalueAfterRosterChange,
}));

vi.mock('@/data/maps/queries', () => ({
  enqueueAffectedMapAccessChanges: mocks.enqueueAffectedMapAccessChanges,
  getGrantedMapIdsForCharacter: mocks.getGrantedMapIdsForCharacter,
}));

vi.mock('@/composition/map-access-projection', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/composition/map-access-projection')>(),
  projectMapAccess: mocks.projectMapAccess,
  purgeUserMapAccessProjection: mocks.purgeUserMapAccessProjection,
  revokeUserMapClaims: mocks.revokeUserMapClaims,
}));

vi.mock('@/data/maps/lifecycle', () => ({
  reopenOwnedMaps: mocks.reopenOwnedMaps,
}));

vi.mock('@/composition/map-purge', () => ({
  purgeOwnedMapChains: mocks.purgeOwnedMapChains,
}));

vi.mock('@/data/location-tracking/purge', () => ({
  teardownLocationTracking: mocks.teardownLocationTracking,
}));

vi.mock('@/platform/auth/affiliation-store', () => ({
  MAX_PENDING_BATCH: 100,
  acknowledgeMapAccessChanges: mocks.acknowledgeMapAccessChanges,
  readPendingMapAccessChanges: mocks.readPendingMapAccessChanges,
}));

import {
  identityProjectionRunners,
  reprojectMapsForCharacter,
  revokeCharacterMapClaims,
  teardownProjectionsForDeletedUser,
} from './map-access-identity';

const pending = (ids: string[]) => ids.map((mapId) => ({ mapId, version: mapId }));
const MAP_IDS = Array.from({ length: 101 }, (_, index) => `map-${index}`);

function setup() {
  vi.restoreAllMocks();
  vi.resetAllMocks();
  mocks.getGrantedMapIdsForCharacter.mockResolvedValue(['map-a']);
  mocks.projectMapAccess.mockResolvedValue({
    inserted: 0,
    updated: 0,
    deleted: 0,
    unchanged: 0,
    outcome: 'applied',
  });
  mocks.purgeOwnedMapChains.mockResolvedValue([]);
  mocks.purgeUserMapAccessProjection.mockResolvedValue({ deleted: 0 });
  mocks.teardownLocationTracking.mockResolvedValue(undefined);
  mocks.enqueueAffectedMapAccessChanges.mockResolvedValue([]);
  mocks.readPendingMapAccessChanges.mockResolvedValue([]);
}

test('re-projects through failures, and tears down owned chains before claims', async () => {
  setup();
  mocks.enqueueAffectedMapAccessChanges.mockResolvedValue(pending(['map-a', 'map-b']));

  mocks.projectMapAccess
    .mockRejectedValueOnce(new Error('convex down'))
    .mockResolvedValueOnce({
      inserted: 0,
      updated: 0,
      deleted: 1,
      unchanged: 0,
      outcome: 'applied',
    });
  const errors = silenceConsolePrefixes('error', ['[map-affiliation-access] projection retained for retry']);
  await reprojectMapsForCharacter(100);
  expect(mocks.enqueueAffectedMapAccessChanges).toHaveBeenCalledWith(100);
  expect(mocks.projectMapAccess).toHaveBeenCalledWith('map-a', { timeoutMs: 4_000 });
  expect(mocks.projectMapAccess).toHaveBeenCalledWith('map-b', { timeoutMs: 4_000 });
  expect(mocks.acknowledgeMapAccessChanges).toHaveBeenCalledWith(
    [{ mapId: 'map-b', version: 'map-b' }], [{ mapId: 'map-a', version: 'map-a' }],
  );
  expect(errors).toHaveBeenCalledWith('[map-affiliation-access] projection retained for retry', 'map-a', expect.any(Error));
  errors.mockRestore();

  mocks.purgeOwnedMapChains.mockResolvedValue(['owned-1', 'owned-2']);
  await teardownProjectionsForDeletedUser('user-gone');
  expect(mocks.purgeOwnedMapChains).toHaveBeenCalledExactlyOnceWith('user-gone');
  expect(mocks.purgeUserMapAccessProjection).toHaveBeenCalledWith('user-gone');
  expect(mocks.teardownLocationTracking).toHaveBeenCalledWith('user-gone', null);
  expect(mocks.purgeOwnedMapChains.mock.invocationCallOrder[0]).toBeLessThan(
    mocks.purgeUserMapAccessProjection.mock.invocationCallOrder[0]!,
  );
});

test('a link change reopens tombstoned maps, enqueues affected maps with bounded delivery, and always cleans location tracking', async () => {
  setup();
  const errors = silenceConsolePrefixes('error', ['[identity-projection]']);
  const linkChanged = () => identityProjectionRunners.runAfterCharacterLinkChanged({ userId: 'from-user', characterId: 42 });

  await linkChanged();
  expect(mocks.reopenOwnedMaps).toHaveBeenCalledExactlyOnceWith('from-user');
  expect(mocks.teardownLocationTracking).toHaveBeenCalledWith('from-user', 42);
  expect(mocks.enqueueAffectedMapAccessChanges).toHaveBeenCalledWith(42);
  expect(mocks.projectMapAccess).not.toHaveBeenCalled();
  expect(mocks.revalueAfterRosterChange).toHaveBeenCalledWith('from-user');

  // Immediate delivery stops at one batch; the queue drain picks up the rest.
  mocks.enqueueAffectedMapAccessChanges.mockResolvedValue(pending(MAP_IDS));
  mocks.teardownLocationTracking.mockClear();
  await linkChanged();
  expect(mocks.projectMapAccess).toHaveBeenCalledTimes(100);
  expect(mocks.acknowledgeMapAccessChanges).toHaveBeenCalledWith(
    pending(MAP_IDS.slice(0, 100)), [],
  );
  expect(mocks.readPendingMapAccessChanges).toHaveBeenCalled();
  expect(mocks.teardownLocationTracking).toHaveBeenCalledWith('from-user', 42);

  // A failed reopen, enqueue or acknowledge is logged; tracking teardown and revaluation still run.
  mocks.enqueueAffectedMapAccessChanges.mockResolvedValue(pending(['map-a']));
  for (const failing of [
    mocks.reopenOwnedMaps,
    mocks.enqueueAffectedMapAccessChanges,
    mocks.acknowledgeMapAccessChanges,
  ]) {
    failing.mockRejectedValueOnce(new Error('database unavailable'));
    mocks.teardownLocationTracking.mockClear();
    mocks.revalueAfterRosterChange.mockClear();
    errors.mockClear();
    await expect(linkChanged()).resolves.toBeUndefined();
    expect(mocks.teardownLocationTracking).toHaveBeenCalledExactlyOnceWith('from-user', 42);
    expect(mocks.revalueAfterRosterChange).toHaveBeenCalledExactlyOnceWith('from-user');
    expect(errors).toHaveBeenCalledOnce();
  }
});

test('queues affected maps before revoking all 101 grants and leaves block-only claims for reprojection', async () => {
  setup();
  mocks.enqueueAffectedMapAccessChanges.mockResolvedValue(pending(['own-blocking-map', ...MAP_IDS]));
  mocks.getGrantedMapIdsForCharacter.mockResolvedValue([...MAP_IDS, 'unaffected-map']);
  await expect(revokeCharacterMapClaims('departing-user', 42)).resolves.toEqual(MAP_IDS);
  expect(mocks.enqueueAffectedMapAccessChanges).toHaveBeenCalledExactlyOnceWith(42);
  expect(mocks.enqueueAffectedMapAccessChanges).toHaveBeenCalledBefore(mocks.revokeUserMapClaims);
  expect(mocks.revokeUserMapClaims).toHaveBeenCalledExactlyOnceWith('departing-user', MAP_IDS);
  expect(mocks.getGrantedMapIdsForCharacter).toHaveBeenCalledWith(42);
});

test('delivers restoration and retains the error if revocation stops after a partial batch', async () => {
  setup();
  const failure = new Error('Convex unavailable');
  mocks.enqueueAffectedMapAccessChanges.mockResolvedValue(pending(['map-a']));
  mocks.revokeUserMapClaims.mockRejectedValueOnce(failure);
  await expect(identityProjectionRunners.runBeforeCharacterUnlink({
    userId: 'departing-user', characterId: 42,
  })).rejects.toBe(failure);
  expect(mocks.enqueueAffectedMapAccessChanges.mock.calls).toEqual([[42], [42]]);
  expect(mocks.projectMapAccess).toHaveBeenCalledExactlyOnceWith('map-a', { timeoutMs: 4_000 });
  expect(mocks.acknowledgeMapAccessChanges).toHaveBeenCalledWith(
    [{ mapId: 'map-a', version: 'map-a' }], [],
  );
});

test('reasserts revocation after the durable unlink so prior snapshots cannot win', async () => {
  setup();
  await identityProjectionRunners.runAfterCharacterUnlink({
    userId: 'departing-user', characterId: 42, mapIds: ['map-a'],
  });
  expect(mocks.revokeUserMapClaims).toHaveBeenCalledWith('departing-user', ['map-a']);
  expect(mocks.eraseNetWorthHistoryForCharacter).toHaveBeenCalledWith('departing-user', 42);
});

test('propagates a full-chain failure before clearing claims', async () => {
  setup();
  const failure = new Error('convex down');
  mocks.purgeOwnedMapChains.mockRejectedValueOnce(failure);

  await expect(teardownProjectionsForDeletedUser('user-gone')).rejects.toBe(failure);
  expect(mocks.purgeUserMapAccessProjection).not.toHaveBeenCalled();
  expect(mocks.teardownLocationTracking).not.toHaveBeenCalled();
});
