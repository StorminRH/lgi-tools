import { eq, inArray, sql } from 'drizzle-orm';
import type { AnyPgDb } from '@/lib/db-types';
import {
  SDE_BLOCKED_FINGERPRINT, SDE_GENERATION, SDE_INSTALLED_RELEASE, SDE_META_KEY_FINGERPRINT, SDE_INVALIDATED_GENERATION, SDE_INVALIDATED_STATUS_REVISION,
  SDE_META_KEY_LATEST_PUBLISHED, SDE_META_KEY_VERSION, SDE_PUBLISHED_RELEASE, SDE_STATUS, SDE_STATUS_REVISION,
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

async function bump(tx: AnyPgDb, key: string) {
  await tx.insert(eveDataMeta).values({ key, value: '1' })
    .onConflictDoUpdate({
      target: eveDataMeta.key,
      set: { value: sql`(${eveDataMeta.value}::bigint + 1)::text`, updatedAt: new Date() },
    });
}

// A generation belongs to the live database, never to the retained identity.
export function bumpSdeGeneration(tx: AnyPgDb) {
  return bump(tx, SDE_GENERATION);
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

/** The only writer of the status, under the ingest lock. A change that readers
 * show advances the revision in the same transaction, so its expiry stays
 * pending even if a later write restores what they showed before. */
export async function recordSdeStatus(
  tx: AnyPgDb,
  values: Record<string, string> & { [SDE_STATUS]: string },
): Promise<void> {
  const [before] = await tx.select({ status: eveDataMeta.value }).from(eveDataMeta).where(eq(eveDataMeta.key, SDE_STATUS));
  await recordSdeState(tx, values);
  if (before === undefined || (before.status === 'current') !== (values[SDE_STATUS] === 'current')) {
    await bump(tx, SDE_STATUS_REVISION);
  }
}

export function publication(manifest: SdeManifest, status: 'pending' | 'failed' | 'current' | 'held') {
  return {
    [SDE_META_KEY_LATEST_PUBLISHED]: manifest.build,
    [SDE_PUBLISHED_RELEASE]: manifest.release,
    [SDE_STATUS]: status,
  };
}

/** What is live, and what caches were last expired for. */
export async function readSdeGenerations(db: AnyPgDb) {
  const rows = await db.select().from(eveDataMeta).where(inArray(eveDataMeta.key, [
    SDE_GENERATION, SDE_INVALIDATED_GENERATION, SDE_STATUS_REVISION, SDE_INVALIDATED_STATUS_REVISION,
  ]));
  const meta = new Map(rows.map(row => [row.key, row.value]));
  return {
    generation: meta.get(SDE_GENERATION), invalidated: meta.get(SDE_INVALIDATED_GENERATION),
    statusRevision: meta.get(SDE_STATUS_REVISION), invalidatedStatus: meta.get(SDE_INVALIDATED_STATUS_REVISION),
  };
}

export type SdeGenerations = Partial<Awaited<ReturnType<typeof readSdeGenerations>>>;

/** Which cached reads are out of date: everything built from the data, or only the status. */
export function pendingSdeExpiry({ generation, invalidated, statusRevision, invalidatedStatus }: SdeGenerations) {
  if (generation && generation !== invalidated) return 'data';
  return statusRevision && statusRevision !== invalidatedStatus ? 'status' : null;
}

/** Response cleanup can outlive the ingest lock. Serialize with the writer
 * and discard late acknowledgements, even after a newer expiry succeeds. */
async function acknowledge(db: AnyPgDb, key: string, invalidatedKey: string, observed: string | undefined): Promise<void> {
  if (!observed) return;
  await db.execute(sql`
    WITH live AS (
      SELECT value FROM eve_data_meta WHERE key = ${key} AND value = ${observed} FOR UPDATE
    )
    INSERT INTO eve_data_meta (key, value)
    SELECT ${invalidatedKey}, value FROM live
    ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = now()
  `);
}

/** Acknowledges an expiry of everything pending when `observed` was read. The data tag covers the status too. */
export async function recordExpiry(db: AnyPgDb, { generation, statusRevision }: SdeGenerations): Promise<void> {
  await acknowledge(db, SDE_GENERATION, SDE_INVALIDATED_GENERATION, generation);
  await acknowledge(db, SDE_STATUS_REVISION, SDE_INVALIDATED_STATUS_REVISION, statusRevision);
}
