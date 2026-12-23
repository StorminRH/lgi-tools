import { z } from 'zod';
import { isBlueprintActivitiesDocument } from './activities';
import { asRecord } from './coerce';
import { SdeContractError } from './sde-contract-error';
import type { SdeJsonlName } from './sde-tables';

const id = z.int32();
const localized = z.looseObject({ en: z.string() });
const ids = z.array(id);
const named = { name: localized, published: z.boolean().optional(), iconID: id.optional() };
const region = { name: localized, wormholeClassID: id.optional() };
const modifier = z.looseObject({ dogmaAttributeID: id, filterID: id.optional() });
const stationType = z.object({ raceID: id, typeID: id })
  .transform(({ raceID, typeID }) => ({ _key: raceID, _value: typeID }));

// CCP's x-sde-key and the fields used by the projections. Keep extra fields
// intact. JSON.parse already treats integer and decimal spellings identically.
type Contract = [key: string, fields: z.ZodType<Record<string, unknown>>];
const contracts: Record<SdeJsonlName, Contract> = {
  categories: ['categoryID', z.looseObject({ ...named, published: z.boolean() })],
  groups: ['groupID', z.looseObject({
    ...named, categoryID: id, useBasePrice: z.boolean().optional(),
    anchored: z.boolean().optional(), anchorable: z.boolean().optional(),
    fittableNonSingleton: z.boolean().optional(),
  })],
  types: ['typeID', z.looseObject({
    ...named, groupID: id, description: localized.optional(), mass: z.number().optional(),
    volume: z.number().optional(), capacity: z.number().optional(), portionSize: id.optional(),
    raceID: id.optional(), basePrice: z.number().optional(), marketGroupID: id.optional(),
    soundID: id.optional(), graphicID: id.optional(),
  })],
  dogmaAttributes: ['attributeID', z.looseObject({
    name: z.string(), defaultValue: z.number(), published: z.boolean(),
    stackable: z.boolean(), highIsGood: z.boolean(), displayName: localized.optional(),
    unitID: id.optional(), attributeCategoryID: id.optional(),
  })],
  typeDogma: ['typeID', z.looseObject({
    dogmaAttributes: z.array(z.looseObject({ attributeID: id, value: z.number() })),
    dogmaEffects: z.array(z.looseObject({ effectID: id, isDefault: z.boolean() })),
  })],
  blueprints: ['blueprintTypeID', z.looseObject({
    maxProductionLimit: id,
    activities: z.custom((value) => isBlueprintActivitiesDocument(value)
      && Object.values(value).every((activity) => Number.isSafeInteger(activity?.time))),
  })],
  mapRegions: ['regionID', z.looseObject({ ...region, constellationIDs: ids })],
  mapConstellations: ['constellationID', z.looseObject({ ...region, regionID: id, solarSystemIDs: ids })],
  mapSolarSystems: ['solarSystemID', z.looseObject({
    ...region, regionID: id, constellationID: id, securityStatus: z.number(), planetIDs: ids, stargateIDs: ids,
  })],
  mapStargates: ['stargateID', z.looseObject({
    solarSystemID: id, destination: z.looseObject({ solarSystemID: id, stargateID: id }),
  })],
  mapSecondarySuns: ['sunID', z.looseObject({ solarSystemID: id, typeID: id, effectBeaconTypeID: id })],
  npcStations: ['stationID', z.looseObject({ operationID: id, ownerID: id, solarSystemID: id, typeID: id })],
  stationOperations: ['operationID', z.looseObject({
    operationName: localized, services: ids, stationTypes: z.array(stationType).optional(),
  })],
  stationServices: ['serviceID', z.looseObject({ serviceName: localized })],
  dogmaEffects: ['effectID', z.looseObject({
    name: z.string(),
    modifierInfo: z.array(z.looseObject({
      modifiedAttributeID: id.optional(), modifyingAttributeID: id.optional(), operation: id.optional(),
    })).optional(),
  })],
  industryTargetFilters: ['targetFilterID', z.looseObject({ name: z.string(), categoryIDs: ids, groupIDs: ids })],
  industryModifierSources: ['typeID', z.record(z.string(), z.record(z.string(), z.array(modifier)))],
  industryAssemblyLines: ['assemblyLineID', z.looseObject({
    activityID: id, name: z.string(), detailsPerCategory: z.array(z.looseObject({ categoryID: id })),
    detailsPerGroup: z.array(z.looseObject({ groupID: id })),
    detailsPerTypeList: z.array(z.looseObject({ typeListID: id })).optional(),
  })],
  industryInstallationTypes: ['typeID', z.looseObject({
    assemblyLines: z.array(z.looseObject({ assemblyLineID: id })),
  })],
};

// The ZIP omits empty lists, including nested ones such as reaction.material.
function omitEmptyLists(fields: Record<string, unknown>): Record<string, unknown> {
  const entries = Object.entries(fields).filter(([, value]) => !Array.isArray(value) || value.length > 0);
  return Object.fromEntries(entries.map(([key, value]) => {
    const child = asRecord(value);
    return [key, child ? omitEmptyLists(child) : value];
  }));
}

/** Convert one HTTP JSONL row into the shared importer's ZIP representation. */
export function normalizeSdeRow(name: SdeJsonlName, row: unknown): Record<string, unknown> {
  const [key, schema] = contracts[name];
  const record = asRecord(row);
  if (!record || '_key' in record) throw new SdeContractError(`Invalid HTTP SDE ${name} record`);
  const { [key]: value, ...fields } = record;
  if (!id.safeParse(value).success) throw new SdeContractError(`Invalid HTTP SDE ${name} key ${key}`);
  const parsed = schema.safeParse(fields);
  if (!parsed.success) {
    const path = parsed.error.issues[0]?.path.join('.');
    throw new SdeContractError(`Invalid HTTP SDE ${name} ${value} field ${path}`);
  }
  return { _key: value, ...omitEmptyLists(parsed.data) };
}
