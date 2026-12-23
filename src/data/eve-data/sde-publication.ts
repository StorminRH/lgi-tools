import { eq, inArray, sql } from 'drizzle-orm';
import type { AnyPgDb } from '@/lib/db-types';
import {
  SDE_ASSET_IDENTITY, SDE_INSTALLED_RELEASE, SDE_META_KEY_FINGERPRINT, SDE_META_KEY_TREE_HASH,
  SDE_META_KEY_VERSION, SDE_PREVIOUS_RELEASE,
} from './constants';
import { eveDataMeta, sdeRollbackData } from './schema';
import { bumpSdeGeneration, recordSdeState } from './sde-state';
import { SDE_REFERENCE_TABLES } from './sde-tables';

const DATA = [...SDE_REFERENCE_TABLES, 'blueprint_trees', 'blueprint_flat_materials'];
const ACTIVE = [...DATA, 'sde_universe_assets'];
const IDENTITY = [
  SDE_META_KEY_VERSION, SDE_INSTALLED_RELEASE, SDE_ASSET_IDENTITY, SDE_META_KEY_FINGERPRINT, SDE_META_KEY_TREE_HASH,
];
const keys = sql.join(IDENTITY.map(key => sql`${key}`), sql`, `);

/** Every prepare query must use unqualified table names on this transaction.
 * Qualifying a live table bypasses the temporary search path. No public fallback:
 * even a missing candidate table must never send an importer TRUNCATE live. */
export async function beginCandidate(tx: AnyPgDb) {
  const [row] = await tx.execute<{ schema: string }>(sql`SELECT current_schema() AS schema`);
  if (!row?.schema) throw new Error('Missing active SDE schema');
  const live = sql.identifier(row.schema);
  for (const name of [...ACTIVE, 'eve_data_meta']) {
    const table = sql.identifier(name);
    await tx.execute(sql`CREATE TEMP TABLE ${table} (LIKE ${live}.${table} INCLUDING ALL) ON COMMIT DROP`);
  }
  await tx.execute(sql`SET LOCAL search_path TO pg_temp`);
  return live;
}

export async function clearBackup(tx: AnyPgDb) {
  await tx.delete(sdeRollbackData);
  await tx.delete(eveDataMeta).where(eq(eveDataMeta.key, SDE_PREVIOUS_RELEASE));
}

export async function retainActive(tx: AnyPgDb, release: string) {
  await tx.delete(sdeRollbackData);
  // Bound each JSON value and preserve bigint, JSONB and timestamps in Postgres.
  for (const name of [...DATA, 'eve_data_meta']) {
    const filter = name === 'eve_data_meta' ? sql`WHERE key IN (${keys})` : sql.empty();
    await tx.execute(sql`
      INSERT INTO sde_rollback_data (relation, data)
      SELECT ${name}, jsonb_agg(doc) FROM (
        SELECT to_jsonb(t) AS doc, (row_number() OVER () - 1) / 500 AS batch
        FROM ${sql.identifier(name)} t ${filter}
      ) rows GROUP BY batch
    `);
  }
  await recordSdeState(tx, { [SDE_PREVIOUS_RELEASE]: release });
}

export async function restoreRows(tx: AnyPgDb, live: ReturnType<typeof sql.identifier>) {
  for (const name of [...DATA, 'eve_data_meta']) {
    const table = sql.identifier(name);
    await tx.execute(sql`
      INSERT INTO ${table}
      SELECT r.* FROM ${live}.sde_rollback_data a
      CROSS JOIN LATERAL jsonb_populate_recordset(NULL::${table}, a.data) r
      WHERE a.relation = ${name}
    `);
  }
}

export async function activateCandidate(tx: AnyPgDb) {
  // Refuse new dependencies rather than cascading a deletion into owned data.
  const names = sql.join(ACTIVE.map(name => sql`${name}`), sql`, `);
  const [external] = await tx.execute(sql`
    SELECT conname FROM pg_constraint
    WHERE contype = 'f' AND confrelid IN (
      SELECT oid FROM pg_class WHERE relnamespace = current_schema()::regnamespace AND relname IN (${names})
    ) AND conrelid NOT IN (
      SELECT oid FROM pg_class WHERE relnamespace = current_schema()::regnamespace AND relname IN (${names})
    ) LIMIT 1
  `);
  if (external) throw new Error('Application foreign key depends on SDE tables');
  // DELETE retains old tuples for concurrent snapshots. Never swap table OIDs.
  for (const name of [...ACTIVE].reverse()) {
    await tx.execute(sql`DELETE FROM ${sql.identifier(name)}`);
  }
  for (const name of ACTIVE) {
    const table = sql.identifier(name);
    await tx.execute(sql`INSERT INTO ${table} SELECT * FROM pg_temp.${table}`);
  }
  await tx.delete(eveDataMeta).where(inArray(eveDataMeta.key, IDENTITY));
  await tx.execute(sql`INSERT INTO eve_data_meta SELECT * FROM pg_temp.eve_data_meta WHERE key IN (${keys})`);
  await bumpSdeGeneration(tx);
}

export async function keepStationNames(tx: AnyPgDb, live: ReturnType<typeof sql.identifier>) {
  await tx.execute(sql`
    UPDATE eve_npc_stations s SET name = old.name FROM ${live}.eve_npc_stations old
    WHERE s.id = old.id AND s.industry_capable AND s.name IS NULL AND old.name IS NOT NULL
      AND s.owner_id = old.owner_id AND s.solar_system_id = old.solar_system_id AND s.type_id = old.type_id
  `);
}
