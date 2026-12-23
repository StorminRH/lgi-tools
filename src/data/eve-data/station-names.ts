import { and, eq, isNotNull, sql } from 'drizzle-orm';
import { chunk } from '@/lib/array';
import type { AnyPgDb } from '@/lib/db-types';
import { isNoAnswerError } from '@/lib/error-chain';
import { EsiBudgetExhaustedError, EsiServerError } from '@/platform/esi';
import { SDE_INSTALLED_RELEASE, SDE_STATION_NAMES_CHECKED } from './constants';
import { getSdeMetaValue } from './meta';
import { eveNpcStations } from './schema';
import { recordSdeState } from './sde-state';
import type { UniverseDataset } from './universe';
import { postUniverseNames, SPLIT_POST_LIMIT } from './universe-names';
import { reportFailure } from '@/lib/failure-report';

const ESI_UNIVERSE_NAMES_POST_MAX = 1000;
/** All the calls of one run together, so names never hold an import up for long. */
const NAMES_BUDGET_MS = 20_000;
/** How often names already held are read again, to catch a station CCP renamed. */
const RECHECK_NAMES_MS = 7 * 24 * 60 * 60 * 1000;

export interface NameAnswers {
  readonly names: ReadonlyMap<number, string>;
  /** Stations ESI answered 404 for on their own: it does not know them. */
  readonly unknown: ReadonlySet<number>;
  /** Batches answered, failed, and never sent because an earlier one said to stop. A batch split over a 404 counts as its parts. */
  readonly batches: { readonly answered: number; readonly failed: number; readonly skipped: number };
}

/** The next batch would meet the same answer: ESI is down, not answering, or refusing us. */
function stopsBatches(error: unknown): boolean {
  return error instanceof EsiServerError || error instanceof EsiBudgetExhaustedError || isNoAnswerError(error);
}

/** Rejects once `budget` runs out, even while the ESI gate is still deciding and there is no request to cancel yet. */
async function withinBudget<T>(work: Promise<T>, budget: AbortSignal): Promise<T> {
  const cut = Promise.withResolvers<never>();
  const stop = () => cut.reject(budget.reason);
  budget.addEventListener('abort', stop, { once: true });
  try {
    return await Promise.race([work, cut.promise]);
  } finally {
    budget.removeEventListener('abort', stop);
  }
}

interface Asking {
  readonly names: Map<number, string>;
  readonly unknown: Set<number>;
  splitPostsLeft: number;
}

/** One batch. Returns its halves, to be asked instead, when ESI refused it over an id it does not know. */
async function askBatch(ids: readonly number[], asking: Asking, budget: AbortSignal): Promise<number[][]> {
  const posted = await withinBudget(postUniverseNames(ids, undefined, budget), budget);
  if (posted.ok) {
    const requested = new Set(ids);
    for (const row of posted.data) {
      if (row.category !== 'station' || !row.name.trim() || !requested.delete(row.id)) continue;
      asking.names.set(row.id, row.name);
    }
    return [];
  }
  if (posted.status === 404 && ids.length === 1) {
    asking.unknown.add(ids[0]!);
    return [];
  }
  if (posted.status !== 404 || asking.splitPostsLeft < 2) throw new Error(`ESI /universe/names/ ${posted.status}`);
  asking.splitPostsLeft -= 2;
  return chunk([...ids], Math.ceil(ids.length / 2));
}

/** Asks for each group's ids in order, never mixing groups in one call. Every answered batch counts, whatever fails after it. */
async function askStationNames(groups: readonly (readonly number[])[]): Promise<NameAnswers> {
  const queue = groups.flatMap(ids => chunk([...ids], ESI_UNIVERSE_NAMES_POST_MAX));
  const asking: Asking = { names: new Map(), unknown: new Set(), splitPostsLeft: SPLIT_POST_LIMIT };
  const budget = AbortSignal.timeout(NAMES_BUDGET_MS);
  let answered = 0;
  let failed = 0;
  while (queue.length > 0 && !budget.aborted) {
    const batch = queue.shift()!;
    try {
      const halves = await askBatch(batch, asking, budget);
      queue.unshift(...halves);
      if (halves.length === 0) answered++;
    } catch (error) {
      failed++;
      await reportFailure('station-names', 'batch resolution', error, { subject: `${batch.length} stations` });
      if (stopsBatches(error)) break;
    }
  }
  return { names: asking.names, unknown: asking.unknown, batches: { answered, failed, skipped: queue.length } };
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
 * Runs under the ingest lock. Writes the answers to rows still exactly as they
 * were planned: the same release, station and name. Nothing else is touched,
 * the retained rollback copy included, and writing the same answers again
 * changes nothing.
 */
export async function applyStationNames(
  tx: AnyPgDb,
  plan: StationNamePlan,
  { names, unknown }: NameAnswers,
  now: number,
): Promise<number> {
  // A rollback or an import since the question leaves the weekly check to the release now installed.
  if (await getSdeMetaValue(tx, SDE_INSTALLED_RELEASE) !== plan.release) return 0;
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
    RETURNING s.id
  `);
  // Settled only once ESI has said something about every held station.
  if (plan.held.length > 0 && plan.held.every(({ id }) => names.has(id) || unknown.has(id))) {
    await recordSdeState(tx, { [SDE_STATION_NAMES_CHECKED]: new Date(now).toISOString() });
  }
  return [...written].length;
}
