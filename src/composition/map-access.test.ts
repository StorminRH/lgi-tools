import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CachedAffiliation } from '@/platform/auth/affiliation-store';

const mocks = vi.hoisted(() => ({
  after: vi.fn(),
  reconcileAffiliationAccessOnVisit: vi.fn(),
  getAuthorizedMapGrantsForMaps: vi.fn(),
  getAuthorizedMapBlocksForMaps: vi.fn(),
  listAuthorizedMapsForPrincipals: vi.fn(),
  listDeletedRestorableMapsForPrincipals: vi.fn(),
  getUserAffiliations: vi.fn(),
  refreshAffiliationsWithOutcome: vi.fn(),
  readCachedEntityNames: vi.fn(),
  resolveEntityNames: vi.fn(),
}));

vi.mock('next/server', () => ({ after: mocks.after }));
vi.mock('@/composition/map-affiliation-access', () => ({
  reconcileAffiliationAccess: vi.fn(),
  reconcileAffiliationAccessOnVisit: mocks.reconcileAffiliationAccessOnVisit,
}));
vi.mock('@/data/maps/queries', () => ({
  getAuthorizedMapGrantsForMaps: mocks.getAuthorizedMapGrantsForMaps,
  listAuthorizedMapsForPrincipals: mocks.listAuthorizedMapsForPrincipals,
  listDeletedRestorableMapsForPrincipals: mocks.listDeletedRestorableMapsForPrincipals,
}));
vi.mock('@/data/maps/blocks', () => ({
  getAuthorizedMapBlocksForMaps: mocks.getAuthorizedMapBlocksForMaps,
}));
vi.mock('@/platform/auth/affiliation-store', () => ({
  getUserAffiliations: mocks.getUserAffiliations,
}));
vi.mock('@/platform/auth/affiliation', () => ({
  refreshAffiliationsWithOutcome: mocks.refreshAffiliationsWithOutcome,
}));
vi.mock('@/data/eve-data/entity-names', () => ({
  readCachedEntityNames: mocks.readCachedEntityNames,
  resolveEntityNames: mocks.resolveEntityNames,
}));

import {
  listMapChromeData,
  mapEditorData,
  resolveMapPrincipals,
} from './map-access';

function affiliation(
  characterId: number,
  corporationId: number,
  refreshedAt: Date,
): CachedAffiliation {
  return {
    sharedAccessEligible: true,
    characterId,
    corporationId,
    allianceId: null,
    factionId: null,
    refreshedAt,
    // CCP's affiliation answers live an hour, so a row observed longer ago than that has expired.
    expiresAt: new Date(refreshedAt.getTime() + 60 * 60_000),
  };
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.refreshAffiliationsWithOutcome.mockResolvedValue({
    accessChanged: false,
    refreshed: 0,
    transientFailure: false, verifiedIds: new Set(),
  });
  mocks.getUserAffiliations.mockResolvedValue([]);
  mocks.getAuthorizedMapGrantsForMaps.mockResolvedValue([]);
  mocks.getAuthorizedMapBlocksForMaps.mockResolvedValue([]);
  mocks.listAuthorizedMapsForPrincipals.mockResolvedValue([]);
  mocks.listDeletedRestorableMapsForPrincipals.mockResolvedValue([]);
  mocks.readCachedEntityNames.mockResolvedValue({ names: {}, pending: [] });
  mocks.resolveEntityNames.mockResolvedValue({});
});

describe('map chrome data', () => {
  it('skips Trash and editor reads on the canvas, then checks authority before loading access rows', async () => {
    mocks.listAuthorizedMapsForPrincipals.mockResolvedValue([
      { id: 'a', name: 'Alpha', role: 'admin' }, { id: 'b', name: 'Bravo', role: 'viewer' },
    ]);
    const canvas = await listMapChromeData('user', true);
    expect(canvas.maps).toHaveLength(2);
    expect(mocks.listDeletedRestorableMapsForPrincipals).not.toHaveBeenCalled();
    expect(await mapEditorData('user', 'b')).toBeNull();
    expect(mocks.getAuthorizedMapBlocksForMaps).not.toHaveBeenCalled();
    expect(mocks.getAuthorizedMapGrantsForMaps).not.toHaveBeenCalled();
    expect(mocks.resolveEntityNames).not.toHaveBeenCalled();
    expect(await mapEditorData('user', 'a')).toEqual({ corporations: [], grants: [], blocks: [] });
    expect(mocks.getAuthorizedMapGrantsForMaps).toHaveBeenCalledWith('user', expect.anything(), ['a']);
  });

  it('flags only expired or missing canvas names for resolution in New Map', async () => {
    mocks.getUserAffiliations.mockResolvedValue([
      affiliation(42, 99, new Date()),
      affiliation(43, 100, new Date()),
      affiliation(44, 101, new Date()),
    ]);
    mocks.readCachedEntityNames.mockResolvedValue({
      names: { 99: 'Current', 100: 'Old name' }, pending: [100, 101],
    });
    const canvas = await listMapChromeData('user', true);
    expect(mocks.readCachedEntityNames).toHaveBeenCalledExactlyOnceWith([99, 100, 101]);
    expect(canvas.corporations).toEqual([
      { corporationId: 99, name: 'Current' },
      { corporationId: 100, name: 'Old name', namePending: true },
      { corporationId: 101, name: 'Corporation 101', namePending: true },
    ]);
    expect(mocks.resolveEntityNames).not.toHaveBeenCalled();
    expect(mocks.after).toHaveBeenCalledExactlyOnceWith(mocks.reconcileAffiliationAccessOnVisit);
  });

  it('leaves a fresh negative name cached on the canvas', async () => {
    mocks.getUserAffiliations.mockResolvedValue([affiliation(42, 99, new Date())]);
    const canvas = await listMapChromeData('user', true);
    expect(canvas.corporations).toEqual([{ corporationId: 99, name: 'Corporation 99' }]);
    expect(mocks.after).toHaveBeenCalledExactlyOnceWith(mocks.reconcileAffiliationAccessOnVisit);
  });

  it('uses one fresh principal set for the authorized list, corporations, and batched admin grants', async () => {
    mocks.getUserAffiliations.mockResolvedValue([
      affiliation(42, 99, new Date()),
      affiliation(43, 100, new Date()),
    ]);
    mocks.listAuthorizedMapsForPrincipals.mockResolvedValue([
      { id: 'map-a', name: 'Alpha', role: 'admin' },
      { id: 'map-b', name: 'Bravo', role: 'viewer' },
    ]);
    mocks.listDeletedRestorableMapsForPrincipals.mockResolvedValue([
      {
        id: 'map-deleted',
        name: 'Deleted',
        createdAt: new Date('2026-08-01T10:00:00.000Z'),
        creatorName: 'Mapper',
        role: 'admin',
        archivedAt: new Date('2026-08-12T10:00:00.000Z'),
        provenance: { kind: 'created' },
      },
    ]);
    mocks.getAuthorizedMapGrantsForMaps.mockResolvedValue([
      {
        mapId: 'map-a',
        ownerType: 'character',
        ownerId: 42,
        role: 'editor',
      },
      {
        mapId: 'map-a',
        ownerType: 'corporation',
        ownerId: 100,
        role: 'viewer',
      },
    ]);
    mocks.getAuthorizedMapBlocksForMaps.mockResolvedValue([
      { mapId: 'map-a', characterId: 77 },
      { mapId: 'map-a', characterId: 78 },
    ]);
    mocks.resolveEntityNames.mockResolvedValue({
      '77': 'Spy',
      '42': 'Scout',
      '99': 'Signal Cartel',
    });

    await expect(listMapChromeData('user-1')).resolves.toEqual({
      maps: [
        { id: 'map-a', name: 'Alpha', role: 'admin' },
        { id: 'map-b', name: 'Bravo', role: 'viewer' },
      ],
      deletedMaps: [
        {
          id: 'map-deleted',
          name: 'Deleted',
          createdAt: new Date('2026-08-01T10:00:00.000Z'),
          creatorName: 'Mapper',
          role: 'admin',
          archivedAt: new Date('2026-08-12T10:00:00.000Z'),
          provenance: { kind: 'created' },
        },
      ],
      corporations: [
        { corporationId: 99, name: 'Signal Cartel' },
        { corporationId: 100, name: 'Corporation 100' },
      ],
      grantsByMapId: {
        'map-a': [
          {
            ownerType: 'character',
            ownerId: 42,
            role: 'editor',
            name: 'Scout',
          },
          {
            ownerType: 'corporation',
            ownerId: 100,
            role: 'viewer',
            name: 'Corporation 100',
          },
        ],
      },
      blocksByMapId: {
        'map-a': [
          { characterId: 77, name: 'Spy' },
          { characterId: 78, name: 'Character 78' },
        ],
      },
    });
    expect(mocks.getAuthorizedMapBlocksForMaps).toHaveBeenCalledWith(
      'user-1',
      { characterIds: [42, 43], corporationIds: [99, 100] },
      ['map-a'],
    );
    expect(mocks.listAuthorizedMapsForPrincipals).toHaveBeenCalledWith(
      'user-1',
      { characterIds: [42, 43], corporationIds: [99, 100] },
    );
    expect(mocks.listDeletedRestorableMapsForPrincipals).toHaveBeenCalledWith(
      'user-1',
      { characterIds: [42, 43], corporationIds: [99, 100] },
    );
    expect(mocks.getAuthorizedMapGrantsForMaps).toHaveBeenCalledWith(
      'user-1',
      { characterIds: [42, 43], corporationIds: [99, 100] },
      ['map-a'],
    );
    expect(mocks.resolveEntityNames).toHaveBeenCalledWith([99, 100, 42, 100, 77, 78], { interactive: true });
    expect(mocks.refreshAffiliationsWithOutcome).not.toHaveBeenCalled();
    // A chrome load drains the outbox opportunistically, sharing the coalesced visit drain.
    expect(mocks.after).toHaveBeenCalledExactlyOnceWith(mocks.reconcileAffiliationAccessOnVisit);
    expect(mocks.reconcileAffiliationAccessOnVisit).not.toHaveBeenCalled();
  });
});

describe('resolveMapPrincipals', () => {
  it('reads once and reuses character and fresh corporation principals', async () => {
    const rows = [affiliation(42, 99, new Date())];
    mocks.getUserAffiliations.mockResolvedValue(rows);

    await expect(resolveMapPrincipals('user-1')).resolves.toEqual({
      characterIds: [42],
      corporationIds: [99],
    });
    expect(mocks.refreshAffiliationsWithOutcome).not.toHaveBeenCalled();
    expect(mocks.getUserAffiliations).toHaveBeenCalledOnce();
    mocks.getUserAffiliations.mockResolvedValue([
      { ...affiliation(42, 99, new Date()), sharedAccessEligible: false },
      affiliation(43, 99, new Date()),
    ]);
    await expect(resolveMapPrincipals('user-1')).resolves.toEqual({
      characterIds: [43], corporationIds: [99],
    });
  });

  it('keeps character identity but fails closed on a stale corporation affiliation', async () => {
    mocks.getUserAffiliations.mockResolvedValue([
      affiliation(42, 99, new Date(Date.now() - 2 * 60 * 60 * 1000)),
    ]);

    await expect(resolveMapPrincipals('user-1')).resolves.toEqual({
      characterIds: [42],
      corporationIds: [],
    });
  });
});
