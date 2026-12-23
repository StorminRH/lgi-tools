import { inArray, sql } from 'drizzle-orm';
import type { AnyPgDb } from '@/lib/db-types';
import {
  SDE_BLOCKED_FINGERPRINT, SDE_GENERATION, SDE_INSTALLED_RELEASE, SDE_META_KEY_FINGERPRINT, SDE_INVALIDATED_GENERATION, SDE_INVALIDATED_STATUS,
  SDE_META_KEY_LATEST_PUBLISHED, SDE_META_KEY_VERSION, SDE_PUBLISHED_RELEASE, SDE_STATUS,
} from './constants';
import type { SdeManifest } from './http-manifest';
import { eveDataMeta } from './schema';

/** Check actual outputs even on a matching release. CI seed dumps only
 * contain the reference tables, so derived trees are optional there. */
export async function hasSdeData(db: AnyPgDb, rawOnly = false): Promise<boolean> {
  const [row] = await db.execute(sql`
    SELECT EXISTS (SELECT FROM eve_categories)
      AND EXISTS (SELECT FROM eve_groups)
      AND EXISTS (SELECT FROM eve_types)
      AND EXISTS (SELECT FROM dgm_attribute_types)
      AND EXISTS (SELECT FROM type_dogma)
      AND EXISTS (SELECT FROM industry_blueprints)
      AND EXISTS (SELECT FROM industry_target_filters)
      AND EXISTS (SELECT FROM industry_modifiers)
      AND EXISTS (SELECT FROM industry_assembly_lines)
      AND EXISTS (SELECT FROM industry_installation_types)
      AND EXISTS (SELECT FROM eve_regions)
      AND EXISTS (SELECT FROM eve_constellations)
      AND EXISTS (SELECT FROM eve_solar_systems)
      AND EXISTS (SELECT FROM eve_station_operations)
      AND EXISTS (SELECT FROM eve_npc_stations)
      AND EXISTS (SELECT FROM eve_system_jumps)
      AND (${rawOnly} OR (
        EXISTS (SELECT FROM blueprint_trees)
        AND EXISTS (SELECT FROM blueprint_flat_materials)
      )) AS complete
  `);
  return row?.complete === true;
}

// A generation belongs to the live database, never to the retained identity.
export async function bumpSdeGeneration(tx: AnyPgDb) {
  await tx.insert(eveDataMeta).values({ key: SDE_GENERATION, value: '1' })
    .onConflictDoUpdate({
      target: eveDataMeta.key,
      set: { value: sql`(${eveDataMeta.value}::bigint + 1)::text`, updatedAt: new Date() },
    });
}

export async function readSdeState(db: AnyPgDb) {
  const rows = await db.select().from(eveDataMeta);
  const meta = new Map(rows.map(row => [row.key, row.value]));
  return {
    blocked: meta.get(SDE_BLOCKED_FINGERPRINT),
    build: meta.get(SDE_META_KEY_VERSION) ?? null,
    installed: meta.get(SDE_INSTALLED_RELEASE),
    fingerprint: meta.get(SDE_META_KEY_FINGERPRINT),
    published: meta.get(SDE_PUBLISHED_RELEASE),
    latest: meta.get(SDE_META_KEY_LATEST_PUBLISHED),
    status: meta.get(SDE_STATUS),
  };
}

export function decide(state: Awaited<ReturnType<typeof readSdeState>>, manifest: SdeManifest, complete: boolean) {
  if (!complete || !state.build || !state.installed || state.fingerprint !== manifest.fingerprint) {
    return 'import';
  }
  if (state.status !== 'current' || state.published !== manifest.release) return 'acknowledge';
  return 'skip';
}

export async function recordSdeState(
  db: AnyPgDb,
  values: Record<string, string>,
): Promise<void> {
  const updatedAt = new Date();
  await db.insert(eveDataMeta)
    .values(Object.entries(values).map(([key, value]) => ({ key, value, updatedAt })))
    .onConflictDoUpdate({
      target: eveDataMeta.key,
      set: { value: sql`excluded.value`, updatedAt },
    });
}

export function publication(manifest: SdeManifest, status: 'pending' | 'failed' | 'current' | 'held') {
  return {
    [SDE_META_KEY_LATEST_PUBLISHED]: manifest.build,
    [SDE_PUBLISHED_RELEASE]: manifest.release,
    [SDE_STATUS]: status,
  };
}

/** What is live and what caches were last expired for. `displayed` is all that
 * readers show of the status: whether the installation is current. */
export async function readSdeGenerations(db: AnyPgDb) {
  const rows = await db.select().from(eveDataMeta)
    .where(inArray(eveDataMeta.key, [SDE_GENERATION, SDE_INVALIDATED_GENERATION, SDE_STATUS, SDE_INVALIDATED_STATUS]));
  const meta = new Map(rows.map(row => [row.key, row.value]));
  const status = meta.get(SDE_STATUS);
  return {
    generation: meta.get(SDE_GENERATION), invalidated: meta.get(SDE_INVALIDATED_GENERATION),
    displayed: status === undefined ? undefined : String(status === 'current'),
    invalidatedStatus: meta.get(SDE_INVALIDATED_STATUS),
  };
}

export type SdeGenerations = Partial<Awaited<ReturnType<typeof readSdeGenerations>>>;

/** Which cached reads are out of date: everything built from the data, or only the status. */
export function pendingSdeExpiry({ generation, invalidated, displayed, invalidatedStatus }: SdeGenerations) {
  if (generation && generation !== invalidated) return 'data';
  return displayed !== undefined && displayed !== invalidatedStatus ? 'status' : null;
}

/** A status that changed again since `observed` was read stays pending. */
export async function recordExpiredStatus(db: AnyPgDb, observed: string | undefined): Promise<void> {
  if (observed === undefined || (await readSdeGenerations(db)).displayed !== observed) return;
  await recordSdeState(db, { [SDE_INVALIDATED_STATUS]: observed });
}

/** Response cleanup can outlive the ingest lock. Serialize with the writer
 * and discard late acknowledgements, even after a newer expiry succeeds. */
export async function recordExpiredGeneration(db: AnyPgDb, observed: string): Promise<void> {
  await db.execute(sql`
    WITH current_generation AS (
      SELECT value FROM eve_data_meta WHERE key = ${SDE_GENERATION} AND value = ${observed} FOR UPDATE
    )
    INSERT INTO eve_data_meta (key, value)
    SELECT ${SDE_INVALIDATED_GENERATION}, value FROM current_generation
    ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = now()
  `);
}
