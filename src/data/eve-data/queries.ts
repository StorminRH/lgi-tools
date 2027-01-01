import { and, eq, inArray, like } from 'drizzle-orm';
import { cacheLife, cacheTag } from 'next/cache';
import { db } from '@/db';
import {
  blueprintTrees,
  dgmAttributeTypes,
  eveCategories,
  eveGroups,
  eveNpcStations,
  eveSolarSystems,
  eveTypes,
  industryBlueprints,
  industryModifiers,
  industryTargetFilters,
  typeDogma,
} from './schema';
import { groupBy, sortedUniqueIds } from '@/lib/array';
import { withColdStartRetry } from '@/lib/neon-cold-start-retry';
import {
  SDE_CACHE_TAG,
  SDE_CAPITAL_SHIPYARD_TYPE_ID,
  SDE_GENERATION,
  SDE_INDUSTRY_STRUCTURE_GROUP_IDS,
  SDE_STRUCTURE_MODULE_CATEGORY_ID,
  STRUCTURE_RIG_SIZE_ATTR,
} from './constants';
import { getSdeMetaValue } from './meta';
import {
  attainableFilterSets,
  moduleFitsHull,
  PRODUCTION_ACTIVITIES,
  PRODUCTION_MODIFIER_KINDS,
  shapeStructureRigs,
  type ProductionModifier,
  type StructureRigOption,
  type StructureTypeOption,
  type TargetFilter,
} from './structures';
import {
  collectSearchPending,
  collectTrackedTypeIds,
  pickBlueprintOutput,
  pickProducingActivityId,
  resolveSearchRows,
  type BlueprintOutput,
  type BlueprintSearchRow,
} from './blueprint-shaping';
export type { BlueprintOutput, BlueprintSearchRow };
import type { StationSearchEntry } from './stations-search';
import { pickBuildTimeSeconds } from './tree-resolver';
import {
  parseBlueprintActivities,
  type BlueprintActivitySet,
} from './activities';
import type { AttrMap, BlueprintActivities, EveType, TreeNode } from './types';
import type { AnyPgDb } from '@/lib/db-types';

// Keep the generation probes and all dependent SELECTs uncached inside the
// caller's cache entry. A publication can invalidate even a failed read.
export async function withSdeSnapshot<T>(read: (database: AnyPgDb) => Promise<T>): Promise<T> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const generation = await getSdeMetaValue(db, SDE_GENERATION);
    let result: T;
    try {
      result = await read(db);
    } catch (error) {
      if (await getSdeMetaValue(db, SDE_GENERATION) === generation) throw error;
      continue;
    }
    if (await getSdeMetaValue(db, SDE_GENERATION) === generation) return result;
  }
  throw new Error('SDE generation changed during three consecutive reads.');
}

const TYPE_COLUMNS = {
  id: eveTypes.id,
  groupId: eveTypes.groupId,
  name: eveTypes.name,
  description: eveTypes.description,
  mass: eveTypes.mass,
  volume: eveTypes.volume,
  capacity: eveTypes.capacity,
  portionSize: eveTypes.portionSize,
  raceId: eveTypes.raceId,
  basePrice: eveTypes.basePrice,
  published: eveTypes.published,
  marketGroupId: eveTypes.marketGroupId,
  iconId: eveTypes.iconId,
  soundId: eveTypes.soundId,
  graphicId: eveTypes.graphicId,
} as const;

export async function getTypesByIds(ids: number[]): Promise<EveType[]> {
  if (ids.length === 0) return [];
  return db.select(TYPE_COLUMNS).from(eveTypes).where(inArray(eveTypes.id, ids));
}

export async function readShipMassByType(
  database: AnyPgDb,
  typeId: number,
): Promise<number | null> {
  const [row] = await database
    .select({ mass: eveTypes.mass })
    .from(eveTypes)
    .where(eq(eveTypes.id, typeId))
    .limit(1);
  return row?.mass ?? null;
}

export async function readTypeNames(ids: number[], database: AnyPgDb = db): Promise<Map<number, string>> {
  if (ids.length === 0) return new Map();
  const rows = await database
    .select({ id: eveTypes.id, name: eveTypes.name })
    .from(eveTypes)
    .where(inArray(eveTypes.id, ids));
  return new Map(rows.map((row) => [row.id, row.name]));
}

async function cachedTypeNames(sortedIds: number[]): Promise<Map<number, string>> {
  'use cache: remote';
  cacheLife('max');
  cacheTag(SDE_CACHE_TAG);
  return withColdStartRetry(() => readTypeNames(sortedIds));
}

/** `readTypeNames`, shared across instances until the next SDE. The same ids in any order share one entry. */
export async function getTypeNames(ids: Iterable<number>): Promise<Map<number, string>> {
  const sortedIds = sortedUniqueIds(ids);
  return sortedIds.length === 0 ? new Map() : cachedTypeNames(sortedIds);
}

/** Names of the distinct `ids` keyed by decimal id, the wire shape of a names response; unknown ids are absent. */
export async function getTypeNameRecord(ids: Iterable<number>): Promise<Record<string, string>> {
  return Object.fromEntries(await getTypeNames(ids));
}

export type TypeLabel = { name: string; groupId: number; groupName: string; categoryId: number; categoryName: string };

export async function getTypeLabels(ids: number[], database: AnyPgDb = db): Promise<Map<number, TypeLabel>> {
  const out = new Map<number, TypeLabel>();
  if (ids.length === 0) return out;
  const rows = await database
    .select({
      id: eveTypes.id,
      name: eveTypes.name,
      groupId: eveGroups.id,
      groupName: eveGroups.name,
      categoryId: eveCategories.id,
      categoryName: eveCategories.name,
    })
    .from(eveTypes)
    .innerJoin(eveGroups, eq(eveGroups.id, eveTypes.groupId))
    .innerJoin(eveCategories, eq(eveCategories.id, eveGroups.categoryId))
    .where(inArray(eveTypes.id, ids));
  for (const r of rows) {
    out.set(r.id, {
      name: r.name,
      groupId: r.groupId,
      groupName: r.groupName,
      categoryId: r.categoryId,
      categoryName: r.categoryName,
    });
  }
  return out;
}

export async function readTypeAttributes(
  typeIds: number[],
  database: AnyPgDb = db,
): Promise<Map<number, AttrMap>> {
  const result = new Map<number, AttrMap>();
  if (typeIds.length === 0) return result;
  for (const id of typeIds) result.set(id, {});
  const rows = await database
    .select({ typeId: typeDogma.typeId, attributes: typeDogma.attributes })
    .from(typeDogma)
    .where(inArray(typeDogma.typeId, typeIds));
  for (const r of rows) {
    result.set(r.typeId, r.attributes);
  }
  return result;
}

async function cachedTypeAttributes(sortedIds: number[]): Promise<Map<number, AttrMap>> {
  'use cache: remote';
  cacheLife('max');
  cacheTag(SDE_CACHE_TAG);
  return withColdStartRetry(() => readTypeAttributes(sortedIds));
}

/** `readTypeAttributes`, shared across instances until the next SDE. */
export async function getTypeAttributesBatch(typeIds: Iterable<number>): Promise<Map<number, AttrMap>> {
  const sortedIds = sortedUniqueIds(typeIds);
  return sortedIds.length === 0 ? new Map() : cachedTypeAttributes(sortedIds);
}

export async function getBlueprintTree(
  blueprintId: number,
  database: AnyPgDb = db,
): Promise<{ treeJson: TreeNode[]; computedAt: Date } | null> {
  const [row] = await database
    .select({
      treeJson: blueprintTrees.treeJson,
      computedAt: blueprintTrees.computedAt,
    })
    .from(blueprintTrees)
    .where(eq(blueprintTrees.blueprintTypeId, blueprintId))
    .limit(1);
  return row ?? null;
}

export function indexBlueprintActivities(rows: readonly { blueprintTypeId: number; activities: BlueprintActivities }[]) {
  const out = new Map<number, {
    activities: BlueprintActivitySet;
    producing: number | null;
    seconds: number | null;
  }>();
  for (const { blueprintTypeId, activities } of rows) {
    out.set(blueprintTypeId, {
      activities: parseBlueprintActivities(activities),
      producing: pickProducingActivityId(activities),
      seconds: pickBuildTimeSeconds(activities),
    });
  }
  return out;
}

export async function getBlueprintActivities(blueprintTypeIds: number[], database: AnyPgDb = db) {
  if (!blueprintTypeIds.length) return indexBlueprintActivities([]);
  const rows = await database.select({
    blueprintTypeId: industryBlueprints.blueprintTypeId,
    activities: industryBlueprints.activities,
  }).from(industryBlueprints).where(inArray(industryBlueprints.blueprintTypeId, blueprintTypeIds));
  return indexBlueprintActivities(rows);
}

export async function listTrackedTypeIds(db: AnyPgDb): Promise<number[]> {
  const rows = await db
    .select({
      blueprintTypeId: industryBlueprints.blueprintTypeId,
      activities: industryBlueprints.activities,
    })
    .from(industryBlueprints);
  return collectTrackedTypeIds(rows);
}

export async function getBlueprintOutput(
  blueprintId: number,
  database: AnyPgDb = db,
): Promise<BlueprintOutput | null> {
  const [row] = await database
    .select({ activities: industryBlueprints.activities })
    .from(industryBlueprints)
    .innerJoin(eveTypes, eq(industryBlueprints.blueprintTypeId, eveTypes.id))
    .where(
      and(
        eq(industryBlueprints.blueprintTypeId, blueprintId),
        eq(eveTypes.published, true),
      ),
    )
    .limit(1);
  if (!row) return null;
  return pickBlueprintOutput(row.activities);
}

export async function getBlueprintSearchRows(database: AnyPgDb): Promise<BlueprintSearchRow[]> {
  const rows = await database
    .select({
      blueprintTypeId: industryBlueprints.blueprintTypeId,
      activities: industryBlueprints.activities,
    })
    .from(industryBlueprints)
    .innerJoin(eveTypes, eq(industryBlueprints.blueprintTypeId, eveTypes.id))
    .where(eq(eveTypes.published, true));

  const { pending, productIds } = collectSearchPending(rows);
  if (productIds.size === 0) return [];

  const nameRows = await database
    .select({ id: eveTypes.id, name: eveTypes.name })
    .from(eveTypes)
    .where(and(inArray(eveTypes.id, [...productIds]), eq(eveTypes.published, true)));
  return resolveSearchRows(pending, nameRows);
}

/**
 * Every NPC station that runs manufacturing, with its system's security, for
 * picking one by name. Names come from ESI after each import.
 */
export async function getManufacturingStationIndex(): Promise<StationSearchEntry[]> {
  'use cache';
  cacheLife('max');
  cacheTag(SDE_CACHE_TAG);

  const rows = await withColdStartRetry(() =>
    db
      .select({
        id: eveNpcStations.id,
        name: eveNpcStations.name,
        systemId: eveNpcStations.solarSystemId,
        systemName: eveSolarSystems.name,
        security: eveSolarSystems.securityStatus,
      })
      .from(eveNpcStations)
      .innerJoin(eveSolarSystems, eq(eveSolarSystems.id, eveNpcStations.solarSystemId))
      .where(and(eq(eveNpcStations.industryCapable, true), eq(eveNpcStations.manufacturingCapable, true))),
  );
  return rows
    .flatMap((r) => (r.name === null ? [] : [{ ...r, name: r.name }]))
    .sort((a, b) => a.name.localeCompare(b.name));
}

export async function solarSystemExists(systemId: number): Promise<boolean> {
  const rows = await db
    .select({ id: eveSolarSystems.id })
    .from(eveSolarSystems)
    .where(eq(eveSolarSystems.id, systemId))
    .limit(1);
  return rows.length > 0;
}

export async function getStructureTypes(): Promise<StructureTypeOption[]> {
  'use cache';
  cacheLife('max');
  cacheTag(SDE_CACHE_TAG);
  return withColdStartRetry(async () => {
    const rows = await db
      .select({
        id: eveTypes.id,
        name: eveTypes.name,
        groupId: eveTypes.groupId,
        attributes: typeDogma.attributes,
      })
      .from(eveTypes)
      .leftJoin(typeDogma, eq(typeDogma.typeId, eveTypes.id))
      .where(
        and(
          inArray(eveTypes.groupId, [...SDE_INDUSTRY_STRUCTURE_GROUP_IDS]),
          eq(eveTypes.published, true),
        ),
      );
    return rows
      .map((r) => {
        const attrs = r.attributes ?? {};
        return {
          typeId: r.id,
          name: r.name,
          groupId: r.groupId,
          rigSize: attrs[STRUCTURE_RIG_SIZE_ATTR] ?? null,
        };
      })
      .sort((a, b) => a.name.localeCompare(b.name));
  });
}

async function attributeIdsNamed(prefix: string): Promise<number[]> {
  const rows = await db
    .select({ id: dgmAttributeTypes.id })
    .from(dgmAttributeTypes)
    .where(like(dgmAttributeTypes.name, `${prefix}%`));
  return rows.map((r) => r.id);
}

/** The industry structure hulls that can fit a capital shipyard, and so build capital ships. */
export async function getCapitalShipyardHullIds(): Promise<number[]> {
  'use cache';
  cacheLife('max');
  cacheTag(SDE_CACHE_TAG);
  const [hulls, types, groups, shipyard] = await withColdStartRetry(() =>
    Promise.all([
      getStructureTypes(),
      attributeIdsNamed('canFitShipType'),
      attributeIdsNamed('canFitShipGroup'),
      db.select({ attributes: typeDogma.attributes }).from(typeDogma).where(eq(typeDogma.typeId, SDE_CAPITAL_SHIPYARD_TYPE_ID)),
    ]),
  );
  const attrs = shipyard[0]?.attributes ?? {};
  return hulls.filter((hull) => moduleFitsHull(attrs, { types, groups }, hull)).map((hull) => hull.typeId);
}

function productionModifierSources() {
  return db
    .selectDistinct({ id: industryModifiers.sourceTypeId })
    .from(industryModifiers)
    .where(
      and(
        inArray(industryModifiers.activity, [...PRODUCTION_ACTIVITIES]),
        inArray(industryModifiers.kind, [...PRODUCTION_MODIFIER_KINDS]),
      ),
    );
}

export function readIndustryTargetFilters(database: AnyPgDb): Promise<TargetFilter[]> {
  return database.select().from(industryTargetFilters).orderBy(industryTargetFilters.id);
}

/** CCP's industry target filters: the product classes hull and rig bonuses aim at. */
export async function getIndustryTargetFilters(): Promise<TargetFilter[]> {
  'use cache';
  cacheLife('max');
  cacheTag(SDE_CACHE_TAG);
  return withColdStartRetry(() => readIndustryTargetFilters(db));
}

export async function getIndustryTargetFilterSets(): Promise<number[][]> {
  'use cache';
  cacheLife('max');
  cacheTag(SDE_CACHE_TAG);
  const [filters, groups] = await Promise.all([
    getIndustryTargetFilters(),
    withColdStartRetry(() =>
      db.select({ groupId: eveGroups.id, categoryId: eveGroups.categoryId }).from(eveGroups).orderBy(eveGroups.id),
    ),
  ]);
  return attainableFilterSets(filters, groups);
}

function isProductionModifier<Row extends { activity: string; kind: string }>(
  row: Row,
): row is Row & { activity: ProductionModifier['activity']; kind: ProductionModifier['kind'] } {
  return (
    (PRODUCTION_ACTIVITIES as readonly string[]).includes(row.activity) &&
    (PRODUCTION_MODIFIER_KINDS as readonly string[]).includes(row.kind)
  );
}

/** The manufacturing and reaction bonuses each hull or rig type carries. */
export async function getProductionModifiers(typeIds: Iterable<number>): Promise<Map<number, ProductionModifier[]>> {
  const sortedIds = sortedUniqueIds(typeIds);
  return sortedIds.length === 0 ? new Map() : cachedProductionModifiers(sortedIds);
}

async function cachedProductionModifiers(typeIds: number[]): Promise<Map<number, ProductionModifier[]>> {
  'use cache: remote';
  cacheLife('max');
  cacheTag(SDE_CACHE_TAG);
  const rows = await withColdStartRetry(() =>
    db
      .select()
      .from(industryModifiers)
      .where(
        and(
          inArray(industryModifiers.sourceTypeId, typeIds),
          inArray(industryModifiers.activity, [...PRODUCTION_ACTIVITIES]),
        ),
      ),
  );
  return groupBy(
    rows.filter(isProductionModifier),
    (row) => row.sourceTypeId,
    (row): ProductionModifier => ({
      activity: row.activity,
      kind: row.kind,
      filterId: row.filterId,
      factor: { high: row.factorHigh, low: row.factorLow, null: row.factorNull },
    }),
  );
}

export async function getStructureRigs(): Promise<StructureRigOption[]> {
  'use cache';
  cacheLife('max');
  cacheTag(SDE_CACHE_TAG);
  return withColdStartRetry(async () => {
    const rows = await db
      .select({
        id: eveTypes.id,
        name: eveTypes.name,
        attributes: typeDogma.attributes,
      })
      .from(eveTypes)
      .innerJoin(eveGroups, eq(eveGroups.id, eveTypes.groupId))
      .innerJoin(typeDogma, eq(typeDogma.typeId, eveTypes.id))
      .where(
        and(
          eq(eveGroups.categoryId, SDE_STRUCTURE_MODULE_CATEGORY_ID),
          eq(eveTypes.published, true),
          inArray(eveTypes.id, productionModifierSources()),
        ),
      );
    return shapeStructureRigs(rows);
  });
}

export async function getStructureFitNameIndex(): Promise<Map<string, number>> {
  const [types, rigs] = await Promise.all([getStructureTypes(), getStructureRigs()]);
  const index = new Map<string, number>();
  for (const t of types) index.set(t.name, t.typeId);
  for (const r of rigs) index.set(r.name, r.typeId);
  return index;
}
