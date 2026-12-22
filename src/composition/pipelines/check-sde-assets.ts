import { deepStrictEqual } from 'node:assert';
import { eq } from 'drizzle-orm';
import { validateManufacturing } from '@/data/eve-data/manufacturing-validation';
import { eveSolarSystems, sdeUniverseAssets } from '@/data/eve-data/schema';
import { readAdjacencyGraph, readSystemDirectory, readWormholeCodex } from '@/data/eve-data/universe-assets';
import {
  buildBlueprintSearchIndex, buildBlueprintStructure, readPreparedBlueprint,
} from '@/features/industry-planner/prepared-blueprints';
import type { AnyPgDb } from '@/lib/db-types';

// CLI-only. Compare the actual published copy with independent reads from
// the same snapshot. No Next caches, dynamic prices or user data.
export async function checkSdeAssets(tx: AnyPgDb, seed: string) {
  const systems = await tx.select({
    id: eveSolarSystems.id, name: eveSolarSystems.name, security: eveSolarSystems.securityStatus,
  }).from(eveSolarSystems);
  systems.sort((a, b) => a.name.localeCompare(b.name));
  const directory = await readSystemDirectory(tx);
  const expected = {
    systems: directory,
    adjacency: await readAdjacencyGraph(tx),
    wormholes: await readWormholeCodex(tx),
    'system-search': { version: directory.version, systems },
  };
  for (const [name, payload] of Object.entries(expected)) {
    const [stored] = await tx.select().from(sdeUniverseAssets).where(eq(sdeUniverseAssets.name, name));
    deepStrictEqual(stored, { name, version: payload.version, payload }, name);
  }
  const index = await buildBlueprintSearchIndex(tx);
  deepStrictEqual(await readPreparedBlueprint('search', tx), index, 'blueprint search');
  const ids = await validateManufacturing(tx, seed);
  for (const id of ids) {
    deepStrictEqual(await readPreparedBlueprint(id, tx), await buildBlueprintStructure(tx, id), 'blueprint ' + id);
  }
  return { version: directory.version, systems: systems.length, entries: index.length, structures: ids.length };
}
