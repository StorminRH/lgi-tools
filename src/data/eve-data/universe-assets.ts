import { eq, inArray, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { cacheLife, cacheTag } from 'next/cache';
import { db } from '@/db';
import { getOrInsertComputed, sortedUniqueIds } from '@/lib/array';
import type { AnyPgDb } from '@/lib/db-types';
import { withColdStartRetry } from '@/lib/neon-cold-start-retry';
import { adjacencyEndpoint, systemDirectoryEndpoint, wormholeCodexEndpoint } from './api-contract';
import { asRecord } from './coerce';
import { SDE_ASSET_IDENTITY, SDE_CACHE_TAG, SDE_INSTALLED_RELEASE, SDE_META_KEY_VERSION } from './constants';
import type { SystemSearchEntry } from './systems-search';
import { prepareHubDistances } from './trade-hubs';
import { getCachedSdeVersion, readSdeVersion } from './meta';
import { withSdeSnapshot } from './queries';
import {
  dgmAttributeTypes,
  eveDataMeta,
  eveRegions,
  eveSolarSystems,
  eveSystemJumps,
  eveTypes,
  sdeUniverseAssets,
  typeDogma,
} from './schema';
import {
  FAR_SIDE_WORMHOLE_CODE,
  isWormholeTypeCode,
  wormholeSizeClass,
  type WormholeEffect,
  type WormholeSizeClass,
} from './wormhole-contract';
import {
  EFFECT_BEACON_GROUP_ID,
  beaconAttributeIds,
  buildWormholeEffects,
  type WormholeEffectEntry,
} from './wormhole-effects';

const WORMHOLE_GROUP_ID = 988;
const K162_CODE = FAR_SIDE_WORMHOLE_CODE;
const WORMHOLE_TYPE_NAME = /^Wormhole (.+)$/;
const KNOWN_QA_WORMHOLE_TYPES = new Map([
  [32_894, 'QA Wormhole A'],
  [32_895, 'QA Wormhole B'],
]);

const WORMHOLE_ATTRIBUTE_NAMES = {
  targetClass: 'wormholeTargetSystemClass',
  lifetimeMinutes: 'wormholeMaxStableTime',
  totalMass: 'wormholeMaxStableMass',
  massRegen: 'wormholeMassRegeneration',
  maxJumpMass: 'wormholeMaxJumpMass',
} as const;

type WormholeAttributeName =
  (typeof WORMHOLE_ATTRIBUTE_NAMES)[keyof typeof WORMHOLE_ATTRIBUTE_NAMES];

export interface SystemDirectoryEntry {
  id: number;
  name: string;
  regionName: string;
  whClassId: number | null;
  security: number | null;
  effect: WormholeEffect | null;
}

// Published URLs are immutable. Change whenever a stored Atlas payload changes,
// including hub order. The golden check in universe-assets.db.test.ts fails until it does.
export const UNIVERSE_FORMAT = '+u6';

/** `assetIdentity` separates two ZIPs of one build, which share a release name but not always their content. */
function composeUniverseAssetVersion(
  sdeVersion: string,
  installedRelease: string | null | undefined,
  assetIdentity: string | null | undefined,
): string {
  return [sdeVersion, installedRelease, assetIdentity].filter(Boolean).join('+') + UNIVERSE_FORMAT;
}

export type AdjacencyEntry = [
  systemId: number,
  neighbours: number[],
];

export interface FarSideWormholeCodexEntry {
  code: typeof FAR_SIDE_WORMHOLE_CODE;
  typeId: number;
  farSide: true;
}

export interface TypedWormholeCodexEntry {
  code: string;
  typeId: number;
  farSide: false;
  totalMass: number;
  maxJumpMass: number;
  massRegen: number;
  lifetimeMinutes: number;
  sizeClass: WormholeSizeClass;
  targetClass: number;
}

export type WormholeCodexEntry =
  | FarSideWormholeCodexEntry
  | TypedWormholeCodexEntry;

export interface SystemDirectoryAsset {
  version: string;
  systems: SystemDirectoryEntry[];
}

export interface AdjacencyAsset {
  version: string;
  adjacency: AdjacencyEntry[];
  hubDistances?: (number | null)[];
}

export interface WormholeCodexAsset {
  version: string;
  types: WormholeCodexEntry[];
  /** System effect modifiers per (effect, wormhole class), from the SDE. */
  effects: WormholeEffectEntry[];
}

export interface WormholeTypeRow {
  id: number;
  name: string;
  attributes: unknown;
}

export function buildSystemDirectory(
  rows: readonly SystemDirectoryEntry[],
): SystemDirectoryEntry[] {
  return rows.map((row) => ({ ...row })).sort((a, b) => a.id - b.id);
}

export function buildAdjacencyGraph(
  rows: readonly { fromSystemId: number; toSystemId: number }[],
): AdjacencyEntry[] {
  const neighboursBySystem = new Map<number, Set<number>>();
  for (const row of rows) {
    getOrInsertComputed(neighboursBySystem, row.fromSystemId, () => new Set()).add(row.toSystemId);
  }
  return [...neighboursBySystem]
    .sort(([left], [right]) => left - right)
    .map(([systemId, neighbours]) => [systemId, sortedUniqueIds(neighbours)]);
}

export function resolveWormholeAttributeIds(
  rows: readonly { id: number; name: string }[],
): Record<keyof typeof WORMHOLE_ATTRIBUTE_NAMES, number> {
  const idByName = new Map(rows.map((row) => [row.name, row.id]));
  return Object.fromEntries(
    Object.entries(WORMHOLE_ATTRIBUTE_NAMES).map(([key, name]) => {
      const id = idByName.get(name);
      if (id === undefined) {
        throw new Error(
          `SDE dgmAttributeTypes is missing "${name}" — wormhole codex generation aborted.`,
        );
      }
      return [key, id];
    }),
  ) as Record<keyof typeof WORMHOLE_ATTRIBUTE_NAMES, number>;
}

export function buildWormholeCodex(
  typeRows: readonly WormholeTypeRow[],
  attributeRows: readonly { id: number; name: string }[],
): WormholeCodexEntry[] {
  const attributeIds = resolveWormholeAttributeIds(attributeRows);
  return typeRows
    .filter((row) => !isKnownQaWormholeType(row))
    .map((row): WormholeCodexEntry => {
      const code = WORMHOLE_TYPE_NAME.exec(row.name)?.[1];
      if (code === undefined || !isWormholeTypeCode(code)) {
        throw new Error(
          `SDE wormhole type ${row.id} has unexpected name "${row.name}".`,
        );
      }
      if (code === K162_CODE) {
        return { code, typeId: row.id, farSide: true };
      }
      const attributes = dogmaAttributes(row);
      const maxJumpMass = requireDogmaNumber(
        row,
        attributes,
        attributeIds.maxJumpMass,
        WORMHOLE_ATTRIBUTE_NAMES.maxJumpMass,
      );
      return {
        code,
        typeId: row.id,
        farSide: false,
        totalMass: requireDogmaNumber(
          row,
          attributes,
          attributeIds.totalMass,
          WORMHOLE_ATTRIBUTE_NAMES.totalMass,
        ),
        maxJumpMass,
        massRegen: requireDogmaNumber(
          row,
          attributes,
          attributeIds.massRegen,
          WORMHOLE_ATTRIBUTE_NAMES.massRegen,
        ),
        lifetimeMinutes: requireDogmaNumber(
          row,
          attributes,
          attributeIds.lifetimeMinutes,
          WORMHOLE_ATTRIBUTE_NAMES.lifetimeMinutes,
        ),
        sizeClass: wormholeSizeClass(maxJumpMass),
        targetClass: requireDogmaNumber(
          row,
          attributes,
          attributeIds.targetClass,
          WORMHOLE_ATTRIBUTE_NAMES.targetClass,
        ),
      };
    })
    .sort(
      (left, right) =>
        left.code.localeCompare(right.code) || left.typeId - right.typeId,
    );
}

function isKnownQaWormholeType(row: WormholeTypeRow): boolean {
  return KNOWN_QA_WORMHOLE_TYPES.get(row.id) === row.name;
}

function dogmaAttributes(row: WormholeTypeRow): Record<string, unknown> {
  const attributes = asRecord(row.attributes);
  if (attributes === null) {
    throw new Error(
      `SDE wormhole type ${row.id} (${row.name}) has no dogma row.`,
    );
  }
  return attributes;
}

function requireDogmaNumber(
  row: WormholeTypeRow,
  attributes: Readonly<Record<string, unknown>>,
  attributeId: number,
  attributeName: WormholeAttributeName,
): number {
  const value = attributes[String(attributeId)];
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error(
      `SDE wormhole type ${row.id} (${row.name}) is missing numeric ${attributeName}.`,
    );
  }
  return value;
}

export async function getCachedUniverseVersion() {
  const { version, installedRelease, assetIdentity } = await getCachedSdeVersion();
  return version === null ? null : composeUniverseAssetVersion(version, installedRelease, assetIdentity);
}

async function requireUniverseAssetVersion(database: AnyPgDb): Promise<string> {
  const { version, installedRelease, assetIdentity } = await readSdeVersion(database);
  if (version === null) throw new Error('SDE metadata has no sde_version row.');
  return composeUniverseAssetVersion(version, installedRelease, assetIdentity);
}

async function readSystems(database: AnyPgDb): Promise<SystemDirectoryAsset['systems']> {
  return buildSystemDirectory(await database
    .select({
      id: eveSolarSystems.id,
      name: eveSolarSystems.name,
      regionName: eveRegions.name,
      whClassId: eveSolarSystems.wormholeClassId,
      security: eveSolarSystems.securityStatus,
      effect: eveSolarSystems.wormholeEffect,
    })
    .from(eveSolarSystems)
    .innerJoin(eveRegions, eq(eveSolarSystems.regionId, eveRegions.id)));
}

export async function readSystemDirectory(
  database: AnyPgDb,
): Promise<SystemDirectoryAsset> {
  const [version, systems] = await Promise.all([requireUniverseAssetVersion(database), readSystems(database)]);
  return { version, systems };
}

export async function readAdjacencyGraph(
  database: AnyPgDb,
): Promise<AdjacencyAsset> {
  const [version, jumps] = await Promise.all([
    requireUniverseAssetVersion(database),
    database
      .select({
        fromSystemId: eveSystemJumps.fromSystemId,
        toSystemId: eveSystemJumps.toSystemId,
      })
      .from(eveSystemJumps),
  ]);
  const adjacency = buildAdjacencyGraph(jumps);
  return { version, adjacency, hubDistances: prepareHubDistances(adjacency) };
}

export async function readWormholeCodex(
  database: AnyPgDb,
): Promise<WormholeCodexAsset> {
  const [version, attributeRows, typeRows, beaconRows] = await Promise.all([
    requireUniverseAssetVersion(database),
    database
      .select({ id: dgmAttributeTypes.id, name: dgmAttributeTypes.name })
      .from(dgmAttributeTypes)
      .where(
        inArray(dgmAttributeTypes.name, Object.values(WORMHOLE_ATTRIBUTE_NAMES)),
      ),
    database
      .select({
        id: eveTypes.id,
        name: eveTypes.name,
        attributes: typeDogma.attributes,
      })
      .from(eveTypes)
      .leftJoin(typeDogma, eq(typeDogma.typeId, eveTypes.id))
      .where(eq(eveTypes.groupId, WORMHOLE_GROUP_ID)),
    database
      .select({
        id: eveTypes.id,
        name: eveTypes.name,
        attributes: typeDogma.attributes,
      })
      .from(eveTypes)
      .innerJoin(typeDogma, eq(typeDogma.typeId, eveTypes.id))
      .where(eq(eveTypes.groupId, EFFECT_BEACON_GROUP_ID)),
  ]);
  const effectAttributeIds = beaconAttributeIds(beaconRows);
  const effectAttributes = effectAttributeIds.length === 0
    ? []
    : await database
      .select({
        id: dgmAttributeTypes.id,
        name: dgmAttributeTypes.name,
        displayName: dgmAttributeTypes.displayName,
        unitId: dgmAttributeTypes.unitId,
      })
      .from(dgmAttributeTypes)
      .where(inArray(dgmAttributeTypes.id, effectAttributeIds));
  return {
    version,
    types: buildWormholeCodex(typeRows, attributeRows),
    effects: buildWormholeEffects(beaconRows, effectAttributes),
  };
}

function systemSearch(directory: SystemDirectoryAsset) {
  const systems = directory.systems.map(({ id, name, security }) => ({ id, name, security }));
  systems.sort((a, b) => a.name.localeCompare(b.name));
  return { version: directory.version, systems };
}

// An application-only format bump does not change the CCP fingerprint.
// Bootstrap checks identities without downloading or decoding any payloads.
export async function ensureUniverseAssets(tx: AnyPgDb) {
  const version = await requireUniverseAssetVersion(tx);
  const rows = await tx.select({ name: sdeUniverseAssets.name }).from(sdeUniverseAssets)
    .where(eq(sdeUniverseAssets.version, version));
  if (['systems', 'adjacency', 'wormholes', 'system-search'].every(name => rows.some(row => row.name === name))) return false;
  await prepareUniverseAssets(tx);
  return true;
}

/** The caller has stamped the candidate's metadata and owns the transaction. */
export async function prepareUniverseAssets(database: AnyPgDb): Promise<void> {
  const directory = await readSystemDirectory(database);
  const graph = await readAdjacencyGraph(database);
  const codex = await readWormholeCodex(database);
  const { version } = directory;
  if (graph.version !== version || codex.version !== version) {
    throw new Error('Mixed SDE versions while preparing universe assets.');
  }
  if (!directory.systems.length || !graph.adjacency.length || !codex.types.length || !codex.effects.length) {
    throw new Error('Incomplete universe assets.');
  }

  await database.insert(sdeUniverseAssets).values([
    { name: 'systems', version, payload: systemDirectoryEndpoint.responses[200].schema.parse(directory) },
    { name: 'system-search', version, payload: systemSearch(directory) },
    { name: 'adjacency', version, payload: adjacencyEndpoint.responses[200].schema.parse(graph) },
    { name: 'wormholes', version, payload: wormholeCodexEndpoint.responses[200].schema.parse(codex) },
  ]).onConflictDoUpdate({
    target: sdeUniverseAssets.name,
    set: { version: sql`excluded.version`, payload: sql`excluded.payload` },
  });
}

/** One snapshot for the payload and its installed identity. A legacy database
 * or an import by an overlapping older deployment may lack a matching payload. */
async function currentAsset<T extends { version: string }>(
  name: 'systems' | 'adjacency' | 'wormholes' | 'system-search',
  read: (database: AnyPgDb) => Promise<T>,
): Promise<T> {
  const release = alias(eveDataMeta, 'release');
  const identity = alias(eveDataMeta, 'identity');
  const [asset] = await db
    .select({
      build: eveDataMeta.value,
      installed: release.value,
      identity: identity.value,
      version: sdeUniverseAssets.version,
      payload: sdeUniverseAssets.payload,
    })
    .from(sdeUniverseAssets)
    .innerJoin(eveDataMeta, eq(eveDataMeta.key, SDE_META_KEY_VERSION))
    .leftJoin(release, eq(release.key, SDE_INSTALLED_RELEASE))
    .leftJoin(identity, eq(identity.key, SDE_ASSET_IDENTITY))
    .where(eq(sdeUniverseAssets.name, name));
  if (asset && asset.version === composeUniverseAssetVersion(asset.build, asset.installed, asset.identity)
    && asRecord(asset.payload)?.version === asset.version) {
    // The writer validates each named payload against the public endpoint.
    return asset.payload as T;
  }
  return withSdeSnapshot(read);
}

/** The search payload carries no version, so a migrated database with no SDE yet reads as empty: production builds prerender this route against one. */
export async function getSystemSearchIndex(): Promise<SystemSearchEntry[]> {
  'use cache';
  cacheLife('max');
  cacheTag(SDE_CACHE_TAG);
  const index = await withColdStartRetry(() => currentAsset('system-search', async database =>
    systemSearch({ version: '', systems: await readSystems(database) })));
  return index.systems;
}

/** Uncached. The cached readers below fill and expire independently, so callers
 * that need matching versions fall back to this when they disagree. */
export async function readUniverseSnapshot() {
  return withColdStartRetry(() => withSdeSnapshot(async () => {
    const [systems, adjacency, codex] = await Promise.all([
      currentAsset('systems', readSystemDirectory),
      currentAsset('adjacency', readAdjacencyGraph),
      currentAsset('wormholes', readWormholeCodex),
    ]);
    return { systems, adjacency, codex };
  }));
}

export async function getSystemDirectory(): Promise<SystemDirectoryAsset> {
  'use cache';
  cacheLife('max');
  cacheTag(SDE_CACHE_TAG);
  return withColdStartRetry(() => currentAsset('systems', readSystemDirectory));
}

export async function getAdjacencyGraph(): Promise<AdjacencyAsset> {
  'use cache';
  cacheLife('max');
  cacheTag(SDE_CACHE_TAG);
  return withColdStartRetry(() => currentAsset('adjacency', readAdjacencyGraph));
}

export async function getWormholeCodex(): Promise<WormholeCodexAsset> {
  'use cache';
  cacheLife('max');
  cacheTag(SDE_CACHE_TAG);
  return withColdStartRetry(() => currentAsset('wormholes', readWormholeCodex));
}
