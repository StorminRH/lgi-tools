import { and, eq, inArray } from 'drizzle-orm';
import { db } from '@/db';
import { insertInBatches, replaceOwnerSnapshot } from '@/db/snapshot-replace';
import type { CorpAssetEvidence } from '@/data/corp-holdings/placement';
import { getOrInsertComputed } from '@/lib/array';
import { ownerKeyWhere } from '@/lib/db-columns';
import type { AnyPgDb } from '@/lib/db-types';
import type { OwnedReadScope } from '@/platform/auth/corp-visibility';
import {
  type BlueprintRow,
  characterBlueprintInputs,
  type OwnedBlueprintMap,
  toOwnedBlueprintMap,
  visibleCorpBlueprintInputs,
} from './blueprint-map';
import type { OwnedBlueprint } from './esi-projection';
import type { OwnerKey } from '@/platform/owner-sync';
import { ownedBlueprints, ownedBlueprintSyncs } from './schema';

/** Uncached, in one query: each listed owner's blueprints of the given types; an owner with none is absent. */
async function listOwnerBlueprintRows(
  ownerType: OwnerKey['ownerType'],
  ownerIds: readonly number[],
  typeIds: readonly number[],
): Promise<Map<number, BlueprintRow[]>> {
  if (ownerIds.length === 0) return new Map();
  const rows = await db
    .select({
      ownerId: ownedBlueprints.ownerId,
      itemId: ownedBlueprints.itemId,
      typeId: ownedBlueprints.typeId,
      materialEfficiency: ownedBlueprints.materialEfficiency,
      timeEfficiency: ownedBlueprints.timeEfficiency,
      runs: ownedBlueprints.runs,
      locationId: ownedBlueprints.locationId,
      locationFlag: ownedBlueprints.locationFlag,
    })
    .from(ownedBlueprints)
    .where(and(
      eq(ownedBlueprints.ownerType, ownerType),
      inArray(ownedBlueprints.ownerId, [...ownerIds]),
      inArray(ownedBlueprints.typeId, [...typeIds]),
    ));
  const byOwner = new Map<number, BlueprintRow[]>();
  for (const { ownerId, ...row } of rows) getOrInsertComputed(byOwner, ownerId, () => []).push(row);
  return byOwner;
}

/** The best visible copy of each given blueprint type, personal and corporation. */
export async function getOwnedBlueprintMap(
  scope: OwnedReadScope,
  typeIds: readonly number[],
  evidenceByCorp: ReadonlyMap<number, CorpAssetEvidence | null>,
): Promise<OwnedBlueprintMap> {
  const [characters, corps] = await Promise.all([
    listOwnerBlueprintRows('character', scope.characterIds, typeIds),
    listOwnerBlueprintRows('corporation', scope.corps.map((grant) => grant.corporationId), typeIds),
  ]);
  return toOwnedBlueprintMap([
    ...scope.characterIds.flatMap((id) => characterBlueprintInputs(characters.get(id) ?? [], id)),
    ...scope.corps.flatMap((grant) => visibleCorpBlueprintInputs(
      corps.get(grant.corporationId) ?? [], grant, evidenceByCorp.get(grant.corporationId) ?? null,
    )),
  ]);
}

/**
 * Replace an owner's blueprints under its sync-row lock; a unique violation
 * is 'superseded' and changes nothing. An owner sync passes the transaction
 * its answers commit in, and its commit clears the cache tag afterwards.
 */
export async function saveOwnedBlueprints(
  owner: OwnerKey,
  rows: OwnedBlueprint[],
  etags: string[],
  options: { database?: AnyPgDb } = {},
): Promise<'saved' | 'superseded'> {
  const now = new Date();
  return replaceOwnerSnapshot({
    lock: (tx) => tx
      .insert(ownedBlueprintSyncs)
      .values({ ownerType: owner.ownerType, ownerId: owner.ownerId, lastRefreshedAt: now, pageEtags: etags })
      .onConflictDoUpdate({
        target: [ownedBlueprintSyncs.ownerType, ownedBlueprintSyncs.ownerId],
        set: { lastRefreshedAt: now, pageEtags: etags },
      }),
    replace: async (tx) => {
      await tx.delete(ownedBlueprints).where(ownerKeyWhere(ownedBlueprints, owner));
      await insertInBatches(tx, ownedBlueprints, rows.map((r) => ({
        ownerType: owner.ownerType,
        ownerId: owner.ownerId,
        itemId: r.item_id,
        typeId: r.type_id,
        materialEfficiency: r.material_efficiency,
        timeEfficiency: r.time_efficiency,
        runs: r.runs,
        quantity: r.quantity,
        locationId: r.location_id,
        locationFlag: r.location_flag,
      })));
    },
  }, options.database);
}

export async function stampBlueprintFresh(owner: OwnerKey): Promise<void> {
  await db
    .update(ownedBlueprintSyncs)
    .set({ lastRefreshedAt: new Date() })
    .where(ownerKeyWhere(ownedBlueprintSyncs, owner));
}
