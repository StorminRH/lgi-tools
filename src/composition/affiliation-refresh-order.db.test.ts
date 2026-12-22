import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createDbTestHarness,
  seedCharacter,
  seedEveAccount,
  seedUser,
} from '@/db/__tests__/support/db-test-harness';
import { mapAccess, maps } from '@/data/maps/schema';
import { refreshAffiliationsWithOutcome } from '@/platform/auth/affiliation';
import type { AffiliationFetchResult } from '@/platform/auth/affiliation-source';
import * as affiliationStore from '@/platform/auth/affiliation-store';
import { getUserAffiliations, readPendingMapAccessChanges } from '@/platform/auth/affiliation-store';
import { resolveUserCorpAccess } from './corp-access';
import { computeMapAccessClaims } from './map-access-projection';

const mocks = vi.hoisted(() => ({ fetch: vi.fn() }));
vi.mock('next/server', () => ({ after: vi.fn() }));
vi.mock('@/platform/auth/affiliation-source', () => ({ fetchAffiliations: mocks.fetch }));

const harness = await createDbTestHarness({
  schema: 'test_affiliation_refresh_order',
  tables: ['user', 'account', 'characters', 'esi_responses', 'maps', 'map_access', 'map_blocks', 'map_block_accounts', 'map_access_changes'],
  foreignKeys: [
    { table: 'account', column: 'user_id', refTable: 'user', refColumn: 'id', onDelete: 'cascade' },
    { table: 'maps', column: 'user_id', refTable: 'user', refColumn: 'id', onDelete: 'cascade' },
    { table: 'map_access', column: 'map_id', refTable: 'maps', refColumn: 'id', onDelete: 'cascade' },
    { table: 'map_blocks', column: 'map_id', refTable: 'maps', refColumn: 'id', onDelete: 'cascade' },
    { table: 'map_block_accounts', column: 'block_id', refTable: 'map_blocks', refColumn: 'id', onDelete: 'cascade' },
    { table: 'map_access_changes', column: 'map_id', refTable: 'maps', refColumn: 'id', onDelete: 'cascade' },
  ],
  steerDbProxy: true,
  resetBetweenTests: 'delete',
});

const CHARACTER_ID = 90000042;
const OLD_CORPORATION = 98000042;
const NEW_CORPORATION = 98000043;
const MAP_ID = '12345678-0000-4000-8000-123456789000';
const STARTED_AT = new Date('2026-09-15T12:00:00.000Z');
const NEWER_STARTED_AT = new Date(STARTED_AT.getTime() + 1_000);
const OLDER_STAMP = '2026-09-15 12:00:00.000000';
const NEWER_STAMP = '2026-09-15 12:00:01.000000';
const SAME_MS_FIRST = '2026-09-15 12:00:00.000001';
const SAME_MS_SECOND = '2026-09-15 12:00:00.000002';

function response(corporationId: number): AffiliationFetchResult {
  return {
    rows: [{ characterId: CHARACTER_ID, corporationId, allianceId: null, factionId: null }],
    transientFailure: false,
    answers: [],
  };
}

describe.skipIf(!harness.reachable)('affiliation refresh ordering (real Postgres)', () => {
  beforeEach(async () => {
    mocks.fetch.mockReset();
    await seedUser(harness.db, 'creator');
    await seedUser(harness.db, 'member');
    await seedCharacter(harness.db, CHARACTER_ID, {
      corporationId: OLD_CORPORATION,
      affiliationRefreshedAt: new Date(0),
    });
    await seedEveAccount(harness.db, { id: 'member-character', characterId: CHARACTER_ID, userId: 'member' }, { refreshToken: 'valid-refresh' });
    await harness.db.insert(maps).values({ id: MAP_ID, userId: 'creator', name: 'Refresh ordering' });
    await harness.db.insert(mapAccess).values({
      mapId: MAP_ID, ownerType: 'corporation', ownerId: OLD_CORPORATION, role: 'viewer',
    });
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(STARTED_AT);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it.each(['older first', 'newer first'] as const)(
    'keeps the newer observation and revoked map access when responses finish %s',
    async (order) => {
      const older = Promise.withResolvers<AffiliationFetchResult>();
      const newer = Promise.withResolvers<AffiliationFetchResult>();
      mocks.fetch.mockReturnValueOnce(older.promise).mockReturnValueOnce(newer.promise);
      vi.spyOn(affiliationStore, 'captureAffiliationObservedAt')
        .mockResolvedValueOnce(OLDER_STAMP)
        .mockResolvedValueOnce(NEWER_STAMP);
      const olderRefresh = refreshAffiliationsWithOutcome([CHARACTER_ID]);
      vi.setSystemTime(NEWER_STARTED_AT);
      const newerRefresh = refreshAffiliationsWithOutcome([CHARACTER_ID]);

      if (order === 'older first') {
        older.resolve(response(OLD_CORPORATION));
        expect((await olderRefresh).refreshed).toBe(1);
      }
      newer.resolve(response(NEW_CORPORATION));
      await expect(newerRefresh).resolves.toEqual({
        refreshed: 1, accessChanged: true, transientFailure: false, verifiedIds: new Set(),
      });
      const pending = await readPendingMapAccessChanges();
      expect(pending).toEqual([{ mapId: MAP_ID, version: expect.any(String) }]);

      if (order === 'newer first') {
        vi.setSystemTime(new Date(NEWER_STARTED_AT.getTime() + 5_000));
        older.resolve(response(OLD_CORPORATION));
        await expect(olderRefresh).resolves.toEqual({
          refreshed: 0, accessChanged: false, transientFailure: false, verifiedIds: new Set(),
        });
      }
      expect(await getUserAffiliations('member')).toEqual([{
        sharedAccessEligible: true,
        characterId: CHARACTER_ID,
        corporationId: NEW_CORPORATION,
        allianceId: null,
        factionId: null,
        refreshedAt: NEWER_STARTED_AT,
        expiresAt: null,
      }]);
      await expect(computeMapAccessClaims(MAP_ID)).resolves.toEqual([
        { userId: 'creator', roles: ['admin'] },
      ]);
      await expect(readPendingMapAccessChanges()).resolves.toEqual(pending);
    },
  );

  it('keeps the later-started observation when both refreshes capture the same millisecond', async () => {
    const first = Promise.withResolvers<AffiliationFetchResult>();
    const second = Promise.withResolvers<AffiliationFetchResult>();
    mocks.fetch.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    vi.spyOn(affiliationStore, 'captureAffiliationObservedAt')
      .mockResolvedValueOnce(SAME_MS_FIRST)
      .mockResolvedValueOnce(SAME_MS_SECOND);
    const firstRefresh = refreshAffiliationsWithOutcome([CHARACTER_ID]);
    const secondRefresh = refreshAffiliationsWithOutcome([CHARACTER_ID]);
    second.resolve(response(NEW_CORPORATION));
    await expect(secondRefresh).resolves.toEqual({
      refreshed: 1, accessChanged: true, transientFailure: false, verifiedIds: new Set(),
    });
    first.resolve(response(OLD_CORPORATION));
    await expect(firstRefresh).resolves.toEqual({
      refreshed: 0, accessChanged: false, transientFailure: false, verifiedIds: new Set(),
    });
    expect((await getUserAffiliations('member'))[0]).toMatchObject({
      corporationId: NEW_CORPORATION, refreshedAt: STARTED_AT,
    });
    await expect(computeMapAccessClaims(MAP_ID)).resolves.toEqual([
      { userId: 'creator', roles: ['admin'] },
    ]);
  });

  it('lets an already expired answer serve only the request that fetched it, so a transfer or a failed check shuts the next one out', async () => {
    const observe = vi.spyOn(affiliationStore, 'captureAffiliationObservedAt');
    const request = (seconds: number, corporationId: number | null) => {
      const at = STARTED_AT.getTime() + seconds * 1000;
      vi.setSystemTime(at);
      observe.mockResolvedValueOnce(new Date(at).toISOString().replace('T', ' ').replace('Z', ''));
      // What postStoredBatch stamps on an affiliation answer with no life left.
      const stamp = { expiresAt: at, lastModified: null, checkedAt: at };
      mocks.fetch.mockResolvedValueOnce(corporationId === null
        ? { rows: [], transientFailure: true, answers: [] }
        : { ...response(corporationId), answers: [{ characterIds: [CHARACTER_ID], stamp }] });
      return resolveUserCorpAccess('member');
    };

    expect((await request(0, OLD_CORPORATION)).corporationIds).toEqual([OLD_CORPORATION]);
    expect(await request(10, null)).toMatchObject({ corporationIds: [], refreshTransientFailure: true });
    expect((await request(20, NEW_CORPORATION)).corporationIds).toEqual([NEW_CORPORATION]);
    expect(mocks.fetch).toHaveBeenCalledTimes(3);
  });
});
