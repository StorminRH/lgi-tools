import { eq, inArray, sql } from 'drizzle-orm';
import type { AnyPgDb, PostgresJsDb } from '@/lib/db-types';
import type { SdePipelineSummary } from '@/data/eve-data/api-contract';
import {
  SDE_BLOCKED_FINGERPRINT, SDE_INSTALLED_RELEASE, SDE_META_KEY_FINGERPRINT,
  SDE_META_KEY_TREE_HASH, SDE_META_KEY_VERSION,
  SDE_PREVIOUS_RELEASE, SDE_STATUS,
} from '@/data/eve-data/constants';
import { getSdeMetaValue } from '@/data/eve-data/meta';
import { eveDataMeta, sdeRollbackData } from '@/data/eve-data/schema';
import { bumpSdeGeneration, hasSdeData, readSdeState, recordSdeState } from '@/data/eve-data/sde-state';
import { SDE_REFERENCE_TABLES } from '@/data/eve-data/sde-tables';
import { validateSde } from '@/data/eve-data/sde-validation';
import { prepareBlueprints } from '@/features/industry-planner/prepared-blueprints';
import { configureSdePublication } from '@/db/sde-session';
import { ensureUniverseAssets, prepareUniverseAssets } from '@/data/eve-data/universe-assets';

// Publication is sequential. Mark each boundary once using a monotonic clock.
export function publicationTimings() {
  const phaseMs: SdePipelineSummary['phaseMs'] = {
    download: 0, prepare: 0, validate: 0, assets: 0, retain: 0, replace: 0,
  };
  let start = performance.now();
  return {
    phaseMs,
    finish(phase: keyof typeof phaseMs) {
      const now = performance.now();
      phaseMs[phase] = Math.round(now - start);
      start = now;
    },
  };
}

const DATA = [...SDE_REFERENCE_TABLES, 'blueprint_trees', 'blueprint_flat_materials'];
const ACTIVE = [...DATA, 'sde_universe_assets'];
const IDENTITY = [
  SDE_META_KEY_VERSION, SDE_INSTALLED_RELEASE, SDE_META_KEY_FINGERPRINT, SDE_META_KEY_TREE_HASH,
];
const keys = sql.join(IDENTITY.map(key => sql`${key}`), sql`, `);

/** Every prepare query must use unqualified table names on this transaction.
 * Qualifying a live table bypasses the temporary search path. No public fallback:
 * even a missing candidate table must never send an importer TRUNCATE live. */
async function beginCandidate(tx: AnyPgDb) {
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

async function clearBackup(tx: AnyPgDb) {
  await tx.delete(sdeRollbackData);
  await tx.delete(eveDataMeta).where(eq(eveDataMeta.key, SDE_PREVIOUS_RELEASE));
}

async function retainActive(tx: AnyPgDb, release: string) {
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

async function restoreRows(tx: AnyPgDb, live: ReturnType<typeof sql.identifier>) {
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

async function activateCandidate(tx: AnyPgDb) {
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

async function keepStationNames(tx: AnyPgDb, live: ReturnType<typeof sql.identifier>) {
  await tx.execute(sql`
    UPDATE eve_npc_stations s SET name = old.name FROM ${live}.eve_npc_stations old
    WHERE s.id = old.id AND s.industry_capable AND s.name IS NULL AND old.name IS NOT NULL
      AND s.owner_id = old.owner_id AND s.solar_system_id = old.solar_system_id AND s.type_id = old.type_id
  `);
}

async function validateCandidate(
  tx: AnyPgDb,
  live: ReturnType<typeof sql.identifier>,
  timer: ReturnType<typeof publicationTimings>,
  expected?: string,
) {
  timer.finish('prepare');
  const incoming = await readSdeState(tx);
  if (!incoming.build || !await hasSdeData(tx)) throw new Error('Incomplete SDE import');
  if (expected && expected !== (incoming.installed ?? incoming.build)) {
    throw new Error('Retained SDE identity mismatch');
  }
  await validateSde(tx);
  timer.finish('validate');
  await prepareUniverseAssets(tx);
  await prepareBlueprints(tx);
  timer.finish('assets');
  // Explicitly put pg_temp last. Omitting it implicitly searches it FIRST.
  await tx.execute(sql`SET LOCAL search_path TO ${live}, pg_temp`);
}

/** Both callers hold the ingest lock and own the outer transaction, including
 * registration of missing market types. */
export async function prepareCandidate<T>(tx: AnyPgDb, prepare: () => Promise<T>, timer = publicationTimings()) {
  const active = await readSdeState(tx);
  const live = await beginCandidate(tx);
  const result = await prepare();
  await keepStationNames(tx, live);
  await validateCandidate(tx, live, timer);

  if (active.build && await hasSdeData(tx)) {
    await retainActive(tx, active.installed ?? active.build);
  } else {
    // Repairing an incomplete installation must not expose an older backup.
    await clearBackup(tx);
  }
  timer.finish('retain');
  await activateCandidate(tx);
  timer.finish('replace');
  return result;
}

/** Restore uses only retained data and never reaches out to CCP. */
export async function restoreCandidate(tx: AnyPgDb) {
  const timer = publicationTimings();
  const previous = await getSdeMetaValue(tx, SDE_PREVIOUS_RELEASE);
  if (!previous) throw new Error('No retained SDE release');
  const active = await readSdeState(tx);
  const live = await beginCandidate(tx);
  await restoreRows(tx, live);
  await validateCandidate(tx, live, timer, previous);

  await clearBackup(tx);
  await recordSdeState(tx, {
    [SDE_STATUS]: 'held', [SDE_BLOCKED_FINGERPRINT]: active.fingerprint ?? '',
  });
  await activateCandidate(tx);
  timer.finish('replace');
  return timer.phaseMs;
}

/** Deployment already owns sdeIngest. Keep the active release, its timestamp
 * and the retained rollback copy intact when only a projection changes. */
export function ensureSdeAssets(db: PostgresJsDb) {
  return db.transaction(async tx => {
    await configureSdePublication(tx);
    const universe = await ensureUniverseAssets(tx);
    const planner = await prepareBlueprints(tx);
    if (universe || planner) await bumpSdeGeneration(tx);
    return { universe, planner };
  });
}
