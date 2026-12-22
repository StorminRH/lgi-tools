import { and, eq, like, sql } from 'drizzle-orm';
import type { AnyPgDb } from '@/lib/db-types';
import { SDE_META_KEY_TREE_HASH } from './constants';
import { getSdeMetaValue } from './meta';
import { eveDataMeta, sdeUniverseAssets } from './schema';

const PREFIX = 'planner:';
type Key = number | 'search';

export async function readPlannerAsset(database: AnyPgDb, key: Key, format: string) {
  const [asset] = await database.select({ payload: sdeUniverseAssets.payload })
    .from(sdeUniverseAssets)
    .innerJoin(eveDataMeta, eq(eveDataMeta.key, SDE_META_KEY_TREE_HASH))
    .where(and(
      eq(sdeUniverseAssets.name, PREFIX + key),
      eq(sdeUniverseAssets.version, sql`${eveDataMeta.value} || ${format}`),
    ));
  return asset?.payload;
}

// Writers hold the ingest lock and use one transaction. Only replace the
// planner namespace. The final search row marks a complete set.
export async function beginPlannerAssets(tx: AnyPgDb, format: string) {
  const hash = await getSdeMetaValue(tx, SDE_META_KEY_TREE_HASH);
  if (!hash) throw new Error('Cannot prepare planner without resolved blueprint trees');
  const version = hash + format;
  const [existing] = await tx.select({ version: sdeUniverseAssets.version })
    .from(sdeUniverseAssets).where(eq(sdeUniverseAssets.name, PREFIX + 'search'));
  if (existing?.version === version) return null;

  await tx.delete(sdeUniverseAssets).where(like(sdeUniverseAssets.name, PREFIX + '%'));
  return (entries: { key: Key; payload: unknown }[]) => tx.insert(sdeUniverseAssets).values(
    entries.map(({ key, payload }) => ({ name: PREFIX + key, version, payload })),
  );
}
