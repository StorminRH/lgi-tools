import { and, eq, isNotNull, sql } from 'drizzle-orm';
import { chunk } from '@/lib/array';
import type { AnyPgDb } from '@/lib/db-types';
import { isTimeoutError } from '@/lib/error-chain';
import { EsiBudgetExhaustedError, EsiServerError } from '@/platform/esi';
import { SDE_INSTALLED_RELEASE, SDE_STATION_NAMES_CHECKED } from './constants';
import { getSdeMetaValue } from './meta';
import { eveNpcStations } from './schema';
import { recordSdeState } from './sde-state';
import type { UniverseDataset } from './universe';
import { postUniverseNames } from './universe-names';

const ESI_UNIVERSE_NAMES_POST_MAX = 1000;
/** No batch starts later than this after the first, so names never hold an import up for long. */
const NAMES_BUDGET_MS = 20_000;
/** How often names already held are read again, to catch a station CCP renamed. */
const RECHECK_NAMES_MS = 7 * 24 * 60 * 60 * 1000;

export interface NameAnswers {
  readonly names: ReadonlyMap<number, string>;
  /** Batches answered, failed, and never sent because an earlier one said to stop. */
  readonly batches: { readonly answered: number; readonly failed: number; readonly skipped: number };
}

/** The next batch would meet the same answer: ESI is down, not answering, or refusing us. */
function stopsBatches(error: unknown): boolean {
  return error instanceof EsiServerError || error instanceof EsiBudgetExhaustedError || isTimeoutError(error);
}

async function askBatch(ids: readonly number[], names: Map<number, string>): Promise<void> {
  const requested = new Set(ids);
  const posted = await postUniverseNames(ids);
  if (!posted.ok) throw new Error(`ESI /universe/names/ ${posted.status}`);
  for (const row of posted.data) {
    if (row.category !== 'station' || !row.name.trim() || !requested.delete(row.id)) continue;
    names.set(row.id, row.name);
  }
}

/** Asks for each group's ids in order, never mixing groups in one call. Every answered batch counts, whatever fails after it. */
async function askStationNames(groups: readonly (readonly number[])[]): Promise<NameAnswers> {
  const batches = groups.flatMap(ids => chunk([...ids], ESI_UNIVERSE_NAMES_POST_MAX));
  const names = new Map<number, string>();
  const deadline = performance.now() + NAMES_BUDGET_MS;
  let answered = 0;
  let failed = 0;
  for (const batch of batches) {
    if (performance.now() >= deadline) break;
    try {
      await askBatch(batch, names);
      answered++;
    } catch (error) {
      failed++;
      console.warn(`Station-name resolution skipped a batch of ${batch.length}: ${String(error)}`);
      if (stopsBatches(error)) break;
    }
  }
  return { names, batches: { answered, failed, skipped: batches.length - answered - failed } };
}

type Station = UniverseDataset['stations'][number];

const identityOf = (station: Pick<Station, 'id' | 'ownerId' | 'solarSystemId' | 'typeId'>) =>
  [station.id, station.ownerId, station.solarSystemId, station.typeId].join(':');

/** The stations whose installed name still stands: same id, owner, system and type. `keepStationNames` carries those over. */
async function carriedStations(db: AnyPgDb, stations: readonly Station[]): Promise<Set<number>> {
  const rows = await db.select({
    id: eveNpcStations.id, ownerId: eveNpcStations.ownerId,
    solarSystemId: eveNpcStations.solarSystemId, typeId: eveNpcStations.typeId,
  }).from(eveNpcStations).where(and(eq(eveNpcStations.industryCapable, true), isNotNull(eveNpcStations.name)));
  const named = new Set(rows.map(identityOf));
  return new Set(stations.filter(station => named.has(identityOf(station))).map(station => station.id));
}

/** Names the parsed candidate's new and changed stations before the import
 * transaction opens. A name that cannot be read now is left to `planStationNames`. */
export async function resolveNpcStationNames(db: AnyPgDb, stations: UniverseDataset['stations']) {
  const unnamed = stations.filter(station => station.industryCapable && station.name == null);
  const carried = unnamed.length === 0 ? new Set<number>() : await carriedStations(db, unnamed);
  const wanted = unnamed.filter(station => !carried.has(station.id));
  const { names, batches } = await askStationNames([wanted.map(station => station.id)]);
  for (const station of wanted) station.name = names.get(station.id) ?? station.name;
  return { carried: carried.size, resolved: names.size, unresolved: wanted.length - names.size, batches };
}

export interface InstalledStation {
  readonly id: number;
  readonly ownerId: number;
  readonly solarSystemId: number;
  readonly typeId: number;
  readonly name: string | null;
}

export interface StationNamePlan {
  readonly release: string;
  readonly missing: readonly InstalledStation[];
  /** Names already held, when their weekly check is due. */
  readonly held: readonly InstalledStation[];
}

/** What the installed release still needs from ESI, or null when that is nothing. */
export async function planStationNames(db: AnyPgDb, now: number): Promise<StationNamePlan | null> {
  const release = await getSdeMetaValue(db, SDE_INSTALLED_RELEASE);
  if (!release) return null;
  const checkedAt = Date.parse(await getSdeMetaValue(db, SDE_STATION_NAMES_CHECKED) ?? '');
  const recheck = !(now - checkedAt < RECHECK_NAMES_MS);
  const stations = await db.select({
    id: eveNpcStations.id, ownerId: eveNpcStations.ownerId,
    solarSystemId: eveNpcStations.solarSystemId, typeId: eveNpcStations.typeId, name: eveNpcStations.name,
  }).from(eveNpcStations).where(and(
    eq(eveNpcStations.industryCapable, true),
    recheck ? undefined : sql`${eveNpcStations.name} IS NULL`,
  ));
  if (stations.length === 0) return null;
  return {
    release,
    missing: stations.filter(station => station.name === null),
    held: stations.filter(station => station.name !== null),
  };
}

export function askPlannedNames(plan: StationNamePlan): Promise<NameAnswers> {
  return askStationNames([plan.missing, plan.held].map(stations => stations.map(station => station.id)));
}

/**
 * Writes the answers to rows still exactly as they were planned: the same
 * release, station and name. Nothing else is touched, the retained rollback
 * copy included, and writing the same answers again changes nothing.
 */
export async function applyStationNames(
  tx: AnyPgDb,
  plan: StationNamePlan,
  { names, batches }: NameAnswers,
  now: number,
): Promise<number> {
  const changes = [...plan.missing, ...plan.held].flatMap(station => {
    const name = names.get(station.id);
    return name === undefined || name === station.name ? [] : [{ ...station, held: station.name, name }];
  });
  const written = changes.length === 0 ? [] : await tx.execute(sql`
    UPDATE eve_npc_stations s SET name = n.name
    FROM jsonb_to_recordset(${JSON.stringify(changes)}::text::jsonb) AS n(
      id int, "ownerId" int, "solarSystemId" int, "typeId" int, held text, name text
    )
    WHERE s.id = n.id AND s.industry_capable AND s.name IS NOT DISTINCT FROM n.held
      AND s.owner_id = n."ownerId" AND s.solar_system_id = n."solarSystemId" AND s.type_id = n."typeId"
      AND EXISTS (SELECT FROM eve_data_meta WHERE key = ${SDE_INSTALLED_RELEASE} AND value = ${plan.release})
    RETURNING s.id
  `);
  if (plan.held.length > 0 && batches.failed + batches.skipped === 0) {
    await recordSdeState(tx, { [SDE_STATION_NAMES_CHECKED]: new Date(now).toISOString() });
  }
  return [...written].length;
}
