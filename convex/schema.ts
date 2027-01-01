import { defineSchema, defineTable } from 'convex/server';
import { v } from 'convex/values';
import {
  connectionDoorValidator,
  connectionIdentityValidator,
  connectionLifetimeValidator,
  connectionResolutionValidator,
  connectionTombstoneValidator,
  mapClaimCharactersValidator,
  mapEventKindValidator,
  mapEventPayloadValidator,
  mapRoleValidator,
  massObservationFields,
  noteTargetKindValidator,
  optionalTimestampValidator,
  scannedKindValidator,
  shipSizeValidator,
  wormholeTypeCodeValidator,
} from './lib/mapEntityContracts';
import { CONVEX_JOBS } from '@/data/job-runs/convex-jobs';
import { SYNC_DATASET_HISTORY } from '@/lib/sync-engine';
import { runObservabilityFields } from './lib/syncFields';

const syncDataset = v.union(...SYNC_DATASET_HISTORY.map((dataset) => v.literal(dataset)));

const linkedSignatureMass = v.optional(v.object({
  signatureId: v.string(),
  report: v.object(massObservationFields),
  aligned: v.optional(v.object(massObservationFields)),
  cleared: v.optional(v.boolean()),
}));

export default defineSchema({
  syncSubjects: defineTable({
    dataset: syncDataset,
    userId: v.string(),
    status: v.union(v.literal('idle'), v.literal('running')),
    lastRequestedAt: v.number(),
    workId: v.union(v.string(), v.null()),
    nextDueAt: v.union(v.number(), v.null()),
    minExpiresAt: v.union(v.number(), v.null()),
    syncedCharacterIds: v.array(v.number()),
    coveredCharacterIds: v.optional(v.array(v.number())),
    lastFinishedAt: v.union(v.number(), v.null()),
    ...runObservabilityFields,
  })
    .index('by_user_dataset', ['userId', 'dataset'])
    .index('by_next_due', ['nextDueAt'])
    .index('by_dataset', ['dataset']),

  // Per-user location sync state. jobId is the one scheduled syncUser run
  // (pending or in flight) and runId the generation that run carries; a
  // result whose generation no longer matches is dropped.
  locationSync: defineTable({
    userId: v.string(),
    runId: v.number(),
    jobId: v.union(v.id('_scheduled_functions'), v.null()),
    minExpiresAt: v.union(v.number(), v.null()),
    syncedCharacterIds: v.array(v.number()),
    coveredCharacterIds: v.array(v.number()),
    lastFinishedAt: v.union(v.number(), v.null()),
    // When the last run ended, success or failure. The heartbeat never
    // schedules a run sooner than the cadence floor after it.
    lastRunAt: v.optional(v.number()),
  }).index('by_user', ['userId']),

  // One row per scheduled job: its latest run.
  cronRuns: defineTable({
    job: v.union(...CONVEX_JOBS.map(({ name }) => v.literal(name))),
    startedAt: v.number(),
    failedAttempts: v.number(),
    reason: v.union(v.string(), v.null()),
    retryAt: v.union(v.number(), v.null()),
    // When this streak of failures last raised an alert.
    alertedAt: v.union(v.number(), v.null()),
  }).index('by_job', ['job']),

  syncPresence: defineTable({
    dataset: syncDataset,
    userId: v.string(),
    lastSeenAt: v.number(),
    lastVisibleAt: v.optional(v.number()),
    tabId: v.optional(v.string()),
    leftTabId: v.optional(v.string()),
    expiryJobId: v.optional(v.id('_scheduled_functions')),
  })
    .index('by_user_dataset', ['userId', 'dataset'])
    .index('by_last_seen', ['lastSeenAt'])
    .index('by_dataset', ['dataset']),

  characterOnline: defineTable({
    userId: v.string(),
    characterId: v.number(),
    online: v.boolean(),
    etag: v.union(v.string(), v.null()),
  })
    .index('by_user', ['userId'])
    .index('by_user_character', ['userId', 'characterId']),

  mapAccess: defineTable({
    mapId: v.string(),
    userId: v.string(),
    roles: v.array(mapRoleValidator),
    characters: v.optional(mapClaimCharactersValidator),
  })
    .index('by_map', ['mapId'])
    .index('by_map_user', ['mapId', 'userId'])
    .index('by_user', ['userId']),

  mapAccessProjectionWatermarks: defineTable({
    mapId: v.string(),
    revision: v.number(),
    // Set once a claim set carried characters; later sets without them are refused.
    characterScoped: v.optional(v.boolean()),
    scopingPending: v.optional(v.boolean()),
  }).index('by_map', ['mapId']),

  mapSystems: defineTable({
    mapId: v.string(),
    systemId: v.number(),
    deletedAt: optionalTimestampValidator,
    purgeAfter: optionalTimestampValidator,
  })
    .index('by_map', ['mapId'])
    .index('by_map_system', ['mapId', 'systemId'])
    .index('by_purge_after', ['purgeAfter']),

  mapConnections: defineTable({
    mapId: v.string(),
    fromSystemId: v.number(),
    toSystemId: v.union(v.number(), v.null()),
    from: connectionDoorValidator,
    to: connectionDoorValidator,
    ...massObservationFields,
    linkedMass: v.optional(v.object({
      base: v.object(massObservationFields),
      from: linkedSignatureMass,
      to: linkedSignatureMass,
    })),
    shipSize: shipSizeValidator,
    identity: connectionIdentityValidator,
    lifetime: connectionLifetimeValidator,
    resolution: connectionResolutionValidator,
    tombstone: connectionTombstoneValidator,
    observedMassKg: v.optional(v.number()),
    travelId: v.optional(v.string()),
    massCheckpoints: v.optional(v.array(v.object({ at: v.number(), totalKg: v.number() }))),
    firstCrossingAt: v.optional(v.number()),
    lastCrossingAt: v.optional(v.number()),
    observationKey: v.optional(v.string()),
    firstSeenAt: v.optional(v.number()),
    staticCode: v.optional(v.string()),
    seatOrderAt: v.optional(v.number()),
  })
    .index('by_map', ['mapId'])
    .index('by_map_from', ['mapId', 'fromSystemId'])
    .index('by_live_pair', ['mapId', 'fromSystemId', 'toSystemId', 'tombstone.kind'])
    .index('by_origin_resolution_live', ['mapId', 'fromSystemId', 'resolution.kind', 'tombstone.kind'])
    .index('by_map_to', ['mapId', 'toSystemId'])
    .index('by_tombstone_death_latest', ['tombstone.kind', 'lifetime.latestAt'])
    .index('by_purge_after', ['tombstone.purgeAfter']),

  mapJumpBookkeeping: defineTable({
    mapId: v.string(),
    characterId: v.number(),
    lastProcessedTransitionAt: v.number(),
  })
    .index('by_map', ['mapId'])
    .index('by_map_character', ['mapId', 'characterId'])
    .index('by_character', ['characterId']),

  mapEvents: defineTable({
    mapId: v.string(),
    at: v.number(),
    kind: mapEventKindValidator,
    actor: v.string(),
    payload: mapEventPayloadValidator,
    purgeAfter: v.number(),
  })
    .index('by_map', ['mapId', 'at'])
    .index('by_purge_after', ['purgeAfter']),

  mapSignatures: defineTable({
    mapId: v.string(),
    systemId: v.number(),
    signatureId: v.string(),
    kind: v.optional(scannedKindValidator),
    group: v.union(v.string(), v.null()),
    typeName: v.union(v.string(), v.null()),
    signalPct: v.optional(v.union(v.number(), v.null())),
    wormholeTypeCode: wormholeTypeCodeValidator,
    deletedAt: v.union(v.number(), v.null()),
    purgeAfter: v.union(v.number(), v.null()),
  })
    .index('by_map', ['mapId'])
    .index('by_map_signature', ['mapId', 'systemId', 'signatureId'])
    .index('by_map_live_group', ['mapId', 'deletedAt', 'group'])
    .index('by_purge_after', ['purgeAfter']),

  mapNotes: defineTable({
    mapId: v.string(),
    targetKind: noteTargetKindValidator,
    targetId: v.string(),
    body: v.string(),
  })
    .index('by_map', ['mapId'])
    .index('by_map_target', ['mapId', 'targetKind', 'targetId']),

  mapSignatureActivity: defineTable({
    mapId: v.string(),
    systemId: v.number(),
    signatureId: v.string(),
    lastSeenAt: v.number(),
  })
    .index('by_map', ['mapId'])
    .index('by_map_signature', ['mapId', 'systemId', 'signatureId']),

  accountMergeTrackingReceipts: defineTable({
    operationId: v.string(),
  }).index('by_operation', ['operationId']),

  mapTracking: defineTable({
    mapId: v.string(),
    userId: v.string(),
    characterId: v.number(),
  })
    .index('by_map', ['mapId'])
    .index('by_map_character', ['mapId', 'characterId'])
    .index('by_map_user', ['mapId', 'userId'])
    .index('by_user_character', ['userId', 'characterId']),

  characterLocation: defineTable({
    userId: v.string(),
    characterId: v.number(),
    solarSystemId: v.number(),
    stationId: v.union(v.number(), v.null()),
    structureId: v.union(v.number(), v.null()),
    shipTypeId: v.union(v.number(), v.null()),
    prevSolarSystemId: v.union(v.number(), v.null()),
    prevFresh: v.boolean(),
    transitionObservedAt: v.optional(v.number()),
    observedAt: v.number(),
    // Legacy validators stay readable until a pilot's next visible update.
    etagLocation: v.optional(v.union(v.string(), v.null())),
    etagShip: v.optional(v.union(v.string(), v.null())),
  })
    .index('by_user_character', ['userId', 'characterId']),

  characterLocationEtags: defineTable({
    userId: v.string(),
    characterId: v.number(),
    etagLocation: v.union(v.string(), v.null()),
    etagShip: v.union(v.string(), v.null()),
  })
    .index('by_user_character', ['userId', 'characterId']),

  characterLocationCovered: defineTable({
    userId: v.string(),
    characterId: v.number(),
  })
    .index('by_user_character', ['userId', 'characterId']),

  characterLocationOnline: defineTable({
    userId: v.string(),
    characterId: v.number(),
    online: v.boolean(),
    etagOnline: v.union(v.string(), v.null()),
    onlineExpiresAt: v.number(),
  })
    .index('by_user_character', ['userId', 'characterId']),

  characterLocationAccess: defineTable({
    userId: v.string(),
    characterId: v.number(),
    accessToken: v.string(),
    expiresAt: v.number(),
    updatedAt: v.number(),
  })
    .index('by_user_character', ['userId', 'characterId']),
});
