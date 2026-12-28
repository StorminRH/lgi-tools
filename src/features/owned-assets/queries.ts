import { and, eq, inArray } from 'drizzle-orm';
import { cacheLife, cacheTag } from 'next/cache';
import { datasetTag, storedExpiry, untilExpires } from '@/data/esi-store';
import { db } from '@/db';
import { insertInBatches, replaceOwnerSnapshot } from '@/db/snapshot-replace';
import { ownerKeyWhere } from '@/lib/db-columns';
import type { AnyPgDb } from '@/lib/db-types';
import { getOrInsertComputed } from '@/lib/array';
import {
  buildHoldingIndex,
  type CorpAssetEvidence,
  type CorpAssetItem,
  type HoldingIndex,
  parseCorpAssetItems,
} from '@/data/corp-holdings/placement';
import { replaceHoldingNodes } from '@/data/corp-holdings/queries';
import { decryptSnapshotBody } from '@/data/esi-snapshots/crypto';
import { readCorpAssetSnapshots } from '@/data/esi-snapshots/queries';
import { type CorpGrant, type OwnedReadScope } from '@/platform/auth/corp-visibility';
import {
  type AssetMapInput,
  type AssetRow,
  buildOwnedAssetMap,
  characterAssetInputs,
  type OwnedAssetMap,
  visibleCorpAssetInputs,
} from './asset-map';
import type { OwnedAsset } from './esi-projection';
import { ownedAssetsKey } from './keys';
import { type OwnerKey, ownedResourcePath, type PagedOwnerSyncState } from '@/platform/owner-sync';
import { OWNED_ASSETS_RESOURCE } from './refresh';
import { ownedAssets, ownedAssetSyncs } from './schema';

const assetRowColumns = {
  typeId: ownedAssets.typeId,
  quantity: ownedAssets.quantity,
  locationId: ownedAssets.locationId,
  locationFlag: ownedAssets.locationFlag,
  locationType: ownedAssets.locationType,
};

const holdsType = (typeIds: readonly number[] | undefined) =>
  typeIds === undefined ? undefined : inArray(ownedAssets.typeId, [...typeIds]);

/**
 * Uncached, in one query: the stored asset rows of each listed character,
 * all of them for valuation or only the given types; a character with none is absent.
 */
export async function listCharacterAssetRows(
  characterIds: readonly number[],
  typeIds?: readonly number[],
): Promise<Map<number, AssetRow[]>> {
  if (characterIds.length === 0) return new Map();
  const rows = await db
    .select({ ownerId: ownedAssets.ownerId, ...assetRowColumns })
    .from(ownedAssets)
    .where(and(
      eq(ownedAssets.ownerType, 'character'),
      inArray(ownedAssets.ownerId, [...characterIds]),
      holdsType(typeIds),
    ));
  const byOwner = new Map<number, AssetRow[]>();
  for (const { ownerId, ...row } of rows) getOrInsertComputed(byOwner, ownerId, () => []).push(row);
  return byOwner;
}

async function characterInputs(characterIds: readonly number[], typeIds: readonly number[]): Promise<AssetMapInput[]> {
  const byOwner = await listCharacterAssetRows(characterIds, typeIds);
  return characterIds.flatMap((id) => characterAssetInputs(byOwner.get(id) ?? [], id));
}

function corpOwner(corporationId: number): OwnerKey {
  return { ownerType: 'corporation', ownerId: corporationId };
}

/** The items of one stored source body; null when it is gone, not this corporation's, or does not parse. */
async function readSnapshotItems(corporationId: number, snapshotId: number): Promise<CorpAssetItem[] | null> {
  const endpoint = ownedResourcePath(OWNED_ASSETS_RESOURCE, corpOwner(corporationId));
  const [snapshot] = await readCorpAssetSnapshots(corporationId, endpoint, [snapshotId]);
  if (snapshot === undefined) return null;
  const body = decryptSnapshotBody(snapshot.bodyCiphertext);
  return Array.isArray(body) ? parseCorpAssetItems(body) : null;
}

/**
 * Where everything in one source body sits. A body never changes, so its id
 * keys the entry and rows always meet the index they were published with.
 */
async function getSnapshotIndex(corporationId: number, snapshotId: number): Promise<HoldingIndex | null> {
  'use cache: remote';
  const key = ownedAssetsKey(corpOwner(corporationId));
  cacheTag(datasetTag(key));
  const [items, expiresAt] = await Promise.all([readSnapshotItems(corporationId, snapshotId), storedExpiry([key])]);
  cacheLife(untilExpires(expiresAt));
  return items === null ? null : buildHoldingIndex(items);
}

/**
 * The corporation's placement evidence for the given types, sorted by the
 * caller; null unless one complete source body backs every stored row.
 */
export async function getCorpAssetEvidence(
  corporationId: number,
  typeIds: readonly number[],
): Promise<CorpAssetEvidence | null> {
  'use cache: remote';
  const owner = corpOwner(corporationId);
  const key = ownedAssetsKey(owner);
  cacheTag(datasetTag(key));
  const [sources, expiresAt] = await Promise.all([
    db.selectDistinct({ snapshotId: ownedAssets.snapshotId }).from(ownedAssets).where(ownerKeyWhere(ownedAssets, owner)),
    storedExpiry([key]),
  ]);
  cacheLife(untilExpires(expiresAt));
  const snapshotId = sources.length === 1 ? sources[0]!.snapshotId : null;
  const items = snapshotId === null ? null : await readSnapshotItems(corporationId, snapshotId);
  if (items === null) return null;
  const wanted = new Set(typeIds);
  return { corporationId, index: buildHoldingIndex(items), items: items.filter((item) => wanted.has(item.typeId)) };
}

async function corpInputs(grant: CorpGrant, typeIds: readonly number[]): Promise<AssetMapInput[]> {
  const rows = await db
    .select({ snapshotId: ownedAssets.snapshotId, ...assetRowColumns })
    .from(ownedAssets)
    .where(and(ownerKeyWhere(ownedAssets, corpOwner(grant.corporationId)), holdsType(typeIds)));
  const bySnapshot = new Map<number, AssetRow[]>();
  for (const { snapshotId, ...row } of rows) {
    if (snapshotId !== null) getOrInsertComputed(bySnapshot, snapshotId, () => []).push(row);
  }
  const inputs = await Promise.all([...bySnapshot].map(async ([snapshotId, held]) => {
    const index = await getSnapshotIndex(grant.corporationId, snapshotId);
    return index === null ? [] : visibleCorpAssetInputs(held, { ...grant, context: { ...grant.context, index } });
  }));
  return inputs.flat();
}

export async function getOwnedAssetMap(scope: OwnedReadScope, typeIds: number[]): Promise<OwnedAssetMap> {
  const [characters, corps] = await Promise.all([
    characterInputs(scope.characterIds, typeIds),
    Promise.all(scope.corps.map((grant) => corpInputs(grant, typeIds))),
  ]);
  return buildOwnedAssetMap([...characters, ...corps.flat()]);
}

const syncStateColumns = {
  lastRefreshedAt: ownedAssetSyncs.lastRefreshedAt,
};

/**
 * Uncached, in one query: each listed character's asset sync state; a character with no row is absent.
 * The owner-type filter keeps a corporation that shares a numeric id out of the result.
 */
export async function listCharacterAssetSyncStates(
  characterIds: number[],
): Promise<Map<number, PagedOwnerSyncState>> {
  if (characterIds.length === 0) return new Map();
  const rows = await db
    .select({ ownerId: ownedAssetSyncs.ownerId, ...syncStateColumns })
    .from(ownedAssetSyncs)
    .where(and(eq(ownedAssetSyncs.ownerType, 'character'), inArray(ownedAssetSyncs.ownerId, characterIds)));
  return new Map(rows.map(({ ownerId, ...state }) => [ownerId, state]));
}

/** Upsert the owner's sync row with the new etags: the first step of every replace, and the lock it holds. */
function upsertAssetSync(owner: OwnerKey, etags: string[], now: Date) {
  return (tx: AnyPgDb) => tx
    .insert(ownedAssetSyncs)
    .values({ ownerType: owner.ownerType, ownerId: owner.ownerId, lastRefreshedAt: now, pageEtags: etags })
    .onConflictDoUpdate({
      target: [ownedAssetSyncs.ownerType, ownedAssetSyncs.ownerId],
      set: { lastRefreshedAt: now, pageEtags: etags },
    });
}

/** Delete and re-insert the owner's rows on the caller's transaction. */
async function replaceOwnerAssetRows(
  tx: AnyPgDb,
  owner: OwnerKey,
  rows: OwnedAsset[],
  snapshotId: number | null,
): Promise<void> {
  await tx.delete(ownedAssets).where(ownerKeyWhere(ownedAssets, owner));
  await insertInBatches(tx, ownedAssets, rows.map((r) => ({
    ownerType: owner.ownerType,
    ownerId: owner.ownerId,
    typeId: r.type_id,
    quantity: r.quantity,
    locationId: r.location_id,
    locationFlag: r.location_flag,
    locationType: r.location_type,
    snapshotId,
  })));
}

/**
 * Publish a character's assets under its sync-row lock; a unique violation
 * is 'superseded' and changes nothing. An owner sync passes the transaction
 * its answers commit in, and its commit clears the cache tag.
 */
export function saveOwnedAssets(
  owner: OwnerKey,
  rows: OwnedAsset[],
  etags: string[],
  database?: AnyPgDb,
): Promise<'saved' | 'superseded'> {
  return replaceOwnerSnapshot({
    lock: upsertAssetSync(owner, etags, new Date()),
    replace: (tx) => replaceOwnerAssetRows(tx, owner, rows, null),
  }, database);
}

export async function stampOwnerFresh(owner: OwnerKey): Promise<void> {
  await db
    .update(ownedAssetSyncs)
    .set({ lastRefreshedAt: new Date() })
    .where(ownerKeyWhere(ownedAssetSyncs, owner));
}

/** Publish corporation contents and placement nodes under one serialized commit; the sync's commit clears the tag. */
export function saveCorpOwnedAssets(
  corporationId: number,
  index: HoldingIndex,
  rows: OwnedAsset[],
  etags: string[],
  snapshotId: number,
  options: { database?: AnyPgDb } = {},
): Promise<'saved' | 'superseded'> {
  const owner = { ownerType: 'corporation', ownerId: corporationId } as const;
  const refreshedAt = new Date();
  return replaceOwnerSnapshot({
    lock: upsertAssetSync(owner, etags, refreshedAt),
    replace: async (tx) => {
      await replaceHoldingNodes(tx, corporationId, index, refreshedAt);
      await replaceOwnerAssetRows(tx, owner, rows, snapshotId);
    },
  }, options.database);
}
