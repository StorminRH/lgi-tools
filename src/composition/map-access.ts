import { after } from 'next/server';
import { reconcileAffiliationAccessOnVisit } from './map-affiliation-access';
import type {
  CorporationAccessOption,
  MapAccessGrantOption,
  MapBlockOption,
} from '@/data/maps/access-contract';
import { getAuthorizedMapBlocksForMaps, type MapBlockRow } from '@/data/maps/blocks';
import {
  getAuthorizedMapGrantsForMaps,
  listAuthorizedMapsForPrincipals,
  listDeletedRestorableMapsForPrincipals,
  type AuthorizedMapRow,
  type DeletedRestorableMapRow,
} from '@/data/maps/queries';
import { resolveUserCorpAccess } from '@/composition/corp-access';
import { readCachedEntityNames, resolveEntityNames } from '@/data/eve-data/entity-names';
import type { MapPrincipals } from '@/data/maps/access';
import { nameOrUnresolved } from '@/lib/format/names';

export interface MapChromeData {
  readonly maps: readonly AuthorizedMapRow[];
  readonly deletedMaps: readonly DeletedRestorableMapRow[];
  readonly corporations: readonly CorporationAccessOption[];
  readonly grantsByMapId: Readonly<Record<string, readonly MapAccessGrantOption[]>>;
  readonly blocksByMapId: Readonly<Record<string, readonly MapBlockOption[]>>;
}

export async function resolveMapPrincipals(userId: string): Promise<MapPrincipals> {
  const access = await resolveUserCorpAccess(userId);
  return { characterIds: access.authorizedCharacterIds, corporationIds: access.corporationIds };
}

function groupBlocksByMap(
  adminMapIds: readonly string[],
  blocks: readonly MapBlockRow[],
  names: Readonly<Record<string, string>>,
): Record<string, MapBlockOption[]> {
  const byMap: Record<string, MapBlockOption[]> = Object.fromEntries(
    adminMapIds.map((mapId) => [mapId, []]),
  );
  for (const { mapId, characterId } of blocks) {
    byMap[mapId]?.push({ characterId, name: nameOrUnresolved(names, characterId, 'character') });
  }
  return byMap;
}

async function canvasCorporations(ids: readonly number[]) {
  const { names, pending } = await readCachedEntityNames(ids);
  if (pending.length > 0) {
    after(async () => { await resolveEntityNames(pending, { interactive: false }); });
  }
  return ids.map(corporationId => ({
    corporationId,
    name: nameOrUnresolved(names, corporationId, 'corporation'),
  }));
}

export async function listMapChromeData(userId: string, canvas = false): Promise<MapChromeData> {
  const principals = await resolveMapPrincipals(userId);
  after(reconcileAffiliationAccessOnVisit);
  if (canvas) {
    const [maps, corporations] = await Promise.all([
      listAuthorizedMapsForPrincipals(userId, principals),
      canvasCorporations(principals.corporationIds),
    ]);
    return { maps, corporations, deletedMaps: [], grantsByMapId: {}, blocksByMapId: {} };
  }
  const [maps, deletedMaps] = await Promise.all([
    listAuthorizedMapsForPrincipals(userId, principals),
    listDeletedRestorableMapsForPrincipals(userId, principals),
  ]);
  const adminMapIds = maps
    .filter((map) => map.role === 'admin')
    .map((map) => map.id);
  return { maps, deletedMaps, ...await readAccessRows(userId, principals, adminMapIds) };
}

export async function mapEditorData(userId: string, mapId: string) {
  const principals = await resolveMapPrincipals(userId);
  const maps = await listAuthorizedMapsForPrincipals(userId, principals);
  if (!maps.some(map => map.id === mapId && map.role === 'admin')) return null;
  const data = await readAccessRows(userId, principals, [mapId]);
  return {
    corporations: data.corporations,
    grants: data.grantsByMapId[mapId]!,
    blocks: data.blocksByMapId[mapId]!,
  };
}

async function readAccessRows(userId: string, principals: MapPrincipals, adminMapIds: string[]) {
  const [grants, blocks] = await Promise.all([
    getAuthorizedMapGrantsForMaps(userId, principals, adminMapIds),
    getAuthorizedMapBlocksForMaps(userId, principals, adminMapIds),
  ]);
  // The map chrome renders on these names: a user is waiting on them.
  const names = await resolveEntityNames(
    [...principals.corporationIds, ...grants.map((grant) => grant.ownerId), ...blocks.map((block) => block.characterId)],
    { interactive: true },
  );
  const corporations = principals.corporationIds.map((corporationId) => ({
    corporationId,
    name: nameOrUnresolved(names, corporationId, 'corporation'),
  }));
  const grantsByMapId: Record<string, MapAccessGrantOption[]> = Object.fromEntries(
    adminMapIds.map((mapId) => [mapId, []]),
  );
  for (const { mapId, ...grant } of grants) {
    grantsByMapId[mapId]?.push({
      ...grant,
      name: nameOrUnresolved(names, grant.ownerId, grant.ownerType),
    });
  }
  const blocksByMapId = groupBlocksByMap(adminMapIds, blocks, names);
  return { corporations, grantsByMapId, blocksByMapId };
}
