/**
 * CCP's `blueprints.jsonl` keys each activity by a string; the resolver and
 * planner work in CCP's numeric activity IDs. This map is the single source of
 * truth for that translation. IDs per CCP/ESI industry docs:
 *   manufacturing 1, research_time 3, research_material 4, copying 5,
 *   invention 8, reaction 11.
 */
export const ACTIVITY_NAME_TO_ID: Record<ActivityName, number> = {
  manufacturing: 1,
  research_time: 3,
  research_material: 4,
  copying: 5,
  invention: 8,
  reaction: 11,
};

/**
 * Every activity CCP keys under a blueprint's `activities`, as the canonical
 * name list. Single source for iterating/typing the full activity set (the
 * `getBlueprintActivities` read + its `ActivityName` type) — distinct from
 * INDUSTRY_ACTIVITY_NAMES below, which is the narrow subset the resolver walks.
 * A co-located test pins this against ACTIVITY_NAME_TO_ID so the two can't drift.
 * ACTIVITY_NAME_TO_ID is typed Record\<ActivityName, number\> (ActivityName is derived
 * from this list), so a missing key is now a compile error and finite-key lookups
 * come back as `number`, not `number | undefined`; the test still pins the IDs.
 */
export const ALL_ACTIVITY_NAMES = [
  'manufacturing',
  'research_time',
  'research_material',
  'copying',
  'invention',
  'reaction',
] as const;
export type ActivityName = (typeof ALL_ACTIVITY_NAMES)[number];

/**
 * Live ESI still reports some reaction jobs under activity 9, the reaction id
 * the SDE retired in favour of 11. The SDE-fed planner never sees it.
 */
export const LEGACY_REACTION_ACTIVITY_ID = 9;

const ACTIVITY_ID_LABEL: Record<number, string> = {
  [ACTIVITY_NAME_TO_ID.manufacturing]: 'Manufacturing',
  [ACTIVITY_NAME_TO_ID.research_time]: 'TE Research',
  [ACTIVITY_NAME_TO_ID.research_material]: 'ME Research',
  [ACTIVITY_NAME_TO_ID.copying]: 'Copying',
  [ACTIVITY_NAME_TO_ID.invention]: 'Invention',
  [LEGACY_REACTION_ACTIVITY_ID]: 'Reaction',
  [ACTIVITY_NAME_TO_ID.reaction]: 'Reaction',
};

export function isScienceActivity(activityId: number): boolean {
  return (
    activityId === ACTIVITY_NAME_TO_ID.research_time ||
    activityId === ACTIVITY_NAME_TO_ID.research_material ||
    activityId === ACTIVITY_NAME_TO_ID.copying ||
    activityId === ACTIVITY_NAME_TO_ID.invention
  );
}

/** The display name of an industry activity id, or 'Industry' for one we do not name. */
export function activityLabel(activityId: number): string {
  return ACTIVITY_ID_LABEL[activityId] ?? 'Industry';
}

/**
 * The only activities the resolver + planner walk: 1 = manufacturing,
 * 11 = reactions, as CCP string keys. Invention (8), copying (5), and research
 * (3, 4) are deliberately EXCLUDED — invention has a probability dimension we
 * don't model, and copying/research don't produce a tradeable output type. A
 * contributor adding one of these must also update the resolver's leaf-detection
 * and the tracked-types union; don't just append here.
 */
export const INDUSTRY_ACTIVITY_NAMES = ['manufacturing', 'reaction'] as const;

/**
 * Reference blueprints pinned by the tree-resolver test fixture. Their
 * flat material totals are committed in
 * `__fixtures__/blueprint-flat-materials.json` and any change to the
 * resolver that breaks one of them fails CI. Also doubles as the
 * "sample blueprint set" feeding the idempotency hash so a CCP patch
 * touching any of them flips the hash.
 */
export const REFERENCE_BLUEPRINT_TYPE_IDS = [691, 24699, 23758] as const;

export const SDE_META_KEY_VERSION = 'sde_version';
/** The newest SDE build CCP had published when the refresh-sde cron last looked. */
export const SDE_META_KEY_LATEST_PUBLISHED = 'sde_latest_published';
export const SDE_META_KEY_TREE_HASH = 'tree_resolver_hash';

export const TREE_RESOLVER_ALGO_VERSION = 'v3-published-producer';

/** The Forge, Jita's region, whose market the price and history reads follow. */
export const THE_FORGE_REGION_ID = 10_000_002;

export const SDE_ENGINEERING_COMPLEX_GROUP_ID = 1404;
export const SDE_REFINERY_GROUP_ID = 1406;
export const SDE_CITADEL_GROUP_ID = 1657;
export const SDE_INDUSTRY_STRUCTURE_GROUP_IDS = [
  SDE_ENGINEERING_COMPLEX_GROUP_ID,
  SDE_REFINERY_GROUP_ID,
  SDE_CITADEL_GROUP_ID,
] as const;
export const SDE_STRUCTURE_MODULE_CATEGORY_ID = 66;
export const SDE_SKILL_CATEGORY_ID = 16;

/**
 * Dogma attribute ids for fit-matching structure rigs. A rig FITS a structure
 * when one of its `canFitShipGroup01/02/03` attrs equals the structure's group
 * id AND its rig-size attr equals the structure's (CCP's actual fitting rule —
 * not a "role"). Whether a rig is an industry rig, and what it bonuses, comes
 * from CCP's industry modifier sources (`industry_modifiers`), not from these.
 */
export const STRUCTURE_RIG_SIZE_ATTR = 1547;
export const RIG_CAN_FIT_GROUP_ATTRS = [1298, 1299, 1300] as const;

export const DOGMA_ATTR_MANUFACTURE_TIME_PER_LEVEL = 1982;

/**
 * Standup Capital Shipyard I: the service module a structure must fit to build
 * capital ships. Which hulls take it comes from the module's own
 * canFitShipType / canFitShipGroup attributes, not from a list kept here.
 */
export const SDE_CAPITAL_SHIPYARD_TYPE_ID = 35881;

/** Every cache derived from SDE tables; the refresh-sde cron revalidates it after a re-ingest. */
export const SDE_CACHE_TAG = 'sde';
/** The cached SDE version read alone; the cron revalidates it when it sees a newer build. */
export const SDE_VERSION_CACHE_TAG = 'sde-version';

// sde_version and its updated_at remain the installed build and last import time.
export const SDE_META_KEY_FINGERPRINT = 'sde_table_fingerprint';
export const SDE_INSTALLED_RELEASE = 'sde_installed_release';
/** Tells ZIP installations of one build apart in Atlas URLs. Empty for an HTTP release, which names itself. */
export const SDE_ASSET_IDENTITY = 'sde_asset_identity';
export const SDE_PUBLISHED_RELEASE = 'sde_published_release';
export const SDE_STATUS = 'sde_status';
export const SDE_GENERATION = 'sde_generation';
export const SDE_INVALIDATED_GENERATION = 'sde_invalidated_generation';
/** Counts every change between current and not current, which is all that readers show of the status. */
export const SDE_STATUS_REVISION = 'sde_status_revision';
export const SDE_INVALIDATED_STATUS_REVISION = 'sde_invalidated_status_revision';
/** When every held station name was last read back from ESI. */
export const SDE_STATION_NAMES_CHECKED = 'sde_station_names_checked';
export const SDE_PREVIOUS_RELEASE = 'sde_previous_release';
export const SDE_BLOCKED_FINGERPRINT = 'sde_blocked_fingerprint';
