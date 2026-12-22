import { and, eq, like, sql } from 'drizzle-orm';
import type { AnyPgDb } from '@/lib/db-types';
import { SDE_META_KEY_TREE_HASH } from './constants';
import { getSdeMetaValue } from './meta';
import { eveDataMeta, sdeUniverseAssets } from './schema';

const PREFIX = 'planner:';

// Change whenever the stored planner output changes. The golden check in
// industry-planner/queries.db.test.ts fails until it does.
export const PLANNER_FORMAT = '+p2';

/** The final search row marks a complete set. Derived from the rows, so a
 * worker killed before preparation still reads as pending. */
export const plannerPending = sql<boolean>`NOT EXISTS (
  SELECT 1 FROM ${sdeUniverseAssets} JOIN ${eveDataMeta} tree ON tree.key = ${SDE_META_KEY_TREE_HASH}
  WHERE ${sdeUniverseAssets.name} = ${PREFIX + 'search'}
    AND ${sdeUniverseAssets.version} = tree.value || ${PLANNER_FORMAT}::text
)`;

export async function readPlannerAsset(database: AnyPgDb, key: number | 'search') {
  const [asset] = await database.select({ payload: sdeUniverseAssets.payload })
    .from(sdeUniverseAssets)
    .innerJoin(eveDataMeta, eq(eveDataMeta.key, SDE_META_KEY_TREE_HASH))
    .where(and(
      eq(sdeUniverseAssets.name, PREFIX + key),
      eq(sdeUniverseAssets.version, sql`${eveDataMeta.value} || ${PLANNER_FORMAT}::text`),
    ));
  return asset?.payload;
}

// Writers hold the ingest lock and use one transaction. Only replace the
// planner namespace. The final search row marks a complete set.
export async function beginPlannerAssets(tx: AnyPgDb) {
  const hash = await getSdeMetaValue(tx, SDE_META_KEY_TREE_HASH);
  // An empty database has nothing to prepare until its first import.
  if (!hash) return null;
  const version = hash + PLANNER_FORMAT;
  const [existing] = await tx.select({ version: sdeUniverseAssets.version })
    .from(sdeUniverseAssets).where(eq(sdeUniverseAssets.name, PREFIX + 'search'));
  if (existing?.version === version) return null;

  await tx.delete(sdeUniverseAssets).where(like(sdeUniverseAssets.name, PREFIX + '%'));
  return (entries: { key: number | 'search'; payload: unknown }[]) => tx.insert(sdeUniverseAssets).values(
    entries.map(({ key, payload }) => ({ name: PREFIX + key, version, payload })),
  );
}
