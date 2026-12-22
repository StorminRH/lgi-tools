import './load-env';
import { deepStrictEqual, strictEqual } from 'node:assert';
import { gzipSync } from 'node:zlib';
import { drizzle } from 'drizzle-orm/postgres-js';
import { resolveLockConnectionUrl } from '@/db';
import {
  readAdjacencyGraph,
  readSystemDirectory,
  readWormholeCodex,
  type AdjacencyAsset,
  type SystemDirectoryAsset,
  type SystemDirectoryEntry,
  type WormholeCodexEntry,
  type WormholeCodexAsset,
  UNIVERSE_FORMAT,
} from '@/data/eve-data/universe-assets';
import { buildHubJumpIndex, preparedHubLookup } from '@/data/eve-data/trade-hubs';
import { indexWormholeCodex } from '@/data/eve-data/wormhole-codex-index';
import { createScriptClient, runScript } from './script-runtime';

const JITA_ID = 30_000_142;
const PERIMETER_ID = 30_000_144;
const CLASS_LABELS = [
  ['C1', 1],
  ['C2', 2],
  ['C3', 3],
  ['C4', 4],
  ['C5', 5],
  ['C6', 6],
  ['HS', 7],
  ['LS', 8],
  ['NS', 9],
  ['Thera', 12],
] as const;

const client = createScriptClient(resolveLockConnectionUrl(), { max: 1 });

function sizeOf(value: unknown): { rawBytes: number; gzipBytes: number } {
  const raw = Buffer.from(JSON.stringify(value));
  return { rawBytes: raw.byteLength, gzipBytes: gzipSync(raw).byteLength };
}

function typedEntry(
  entry: WormholeCodexEntry | null,
  code: string,
): Exclude<WormholeCodexEntry, { farSide: true }> {
  if (entry === null || entry.farSide) {
    throw new Error(`Expected typed wormhole codex entry ${code}.`);
  }
  return entry;
}

function countSystemClasses(directory: SystemDirectoryAsset): Map<number, number> {
  const classCounts = new Map<number, number>();
  for (const system of directory.systems) {
    if (system.whClassId !== null) {
      classCounts.set(
        system.whClassId,
        (classCounts.get(system.whClassId) ?? 0) + 1,
      );
    }
  }
  return classCounts;
}

function namedClassCounts(classCounts: ReadonlyMap<number, number>) {
  return Object.fromEntries(
    CLASS_LABELS.map(([label, classId]) => [
      label,
      classCounts.get(classId) ?? 0,
    ]),
  );
}

function neighboursFor(
  neighboursById: ReadonlyMap<number, number[]>,
  systemId: number,
): number[] {
  return neighboursById.get(systemId) ?? [];
}

function requireReciprocalJitaPerimeter(adjacency: AdjacencyAsset): number {
  const neighboursById = new Map(adjacency.adjacency);
  const jitaNeighbours = neighboursFor(neighboursById, JITA_ID);
  const perimeterNeighbours = neighboursFor(neighboursById, PERIMETER_ID);
  if (!jitaNeighbours.includes(PERIMETER_ID)) {
    throw new Error('Jita adjacency is missing Perimeter.');
  }
  if (!perimeterNeighbours.includes(JITA_ID)) {
    throw new Error('Perimeter adjacency is missing Jita.');
  }
  return jitaNeighbours.length;
}

function isRegenerationBearing(
  entry: WormholeCodexEntry,
): entry is Exclude<WormholeCodexEntry, { farSide: true }> {
  return !entry.farSide && entry.massRegen > 0;
}

function requireRegenerationBearing(
  entries: readonly WormholeCodexEntry[],
): Exclude<WormholeCodexEntry, { farSide: true }> {
  const entry = entries.find(isRegenerationBearing);
  if (entry === undefined) {
    throw new Error('No regeneration-bearing wormhole type was found.');
  }
  return entry;
}

function requireFarSide(
  entry: WormholeCodexEntry | null,
  code: string,
): Extract<WormholeCodexEntry, { farSide: true }> {
  if (entry === null || !entry.farSide) {
    throw new Error(`${code} is missing or is not marked as the far-side entry.`);
  }
  return entry;
}

function requireCodexProof(codex: WormholeCodexAsset) {
  const index = indexWormholeCodex(codex.types);
  const b274 = typedEntry(index.byCode('B274'), 'B274');
  const regenerating = requireRegenerationBearing(codex.types);
  const k162 = requireFarSide(index.byCode('K162'), 'K162');
  return { b274, regenerating, k162 };
}

function requireSystem(
  systems: ReadonlyMap<number, SystemDirectoryEntry>,
  systemId: number,
): SystemDirectoryEntry {
  const system = systems.get(systemId);
  if (system === undefined) {
    throw new Error(`System directory is missing ${systemId}.`);
  }
  return system;
}

function buildReport(
  directory: SystemDirectoryAsset,
  adjacency: AdjacencyAsset,
  codex: WormholeCodexAsset,
) {
  const systemById = new Map(
    directory.systems.map((system) => [system.id, system]),
  );
  const { b274, regenerating, k162 } = requireCodexProof(codex);
  const jitaDegree = requireReciprocalJitaPerimeter(adjacency);
  const jita = requireSystem(systemById, JITA_ID);
  strictEqual(jitaDegree, 7, 'Jita degree does not match the expected SDE contract.');
  strictEqual(
    directory.version,
    adjacency.version,
    'System and adjacency assets must share one composed version.',
  );
  strictEqual(
    directory.version,
    codex.version,
    'System and wormhole assets must share one composed version.',
  );
  if (!directory.version.endsWith(UNIVERSE_FORMAT)) {
    throw new Error(
      `Universe asset version ${directory.version} is missing the ${UNIVERSE_FORMAT} layout stamp.`,
    );
  }
  strictEqual(jita.regionName, 'The Forge');
  strictEqual(jita.effect, null);
  const gates = new Map(adjacency.adjacency);
  const walked = buildHubJumpIndex(id => gates.get(id) ?? []);
  const prepared = preparedHubLookup(adjacency.adjacency, adjacency.hubDistances ?? []);
  if (!prepared) throw new Error('Hub distances do not match the gate graph.');
  for (const system of directory.systems) {
    deepStrictEqual(prepared(system.id), walked(system.id), `Hub distances for ${system.id}`);
  }
  deepStrictEqual(
    {
      lifetimeMinutes: b274.lifetimeMinutes,
      totalMass: b274.totalMass,
      maxJumpMass: b274.maxJumpMass,
      massRegen: b274.massRegen,
      sizeClass: b274.sizeClass,
      targetClass: b274.targetClass,
    },
    {
      lifetimeMinutes: 1_440,
      totalMass: 2_000_000_000,
      maxJumpMass: 375_000_000,
      massRegen: 0,
      sizeClass: 'L',
      targetClass: 7,
    },
    'B274 codex values do not match the expected SDE contract.',
  );
  return {
    version: directory.version,
    systems: {
      jita,
      perimeter: requireSystem(systemById, PERIMETER_ID),
      jitaDegree,
      hubDistancesChecked: directory.systems.length * 5,
      reciprocalJitaPerimeter: true,
    },
    classCounts: namedClassCounts(countSystemClasses(directory)),
    codex: {
      B274: b274,
      regenerationBearing: regenerating,
      K162: k162,
    },
    sizes: {
      systems: sizeOf(directory),
      adjacency: sizeOf(adjacency),
      wormholes: sizeOf(codex),
    },
  };
}

async function main() {
  const database = drizzle(client);
  const assets = await Promise.all([
    readSystemDirectory(database),
    readAdjacencyGraph(database),
    readWormholeCodex(database),
  ]);
  console.log(JSON.stringify(buildReport(...assets), null, 2));
}

runScript(main, { client });
