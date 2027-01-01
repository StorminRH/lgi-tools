import { createHash } from 'node:crypto';
import { cacheLife, cacheTag } from 'next/cache';
import { SDE_CACHE_TAG } from '@/data/eve-data/constants';
import { getSkillCatalog } from '@/data/eve-data/character-facts';
import { getManufacturingStationIndex } from '@/data/eve-data/queries';
import { getSystemSearchIndex } from '@/data/eve-data/universe-assets';
import { getBlueprintSearchIndex } from '@/features/industry-planner/queries';

// Address the actual bytes. Station names, for example, can differ between
// two installations of the same CCP release.
function versioned<T extends object>(data: T) {
  const version = createHash('sha256').update(JSON.stringify(data)).digest('base64url');
  return { version, ...data };
}

export async function loadBlueprintsAsset() {
  return versioned({ blueprints: await getBlueprintSearchIndex() });
}

export async function loadStationsAsset() {
  return versioned({ stations: await getManufacturingStationIndex() });
}

export async function loadSystemsAsset() {
  return versioned({ systems: await getSystemSearchIndex() });
}

export async function loadGroupsAsset() {
  return versioned({ groups: await getSkillCatalog() });
}

// Only the four small digests cross the shell boundary. A warm render
// never reads or serializes the catalogues themselves.
export async function catalogueVersions() {
  'use cache';
  cacheLife('max');
  cacheTag(SDE_CACHE_TAG);
  const [blueprints, stations, systems, groups] = await Promise.all([
    loadBlueprintsAsset(), loadStationsAsset(), loadSystemsAsset(), loadGroupsAsset(),
  ]);
  return { blueprints: blueprints.version, stations: stations.version, systems: systems.version, groups: groups.version };
}
