import type { SdeJsonlName } from '../sde-tables';

export const activities = {
  manufacturing: {
    time: 600,
    materials: [{ quantity: 86, typeID: 38 }],
    products: [{ quantity: 1, typeID: 165 }],
  },
};
const dogmaAttributes = [{ attributeID: 182, value: 3386 }, { attributeID: 1980, value: 0.5 }];
const reactionTime = [{ dogmaAttributeID: 2721 }];
const system = { constellationID: 20000001, regionID: 10000001, name: { en: 'Tanoo' }, securityStatus: 0.858324 };

// Reduced HTTP and ZIP pairs from build 3857798. The fourth field is the
// legacy body when it differs by more than the top-level key.
export const pairs: Record<SdeJsonlName, [
  key: string, id: number, http: Record<string, unknown>, zip?: Record<string, unknown>,
]> = {
  categories: ['categoryID', 0, { name: { en: '#System' }, published: false }],
  groups: ['groupID', 0, { name: { en: '#System' }, categoryID: 0 }],
  types: ['typeID', 0, { name: { en: '#System' }, groupID: 0, mass: 1, portionSize: 1 }],
  dogmaAttributes: ['attributeID', 2, {
    name: 'isOnline', defaultValue: 0, highIsGood: true, published: false, stackable: true,
  }],
  typeDogma: ['typeID', 18, { dogmaAttributes, dogmaEffects: [] }, { dogmaAttributes }],
  blueprints: ['blueprintTypeID', 681, { activities, maxProductionLimit: 300 }],
  mapRegions: ['regionID', 10000001, { name: { en: 'Derelik' }, constellationIDs: [20000001] }],
  mapConstellations: ['constellationID', 20000001, {
    name: { en: 'San Matar' }, regionID: 10000001, solarSystemIDs: [30000001],
  }],
  mapSolarSystems: ['solarSystemID', 30000001, { ...system, planetIDs: [], stargateIDs: [] }, system],
  mapStargates: ['stargateID', 50000001, {
    solarSystemID: 30000777, destination: { solarSystemID: 30000778, stargateID: 50000482 },
  }],
  mapSecondarySuns: ['sunID', 40455847, { effectBeaconTypeID: 30869, solarSystemID: 31002367, typeID: 30577 }],
  npcStations: ['stationID', 60000004, { operationID: 26, ownerID: 1000002, solarSystemID: 30002780, typeID: 1531 }],
  stationOperations: ['operationID', 1,
    { operationName: { en: 'Plantation' }, services: [3], stationTypes: [{ raceID: 1, typeID: 1531 }] },
    { operationName: { en: 'Plantation' }, services: [3], stationTypes: [{ _key: 1, _value: 1531 }] },
  ],
  stationServices: ['serviceID', 1, { serviceName: { en: 'Bounty Missions' } }],
  dogmaEffects: ['effectID', 4, { name: 'shieldBoosting' }],
  industryTargetFilters: ['targetFilterID', 1,
    { name: 'Drones/Fighters', categoryIDs: [18, 87], groupIDs: [] },
    { name: 'Drones/Fighters', categoryIDs: [18, 87] },
  ],
  industryModifierSources: ['typeID', 35836,
    { reaction: { material: [], time: reactionTime } },
    { reaction: { time: reactionTime } },
  ],
  industryAssemblyLines: ['assemblyLineID', 2,
    { name: 'Lab Slot', activityID: 5, detailsPerCategory: [], detailsPerGroup: [] },
    { name: 'Lab Slot', activityID: 5 },
  ],
  industryInstallationTypes: ['typeID', 3962, { assemblyLines: [{ assemblyLineID: 22 }] }],
};
