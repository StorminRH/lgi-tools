import {
  getImplantDogma,
  getNpcStationFacts,
  getSkillCatalog,
  getSystemFacts,
} from '@/data/eve-data/character-facts';
import { resolveEntityNames } from '@/data/eve-data/entity-names';
import { getTypeNames } from '@/data/eve-data/queries';
import type { NameBook, NameIdRequest, PlaceFacts, TypeFacts } from './board-assemble';

// The board route answers with these names: a user is waiting on them.
const entityNames = async (ids: number[]): Promise<Record<string, string>> =>
  ids.length === 0 ? {} : resolveEntityNames(ids, { interactive: true });

/** Station facts lead to more systems, and to ESI for a station with no stored name. Only those wait for them. */
async function readPlaces(request: NameIdRequest) {
  const stations = await getNpcStationFacts(request.stationIds);
  const nameless = [...stations].filter(([, facts]) => facts.name === null).map(([id]) => id);
  const systemIds = new Set([...request.systemIds, ...[...stations.values()].map((facts) => facts.systemId)]);
  const [systems, names] = await Promise.all([
    getSystemFacts([...systemIds]),
    entityNames(nameless),
  ]);
  const npcStations = new Map<number, PlaceFacts>();
  for (const [stationId, facts] of stations) {
    const name = facts.name ?? names[String(stationId)];
    if (name !== undefined) npcStations.set(stationId, { name, systemId: facts.systemId });
  }
  return { systems, npcStations };
}

export async function resolveNameBook(request: NameIdRequest): Promise<NameBook> {
  const [places, typeNames, dogma, entities, skillCatalog] = await Promise.all([
    readPlaces(request),
    getTypeNames(request.typeIds),
    getImplantDogma(request.typeIds),
    entityNames(request.entityIds),
    getSkillCatalog(),
  ]);

  const types = new Map<number, TypeFacts>();
  for (const [typeId, name] of typeNames) {
    const implant = dogma.get(typeId);
    types.set(typeId, { name, implantSlot: implant?.slot ?? null, attributeBonus: implant?.bonus ?? {} });
  }

  return { types, ...places, entities, skillCatalog };
}
