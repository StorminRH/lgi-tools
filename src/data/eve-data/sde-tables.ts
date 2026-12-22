export const SDE_JSONL_NAMES = [
  'categories',
  'groups',
  'types',
  'dogmaAttributes',
  'typeDogma',
  'blueprints',
  'mapRegions',
  'mapConstellations',
  'mapSolarSystems',
  'mapStargates',
  'mapSecondarySuns',
  'npcStations',
  'stationOperations',
  'stationServices',
  'dogmaEffects',
  'industryTargetFilters',
  'industryModifierSources',
  'industryAssemblyLines',
  'industryInstallationTypes',
] as const;

/** One SDE JSONL file the ingest extracts; derived from the extract list, so a name is never declared without its file. */
export type SdeJsonlName = (typeof SDE_JSONL_NAMES)[number];

export type SdeJsonlPaths = Record<SdeJsonlName, string>;
