import { isCompactDirectory, type CompactDirectory } from './compact-directory';
import { z } from 'zod';
import { int4IdSchema, positiveIdSchema } from '@/lib/id-schemas';
import {
  defineEndpoint,
  jsonBody,
  problem,
} from '@/transport/endpoint';
import type { IngestSummary } from './ingest';
import type { ResolveSummary } from './tree-resolver';
import type { StationSearchEntry } from './stations-search';
import type { SystemSearchEntry } from './systems-search';
import type {
  AdjacencyAsset,
  AdjacencyEntry,
  SystemDirectoryAsset,
  WormholeCodexAsset,
  WormholeCodexEntry,
} from './universe-assets';
import {
  FAR_SIDE_WORMHOLE_CODE,
  WORMHOLE_EFFECTS,
  WORMHOLE_SIZE_CLASSES,
  WORMHOLE_TYPE_CODE,
} from './wormhole-contract';

export const ENTITY_NAMES_MAX_IDS = 200;
/** Per client IP. A page asks once per names hook, so this leaves room for busy pages while capping what an anonymous caller can make ESI resolve. */
export const ENTITY_NAMES_LIMIT_PER_MINUTE = 60;
export const TYPE_NAMES_MAX_IDS = 200;

export const typeNamesRequestSchema = z.object({
  ids: z.array(int4IdSchema).min(1).max(TYPE_NAMES_MAX_IDS),
});

export const entityNamesRequestSchema = z.object({
  ids: z.array(positiveIdSchema).min(1).max(ENTITY_NAMES_MAX_IDS),
});

const entityNamesResponseSchema = z.object({
  names: z.record(z.string(), z.string()),
  /** Ids ESI could not answer for this time (as opposed to ids it does not know), worth asking again. */
  pending: z.array(z.number()).optional(),
});

const generationSchema = z.string().regex(/^(0|[1-9]\d{0,18})$/);
export const sdeAdminFormSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('retry'),
    generation: generationSchema,
    previous: z.undefined().optional(),
  }),
  z.object({
    action: z.literal('rollback'),
    generation: generationSchema,
    // A prior installation may be an HTTP release, legacy build or ZIP.
    previous: z.string().regex(/^(?:\d{8}T\d{6}Z|\d{1,19}|zip)$/),
  }),
]);
export type SdeAdminCommand = z.infer<typeof sdeAdminFormSchema>;

export type SdePipelineSummary = {
  phaseMs: Record<'download' | 'names' | 'prepare' | 'validate' | 'assets' | 'retain' | 'replace' | 'planner', number>;
  ingest: IngestSummary;
  resolve: ResolveSummary;
  seed: {
    tracked: number;
    missing: number;
    inserted: number;
  };
  stationNames: {
    carried: number;
    resolved: number;
    unresolved: number;
    batches: { answered: number; failed: number; skipped: number };
  };
  durationMs: number;
};

export const entityNamesEndpoint = defineEndpoint({
  method: 'POST',
  path: '/api/eve/names',
  request: entityNamesRequestSchema,
  responses: {
    200: jsonBody(entityNamesResponseSchema),
    400: problem('invalid_json', 'invalid_body'),
    429: problem('rate_limited'),
  },
});

export const typeNamesEndpoint = defineEndpoint({
  method: 'POST',
  path: '/api/eve/type-names',
  request: typeNamesRequestSchema,
  responses: {
    200: jsonBody(entityNamesResponseSchema),
    400: problem('invalid_json', 'invalid_body'),
  },
});

export type CronRefreshSdeResponse =
  | { status: 'failed' }
  | { status: 'skipped' }
  | { status: 'up-to-date'; sdeVersion: string }
  | { status: 'remote-unreachable'; sdeVersion: string }
  | { status: 'busy'; message: string }
  | {
      status: 'reingested';
      sdeVersionBefore: string | null;
      sdeVersionAfter: string | null;
      summary: SdePipelineSummary;
      marketPrices: { total: number; priced: number };
    };

function isSystem(row: unknown): row is SystemSearchEntry {
  return typeof row === 'object' && row !== null && 'id' in row && Number.isFinite(row.id)
    && 'name' in row && typeof row.name === 'string'
    && 'security' in row && (row.security === null || Number.isFinite(row.security));
}

const systemsResponseSchema = z.object({
  systems: z.custom<SystemSearchEntry[]>(rows => Array.isArray(rows) && rows.every(isSystem)),
});
export const systemsEndpoint = defineEndpoint({
  method: 'GET',
  path: '/api/industry/systems',
  request: null,
  responses: {
    200: jsonBody(systemsResponseSchema),
  },
});

const skillCatalogGroupSchema = z.object({
  groupId: z.number(),
  name: z.string(),
  skills: z.array(z.object({ typeId: z.number(), name: z.string(), rank: z.number() })),
});
export type SkillCatalogGroup = z.infer<typeof skillCatalogGroupSchema>;

/** Every published skill by group: the same for every account, so served on its own rather than in each board answer. */
export const skillCatalogEndpoint = defineEndpoint({
  method: 'GET',
  path: '/api/eve/skill-catalog',
  request: null,
  responses: {
    200: jsonBody(z.object({ groups: z.array(skillCatalogGroupSchema) })),
  },
});

function isStation(row: unknown): row is StationSearchEntry {
  return isSystem(row) && 'systemId' in row && Number.isFinite(row.systemId)
    && (!('systemName' in row) || typeof row.systemName === 'string');
}

const stationsSchema = z.custom<StationSearchEntry[]>(rows => Array.isArray(rows) && rows.every(isStation));

export const stationsEndpoint = defineEndpoint({
  method: 'GET',
  path: '/api/industry/stations',
  request: null,
  responses: {
    200: jsonBody(z.object({ stations: stationsSchema })),
  },
});

const universeAssetVersionSchema = z.string().min(1).max(64);

export const UNIVERSE_ASSET_CACHE_CONTROL =
  'public, max-age=31536000, immutable';

export const universeAssetVersionParamsSchema = z.object({
  version: universeAssetVersionSchema,
});

const universeAssetManifestResponseSchema = z.object({
  version: universeAssetVersionSchema,
});

const systemDirectoryEntrySchema = z.object({
  id: z.number().int(),
  name: z.string(),
  regionName: z.string(),
  whClassId: z.number().int().nullable(),
  security: z.number().nullable(),
  effect: z.enum(WORMHOLE_EFFECTS).nullable(),
});

const systemDirectoryResponseSchema = z.object({
  version: universeAssetVersionSchema,
  systems: z.array(systemDirectoryEntrySchema),
}) satisfies z.ZodType<SystemDirectoryAsset>;

// Validate the immutable graph in place. Cloning every edge and distance
// through nested Zod arrays costs as much as walking the graph on first use.
function isAdjacency(value: unknown): value is AdjacencyEntry[] {
  if (!Array.isArray(value)) return false;
  for (const row of value) {
    if (!Array.isArray(row) || row.length !== 2) return false;
    const [id, neighbours] = row;
    if (!Number.isSafeInteger(id) || !Array.isArray(neighbours)) return false;
    for (const neighbour of neighbours) {
      if (!Number.isSafeInteger(neighbour)) return false;
    }
  }
  return true;
}

function isHubDistances(value: unknown): value is (number | null)[] {
  if (!Array.isArray(value)) return false;
  for (const jumps of value) {
    if (jumps !== null && (!Number.isSafeInteger(jumps) || jumps < 0)) return false;
  }
  return true;
}

const adjacencyResponseSchema = z.object({
  version: universeAssetVersionSchema,
  adjacency: z.custom<AdjacencyEntry[]>(isAdjacency),
  hubDistances: z.custom<(number | null)[]>(isHubDistances).optional(),
}) satisfies z.ZodType<AdjacencyAsset>;

const typedWormholeCodexEntrySchema = z.object({
  code: z.string().regex(WORMHOLE_TYPE_CODE),
  typeId: z.number().int().positive(),
  farSide: z.literal(false),
  totalMass: z.number(),
  maxJumpMass: z.number(),
  massRegen: z.number(),
  lifetimeMinutes: z.number(),
  sizeClass: z.enum(WORMHOLE_SIZE_CLASSES),
  targetClass: z.number(),
});

const farSideWormholeCodexEntrySchema = z.object({
  code: z.literal(FAR_SIDE_WORMHOLE_CODE),
  typeId: z.number().int().positive(),
  farSide: z.literal(true),
});

const wormholeCodexEntrySchema = z.discriminatedUnion('farSide', [
  typedWormholeCodexEntrySchema,
  farSideWormholeCodexEntrySchema,
]) satisfies z.ZodType<WormholeCodexEntry>;

const wormholeEffectEntrySchema = z.object({
  effect: z.enum(WORMHOLE_EFFECTS),
  wormholeClass: z.number().int(),
  typeId: z.number().int().positive(),
  modifiers: z.array(z.object({
    attributeId: z.number().int(),
    label: z.string(),
    percent: z.number(),
  })),
});

const wormholeCodexResponseSchema = z.object({
  version: universeAssetVersionSchema,
  types: z.array(wormholeCodexEntrySchema),
  // Defaults so a codex from an older asset layout still parses; only the
  // effect lists go empty rather than the whole codex failing.
  effects: z.array(wormholeEffectEntrySchema).default([]),
}) satisfies z.ZodType<WormholeCodexAsset, unknown>;

export const universeAssetManifestEndpoint = defineEndpoint({
  method: 'GET',
  path: '/api/universe/assets',
  request: null,
  responses: {
    200: jsonBody(universeAssetManifestResponseSchema),
    503: problem('sde_unavailable'),
  },
});

export const systemDirectoryEndpoint = defineEndpoint({
  method: 'GET',
  path: '/api/universe/assets/[version]/systems',
  request: null,
  params: universeAssetVersionParamsSchema,
  responses: {
    200: jsonBody(systemDirectoryResponseSchema),
    404: problem('asset_version_not_found'),
  },
});

export const adjacencyEndpoint = defineEndpoint({
  method: 'GET',
  path: '/api/universe/assets/[version]/adjacency',
  request: null,
  params: universeAssetVersionParamsSchema,
  responses: {
    200: jsonBody(adjacencyResponseSchema),
    404: problem('asset_version_not_found'),
  },
});

export const wormholeCodexEndpoint = defineEndpoint({
  method: 'GET',
  path: '/api/universe/assets/[version]/wormholes',
  request: null,
  params: universeAssetVersionParamsSchema,
  responses: {
    200: jsonBody(wormholeCodexResponseSchema),
    404: problem('asset_version_not_found'),
  },
});

export const versionedStationsEndpoint = defineEndpoint({
  method: 'GET',
  path: '/api/universe/assets/[version]/stations',
  request: null,
  params: universeAssetVersionParamsSchema,
  responses: {
    200: jsonBody(z.object({ stations: stationsSchema }).extend({ version: z.string() })),
    404: problem('asset_version_not_found'),
  },
});

export const versionedSystemsEndpoint = defineEndpoint({
  method: 'GET',
  path: '/api/universe/assets/[version]/system-search',
  request: null,
  params: universeAssetVersionParamsSchema,
  responses: {
    200: jsonBody(systemsResponseSchema.extend({ version: z.string() })),
    404: problem('asset_version_not_found'),
  },
});

export const versionedGroupsEndpoint = defineEndpoint({
  method: 'GET',
  path: '/api/universe/assets/[version]/skills',
  request: null,
  params: universeAssetVersionParamsSchema,
  responses: {
    200: jsonBody(z.object({ groups: z.array(skillCatalogGroupSchema) }).extend({ version: z.string() })),
    404: problem('asset_version_not_found'),
  },
});

export const compactDirectoryEndpoint = defineEndpoint({
  method: 'GET',
  path: '/api/universe/assets/[version]/directory',
  request: null,
  params: universeAssetVersionParamsSchema,
  responses: {
    200: jsonBody(z.custom<CompactDirectory>(isCompactDirectory)),
    404: problem('asset_version_not_found'),
  },
});
