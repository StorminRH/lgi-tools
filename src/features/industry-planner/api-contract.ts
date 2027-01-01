import { universeAssetVersionParamsSchema } from '@/data/eve-data/api-contract';
import { refreshStateSchema } from '@/lib/live-dataset';
import { z } from 'zod';
import { enteredBonusesSchema } from '@/data/industry-math/entered-bonuses';
import { SECURITY_CLASSES } from '@/data/eve-data/security';
import {
  PRODUCTION_ACTIVITIES,
  PRODUCTION_MODIFIER_KINDS,
  type ProductionModifier,
} from '@/data/eve-data/structures';
import { int4IdSchema, ownedRowIdSchema, positiveIdSchema } from '@/lib/id-schemas';
import { ESI_OWNER_TYPES } from '@/platform/owner-sync/owner-type';
import {
  defineEndpoint,
  jsonBody,
  problem,
} from '@/transport/endpoint';
import { facilitySystemSchema } from './profiles/profile-document';
import { planSnapshotWireSchema } from './template-snapshot';
import type {
  AssetHolding,
  BlueprintIndexEntry,
  OwnedAssetEntry,
  OwnedAssetsResponse,
  OwnedBlueprintMeEntry,
  OwnedBlueprintsResponse,
  SystemJobCostIndex,
} from './types';

function isBlueprint(row: unknown): row is BlueprintIndexEntry {
  return typeof row === 'object' && row !== null
    && 'blueprintTypeId' in row && Number.isFinite(row.blueprintTypeId)
    && 'productTypeId' in row && Number.isFinite(row.productTypeId)
    && 'name' in row && typeof row.name === 'string';
}

const blueprintsResponseSchema = z.object({
  blueprints: z.custom<BlueprintIndexEntry[]>(rows => Array.isArray(rows) && rows.every(isBlueprint)),
});
export const blueprintsEndpoint = defineEndpoint({
  method: 'GET',
  path: '/api/industry/blueprints',
  request: null,
  responses: {
    200: jsonBody(blueprintsResponseSchema),
  },
});

/** Enough for every facility a profile runs jobs in. */
const MAX_COST_INDEX_SYSTEMS = 64;

export const costIndicesRequestSchema = z.object({
  systemIds: z.array(int4IdSchema).max(MAX_COST_INDEX_SYSTEMS),
});

const systemCostIndexSchema = z.object({
  systemId: z.number(),
  manufacturing: z.number().nullable(),
  reaction: z.number().nullable(),
}) satisfies z.ZodType<SystemJobCostIndex>;

const costIndicesResponseSchema = z.object({
  systems: z.array(systemCostIndexSchema),
});
export const costIndicesEndpoint = defineEndpoint({
  method: 'POST',
  path: '/api/industry/cost-indices',
  request: costIndicesRequestSchema,
  responses: {
    200: jsonBody(costIndicesResponseSchema),
    400: problem('invalid_json', 'invalid_body'),
  },
});

export const ownedBlueprintsRequestSchema = z.object({
  blueprintTypeIds: z.array(int4IdSchema).max(4096),
});

const ownedBlueprintMeEntrySchema = z.object({
  blueprintTypeId: z.number(),
  me: z.number(),
  te: z.number(),
  ownerType: z.enum(ESI_OWNER_TYPES),
  ownerName: z.string(),
  locationName: z.string(),
  locationFlag: z.string(),
  containerName: z.string().nullable(),
}) satisfies z.ZodType<OwnedBlueprintMeEntry>;

const ownedBlueprintsResponseSchema = z.object({
  blueprints: z.array(ownedBlueprintMeEntrySchema),
  refreshing: refreshStateSchema,
}) satisfies z.ZodType<OwnedBlueprintsResponse>;

export const ownedBlueprintsEndpoint = defineEndpoint({
  method: 'POST',
  path: '/api/industry/owned-blueprints',
  request: ownedBlueprintsRequestSchema,
  responses: {
    200: jsonBody(ownedBlueprintsResponseSchema),
    400: problem('invalid_json', 'invalid_body'),
  },
});

export const ownedAssetsRequestSchema = z.object({
  typeIds: z.array(int4IdSchema).max(4096),
});

const assetHoldingSchema = z.object({
  ownerType: z.enum(ESI_OWNER_TYPES),
  ownerName: z.string(),
  locationName: z.string(),
  locationFlag: z.string(),
  containerName: z.string().nullable(),
  quantity: z.number(),
}) satisfies z.ZodType<AssetHolding>;

const ownedAssetEntrySchema = z.object({
  typeId: z.number(),
  ownedQty: z.number(),
  heldBy: z.array(assetHoldingSchema),
}) satisfies z.ZodType<OwnedAssetEntry>;

const ownedAssetsResponseSchema = z.object({
  assets: z.array(ownedAssetEntrySchema),
  refreshing: refreshStateSchema,
}) satisfies z.ZodType<OwnedAssetsResponse>;

export const ownedAssetsEndpoint = defineEndpoint({
  method: 'POST',
  path: '/api/industry/owned-assets',
  request: ownedAssetsRequestSchema,
  responses: {
    200: jsonBody(ownedAssetsResponseSchema),
    400: problem('invalid_json', 'invalid_body'),
  },
});

export const skillLevelsRequestSchema = z.object({
  characterId: positiveIdSchema,
});

const skillLevelsResponseSchema = z.object({
  levels: z.record(z.string(), z.number()).nullable(),
});
export const skillLevelsEndpoint = defineEndpoint({
  method: 'POST',
  path: '/api/industry/skill-levels',
  request: skillLevelsRequestSchema,
  responses: {
    200: jsonBody(skillLevelsResponseSchema),
    400: problem('invalid_json', 'invalid_body'),
  },
});

const teamSkillLevelsResponseSchema = z.object({
  characters: z.array(
    z.object({
      characterId: z.number(),
      levels: z.record(z.string(), z.number()).nullable(),
    }),
  ),
  refreshing: refreshStateSchema,
});
export const teamSkillLevelsEndpoint = defineEndpoint({
  method: 'GET',
  path: '/api/industry/team-skill-levels',
  request: null,
  responses: {
    200: jsonBody(teamSkillLevelsResponseSchema),
  },
});

const structureModifierSchema = z.object({
  activity: z.enum(PRODUCTION_ACTIVITIES),
  kind: z.enum(PRODUCTION_MODIFIER_KINDS),
  filterId: z.number().nullable(),
  factor: z.object({ high: z.number(), low: z.number(), null: z.number() }),
}) satisfies z.ZodType<ProductionModifier>;
export type StructureModifier = z.infer<typeof structureModifierSchema>;

export const availableStructureSchema = z.object({
  id: z.string(),
  source: z.enum(['custom', 'corp']),
  name: z.string(),
  structureTypeId: z.number(),
  groupId: z.number(),
  hostsCapitals: z.boolean(),
  systemId: z.number().nullable(),
  system: facilitySystemSchema.optional(),
  modifiers: z.array(structureModifierSchema),
  securityClass: z.enum(SECURITY_CLASSES).nullable(),
  taxPct: z.number().nullable(),
  enteredBonuses: enteredBonusesSchema.nullable(),
});

export const availableStructuresResponseSchema = z.object({
  structures: z.array(availableStructureSchema),
  /** The same for every structure, so sent once. */
  targetFilterSets: z.array(z.array(z.number())),
  refreshing: refreshStateSchema,
});

export type AvailableStructureWire = z.infer<typeof availableStructureSchema>;
export type AvailableStructuresResponse = z.infer<typeof availableStructuresResponseSchema>;

export const availableStructuresEndpoint = defineEndpoint({
  method: 'GET',
  path: '/api/account/structures',
  compactResponse: true,
  request: null,
  responses: {
    200: jsonBody(availableStructuresResponseSchema),
  },
});

const MAX_SAVED_PLAN_NAME_LEN = 80;
export const MAX_SAVED_PLANS_PER_USER = 50;
const MAX_SAVED_PLAN_SNAPSHOT_BYTES = 16_384;

const savedPlanName = z.string().trim().min(1).max(MAX_SAVED_PLAN_NAME_LEN);

const savedPlanRowSchema = z.object({
  id: z.string(),
  name: z.string(),
  favorite: z.boolean(),
  blueprintTypeId: z.number(),
  productTypeId: z.number(),
  productName: z.string(),
  snapshot: planSnapshotWireSchema,
  updatedAt: z.string(),
});
export type SavedPlanRow = z.infer<typeof savedPlanRowSchema>;

const savedPlansResponseSchema = z.object({
  plans: z.array(savedPlanRowSchema),
});
export const savedPlansEndpoint = defineEndpoint({
  method: 'GET',
  path: '/api/account/saved-plans',
  request: null,
  responses: {
    200: jsonBody(savedPlansResponseSchema),
  },
});

export const createSavedPlanRequestSchema = z.object({
  name: savedPlanName,
  snapshot: planSnapshotWireSchema.refine(
    (snap) => JSON.stringify(snap).length <= MAX_SAVED_PLAN_SNAPSHOT_BYTES,
    'snapshot too large',
  ),
});
export const createSavedPlanEndpoint = defineEndpoint({
  method: 'POST',
  path: '/api/account/saved-plans',
  request: createSavedPlanRequestSchema,
  responses: {
    201: jsonBody(savedPlansResponseSchema),
    400: problem('invalid_json', 'invalid_body', 'unknown_blueprint'),
    401: problem('unauthenticated'),
    403: problem('cross_origin'),
    409: problem('template_limit'),
  },
});

export const renameSavedPlanRequestSchema = z.object({
  id: ownedRowIdSchema,
  name: savedPlanName,
});
export const renameSavedPlanEndpoint = defineEndpoint({
  method: 'POST',
  path: '/api/account/saved-plans/rename',
  request: renameSavedPlanRequestSchema,
  responses: {
    200: jsonBody(savedPlansResponseSchema),
    400: problem('invalid_json', 'invalid_body'),
    401: problem('unauthenticated'),
    403: problem('cross_origin'),
  },
});

export const favoriteSavedPlanRequestSchema = z.object({
  id: ownedRowIdSchema,
  favorite: z.boolean(),
});
export const favoriteSavedPlanEndpoint = defineEndpoint({
  method: 'POST',
  path: '/api/account/saved-plans/favorite',
  request: favoriteSavedPlanRequestSchema,
  responses: {
    200: jsonBody(savedPlansResponseSchema),
    400: problem('invalid_json', 'invalid_body'),
    401: problem('unauthenticated'),
    403: problem('cross_origin'),
  },
});

export const deleteSavedPlanRequestSchema = z.object({
  id: ownedRowIdSchema,
});
export const deleteSavedPlanEndpoint = defineEndpoint({
  method: 'POST',
  path: '/api/account/saved-plans/delete',
  request: deleteSavedPlanRequestSchema,
  responses: {
    200: jsonBody(savedPlansResponseSchema),
    400: problem('invalid_json', 'invalid_body'),
    401: problem('unauthenticated'),
    403: problem('cross_origin'),
  },
});

export const versionedBlueprintsEndpoint = defineEndpoint({
  method: 'GET',
  path: '/api/universe/assets/[version]/blueprints',
  request: null,
  params: universeAssetVersionParamsSchema,
  responses: {
    200: jsonBody(blueprintsResponseSchema.extend({ version: z.string() })),
    404: problem('asset_version_not_found'),
  },
});
