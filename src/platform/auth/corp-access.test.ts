import { expect, test } from 'vitest';
import type { CachedAffiliation } from './affiliation-store';
import { createCorpAccessSnapshot, inResolvedCorps } from './corp-access';

const NOW = new Date('2026-09-15T12:00:00Z');
const UNEXPIRED = new Date(NOW.getTime() + 60 * 60_000);
const EXPIRED = new Date(NOW.getTime() - 1);

function row(characterId: number, corporationId: number | null, expiresAt: Date | null = UNEXPIRED): CachedAffiliation {
  return { sharedAccessEligible: true, characterId, corporationId, allianceId: null, factionId: null, refreshedAt: NOW, expiresAt };
}

test('groups unexpired members, drops expired, unrecorded and null corps, treats the expiry instant as expired, and freezes the snapshot', () => {
  const members = createCorpAccessSnapshot('u1', [row(101, 2000), row(102, 2000), row(103, null)], undefined, NOW.getTime());
  expect(members.allCharacterIds).toEqual([101, 102, 103]);
  expect(members.corporationIds).toEqual([2000]);
  expect(members.characterIdsByCorporation[2000]).toEqual([101, 102]);
  expect(members.refreshTransientFailure).toBe(false);
  expect(members.resolvedAt).toBe(NOW.getTime());

  const stale = createCorpAccessSnapshot('u1', [row(101, 2000, EXPIRED), row(102, null), row(103, 3000), row(104, 4000, null)], undefined, NOW.getTime());
  expect(stale.allCharacterIds).toEqual([101, 102, 103, 104]);
  expect(stale.corporationIds).toEqual([3000]);
  expect(stale.characterIdsByCorporation[2000]).toBeUndefined();
  expect(stale.characterIdsByCorporation[3000]).toEqual([103]);

  const boundary = createCorpAccessSnapshot('u1', [row(101, 2000, NOW)], undefined, NOW.getTime());
  expect(boundary.corporationIds).toEqual([]);

  expect(Object.isFrozen(members)).toBe(true);
  expect(Object.isFrozen(members.allCharacterIds)).toBe(true);
  expect(Object.isFrozen(members.corporationIds)).toBe(true);
  expect(Object.isFrozen(members.characterIdsByCorporation)).toBe(true);
  expect(Object.isFrozen(members.characterIdsByCorporation[2000])).toBe(true);
});

test('moves each character to its resolved corporation and keeps the listed one where none resolved', () => {
  const listed = [
    { characterId: 101, corporationId: null },
    { characterId: 102, corporationId: 2000 },
    { characterId: 103, corporationId: 2000 },
  ];
  expect(inResolvedCorps(listed, { characterIdsByCorporation: { 3000: [101, 102] } })).toEqual([
    { characterId: 101, corporationId: 3000 },
    { characterId: 102, corporationId: 3000 },
    { characterId: 103, corporationId: 2000 },
  ]);
});

test('grants an expired affiliation only to the request that has just verified it', () => {
  const rows = [row(101, 2000, EXPIRED), row(102, 3000, EXPIRED), row(103, null, EXPIRED)];
  const verifying = createCorpAccessSnapshot('u1', rows, { transientFailure: true, verifiedIds: new Set([101, 103]) }, NOW.getTime());
  expect(verifying.corporationIds).toEqual([2000]);
  expect(verifying.refreshTransientFailure).toBe(true);
  expect(createCorpAccessSnapshot('u1', rows, undefined, NOW.getTime()).corporationIds).toEqual([]);
});

test('excludes disconnected shared principals while retaining personal identity and another valid corp member', () => {
  const alice = { ...row(101, 2000), sharedAccessEligible: false };
  const bob = row(102, 2000);
  const snapshot = createCorpAccessSnapshot('u1', [alice, bob], undefined, NOW.getTime());
  expect(snapshot.allCharacterIds).toEqual([101, 102]);
  expect(snapshot.authorizedCharacterIds).toEqual([102]);
  expect(snapshot.characterIdsByCorporation[2000]).toEqual([102]);
  expect(snapshot.corporationIds).toEqual([2000]);
  const disconnected = createCorpAccessSnapshot('u1', [alice], undefined, NOW.getTime());
  expect(disconnected.allCharacterIds).toEqual([101]);
  expect(disconnected.authorizedCharacterIds).toEqual([]);
  expect(disconnected.corporationIds).toEqual([]);
});
