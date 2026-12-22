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

// Parent-first insertion order. Only reference data belongs to the release.
export const SDE_REFERENCE_TABLES = [
  'eve_categories',
  'eve_groups',
  'eve_types',
  'dgm_attribute_types',
  'type_dogma',
  'industry_blueprints',
  'industry_target_filters',
  'industry_modifiers',
  'industry_assembly_lines',
  'industry_installation_types',
  'eve_regions',
  'eve_constellations',
  'eve_solar_systems',
  'eve_station_operations',
  'eve_npc_stations',
  'eve_system_jumps',
] as const;
