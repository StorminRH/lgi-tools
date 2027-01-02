import { cacheLife, cacheTag } from 'next/cache';
import { corpAssetsKey } from '@/data/corp-holdings/keys';
import { buildHoldingIndex, type CorpAssetEvidence, type CorpAssetItem, parseCorpAssetItems } from '@/data/corp-holdings/placement';
import { decryptSnapshotBody } from '@/data/esi-snapshots/crypto';
import { readCorpAssetSnapshots } from '@/data/esi-snapshots/queries';
import { datasetTag, storedExpiry, untilExpires } from '@/data/esi-store';
import { ownedResourcePath } from '@/platform/owner-sync';
import { OWNED_ASSETS_RESOURCE } from './refresh';

/** The items of one stored source body; null when it is gone, not this corporation's, or does not parse. */
async function readSnapshotItems(corporationId: number, snapshotId: number): Promise<CorpAssetItem[] | null> {
  const endpoint = ownedResourcePath(OWNED_ASSETS_RESOURCE, { ownerType: 'corporation', ownerId: corporationId });
  const [snapshot] = await readCorpAssetSnapshots(corporationId, endpoint, [snapshotId]);
  if (snapshot === undefined) return null;
  const body = decryptSnapshotBody(snapshot.bodyCiphertext);
  return Array.isArray(body) ? parseCorpAssetItems(body) : null;
}

/**
 * Assets and blueprints share one placement index and the item fields needed
 * to verify identity and location. The decrypted source stays out of the cache.
 */
export async function getSnapshotEvidence(corporationId: number, snapshotId: number): Promise<CorpAssetEvidence | null> {
  'use cache: remote';
  const key = corpAssetsKey(corporationId);
  cacheTag(datasetTag(key));
  const [items, expiresAt] = await Promise.all([readSnapshotItems(corporationId, snapshotId), storedExpiry([key])]);
  cacheLife(untilExpires(expiresAt));
  return items === null ? null : { corporationId, index: buildHoldingIndex(items), items };
}
