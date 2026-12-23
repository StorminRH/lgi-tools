import type { PgTable } from 'drizzle-orm/pg-core';
import * as schema from '../drizzle-schema';

export type SliceId =
  | 'data/announcements'
  | 'data/corp-holdings'
  | 'data/domain-events'
  | 'data/esi-snapshots'
  | 'data/esi-store'
  | 'data/eve-data'
  | 'data/gsc'
  | 'data/industry-indices'
  | 'data/job-runs'
  | 'data/market-history'
  | 'data/market-prices'
  | 'data/maps'
  | 'data/location-tracking'
  | 'data/preferences'
  | 'data/telemetry'
  | 'data/wh-observations'
  | 'data/wh-statics'
  | 'features/character-sheet'
  | 'features/custom-structures'
  | 'features/industry-jobs'
  | 'features/industry-planner'
  | 'features/net-worth'
  | 'features/owned-assets'
  | 'features/owned-blueprints'
  | 'features/owned-structures'
  | 'features/skill-queue'
  | 'features/wormhole-sites'
  | 'platform/auth'
  | 'composition/account-lifecycle'
  | 'composition/pipelines'
  | 'composition/synthetic-pilot-store.ts'
  | 'scripts';

export type DataClassId =
  | 'global-reference'
  | 'identity-credential'
  | 'personal'
  | 'corp-shared'
  | 'operational';

export interface DataClassDecision {
  readonly decision: 'application-authorization-only' | 'application-plus-rls';
  readonly justification: string;
  readonly reviewTrigger: string;
}

const NO_DB_IDENTITY =
  'the runtime holds one shared database role (today neondb_owner, post-cutover lgi_runtime) with no per-request database identity, so an RLS policy would have no subject to bind to';
const IDENTITY_CAMPAIGN =
  'the backlogged RLS tenant-isolation campaign, which propagates per-request identity to the database connection';

export const DATA_CLASS_DECISIONS: Record<DataClassId, DataClassDecision> = {
  'global-reference': {
    decision: 'application-authorization-only',
    justification: `Catalogue and market data is identical for every viewer and carries no tenant axis to isolate; ${NO_DB_IDENTITY}.`,
    reviewTrigger: 'A per-viewer or licensed subset of the reference corpus is introduced.',
  },
  'identity-credential': {
    decision: 'application-authorization-only',
    justification: `Better Auth reaches these tables through its own adapter on the shared runtime role, so a policy would filter the authenticator itself; ${NO_DB_IDENTITY}.`,
    reviewTrigger: `${IDENTITY_CAMPAIGN}, or adopting an auth adapter that connects as the authenticated subject.`,
  },
  personal: {
    decision: 'application-authorization-only',
    justification: `Every read and write is scoped by a user id or resolved owner key in the owning slice's query layer; ${NO_DB_IDENTITY}.`,
    reviewTrigger: `${IDENTITY_CAMPAIGN}, or exposing these tables to any client-reachable database endpoint.`,
  },
  'corp-shared': {
    decision: 'application-authorization-only',
    justification: `Corporation visibility is a role- and sharing-decision join the application resolves per request, which is richer than a row predicate can express; ${NO_DB_IDENTITY}.`,
    reviewTrigger: `${IDENTITY_CAMPAIGN}, or corporation sharing gaining a delegation model the application layer cannot resolve alone.`,
  },
  operational: {
    decision: 'application-authorization-only',
    justification: `Snapshots, queued jobs, and domain events are infrastructure rows read by operators and background workers rather than by tenants; ${NO_DB_IDENTITY}.`,
    reviewTrigger: `${IDENTITY_CAMPAIGN}, or surfacing raw operational rows to non-admin users.`,
  },
};

export interface TransactionBoundary {
  readonly kind:
    | 'single-statement'
    | 'transactional-batch'
    | 'ordered-sequence'
    | 'adapter-managed'
    | 'read-only';
  readonly note: string;
}

export interface CrossOwnerRead {
  readonly by: SliceId;
  readonly purpose: string;
}

export interface CrossOwnerWrite {
  readonly by: SliceId;
  readonly reason: string;
}

export interface DataOwnershipEntry {
  readonly table: PgTable;
  readonly owner: SliceId;
  readonly reads: 'open' | readonly CrossOwnerRead[];
  readonly writers?: readonly CrossOwnerWrite[];
  readonly invariants: readonly string[];
  readonly boundary: TransactionBoundary;
  readonly dataClass: DataClassId;
}

const SDE_BATCH = {
  kind: 'transactional-batch',
  note: 'SDE scripts and cron prepare a complete release in isolation and publish reference data, derived outputs and the previous snapshot in one transaction.',
} as const satisfies TransactionBoundary;

const SEED_ONLY = {
  kind: 'read-only',
  note: 'Seeded by migration `0006_historical_seed.sql` and never written at runtime; no production module holds a write to it.',
} as const satisfies TransactionBoundary;

const KEYED_UPSERT = {
  kind: 'single-statement',
  note: 'Each write is one keyed `insert … on conflict do update`, so a concurrent refresh of the same key is last-writer-wins with no torn row. Batches are independent statements, not a transaction.',
} as const satisfies TransactionBoundary;

const OWNER_ANSWER_WRITE = {
  kind: 'transactional-batch',
  note: 'Written only inside an owner sync\'s commit (commitWithWrite → recordWithStatements in src/data/esi-store), as one atomic serializable HTTP batch on Neon\'s stateless driver (runAtomically in src/db; a postgres-js transaction on local runs). The batch upserts the refresh\'s esi_responses rows FIRST, all or none, and none while any key holds an answer asked for later; each keyed upsert or update here follows as an insert-select or WHERE guarded by EXISTS(the stored answer carries this refresh\'s checked_at), so an older answer writes neither the answer nor these rows, and the rows here and the ETag that vouches for them always come from the same answer. A concurrent refresh of the same keys fails one batch with a serialization error, and that batch reruns against the winner.',
} as const satisfies TransactionBoundary;

const OWNER_SNAPSHOT = {
  kind: 'transactional-batch',
  note: 'Replace-all per owner through replaceOwnerSnapshot (src/db/snapshot-replace.ts), the one owner write that keeps a direct-client postgres-js transaction (it did before the stored answers joined it), run in a savepoint on the owner sync\'s commit transaction (commitWithWrite → recordWithTransaction in src/data/esi-store): the commit upserts the refresh\'s esi_responses rows first, only where the stored answer was asked for no later, then the snapshot upserts the owner\'s sync row and deletes and re-inserts the owner\'s rows in 1000-row statements. The row locks queue a concurrent refresh, an owner\'s first publication included, behind the open one; an older answer rolls back before the snapshot runs, and any failure rolls the rows, etags and stored answers back together, so the prior snapshot survives and the owner stays stale until the next view refetches.',
} as const satisfies TransactionBoundary;

const OWNER_SNAPSHOT_LOCK = {
  kind: 'transactional-batch',
  note: 'One freshness row per owner. Its upsert is the first statement of the owner\'s replaceOwnerSnapshot, right after the sync commit\'s esi_responses rows on the same direct-client transaction, so its row lock serializes refreshes and its etags commit with the rows they describe and the stored answers that vouch for them; an unchanged read stamps it alone with one keyed update. It is the staleness gate the next on-view refresh reads.',
} as const satisfies TransactionBoundary;

const SYNC_STAMP = {
  kind: 'single-statement',
  note: 'One freshness row per owner, written as a keyed upsert at the end of its dataset\'s replace-all sequence; it is the staleness gate the next on-view refresh reads.',
} as const satisfies TransactionBoundary;

const AUTH_ADAPTER = {
  kind: 'adapter-managed',
  note: 'Better Auth owns the row lifecycle through its own Drizzle adapter, which this registry\'s scanner cannot see. Direct token and active-character writes use single statements. Admin ownership changes and final empty-user deletion use short user-row-lock transactions; final deletion reads links after acquiring the lock so a concurrent account FK insert cannot be cascaded without cleanup.',
} as const satisfies TransactionBoundary;

const APP_SINGLE = {
  kind: 'single-statement',
  note: 'One user-scoped statement per call (insert, keyed upsert, or delete); no multi-statement invariant spans this table.',
} as const satisfies TransactionBoundary;

const SNAPSHOT_ID_FK =
  'The owned-assets snapshot foreign key is the retention pipeline\'s reference check.';

const WH_STATICS_SNAPSHOT_BATCH = {
  kind: 'transactional-batch',
  note: 'Snapshot creation takes a table lock, reuses an identical latest non-rejected ETag and digest, or supersedes the previous pending row and inserts its replacement in one postgres-js transaction. A rejected observation remains eligible for a later pending review. Promotion replaces the serving copy and marks its source snapshot promoted in one transaction; reject and retention paths change only snapshot state or remove eligible history.',
} as const satisfies TransactionBoundary;

const WH_STATICS_PROMOTE_BATCH = {
  kind: 'transactional-batch',
  note: 'Operator-only promotion deletes the prior serving copy, inserts every normalized assignment bound to the selected snapshot, and marks that snapshot promoted in one postgres-js transaction.',
} as const satisfies TransactionBoundary;

export const DATA_OWNERSHIP = [
  {
    table: schema.eveCategories,
    owner: 'data/eve-data',
    reads: 'open',
    invariants: ['pk(id)'],
    boundary: SDE_BATCH,
    dataClass: 'global-reference',
  },
  {
    table: schema.eveGroups,
    owner: 'data/eve-data',
    reads: 'open',
    invariants: ['fk(category_id→eve_categories.id)', 'pk(id)'],
    boundary: SDE_BATCH,
    dataClass: 'global-reference',
  },
  {
    table: schema.eveTypes,
    owner: 'data/eve-data',
    reads: 'open',
    invariants: ['fk(group_id→eve_groups.id)', 'pk(id)'],
    boundary: SDE_BATCH,
    dataClass: 'global-reference',
  },
  {
    table: schema.dgmAttributeTypes,
    owner: 'data/eve-data',
    reads: 'open',
    invariants: ['pk(id)'],
    boundary: SDE_BATCH,
    dataClass: 'global-reference',
  },
  {
    table: schema.typeDogma,
    owner: 'data/eve-data',
    reads: 'open',
    invariants: ['pk(type_id)'],
    boundary: SDE_BATCH,
    dataClass: 'global-reference',
  },
  {
    table: schema.industryBlueprints,
    owner: 'data/eve-data',
    reads: 'open',
    invariants: ['pk(blueprint_type_id)'],
    boundary: SDE_BATCH,
    dataClass: 'global-reference',
  },
  {
    table: schema.blueprintTrees,
    owner: 'data/eve-data',
    reads: 'open',
    invariants: [
      'fk(blueprint_type_id→industry_blueprints.blueprint_type_id)',
      'pk(blueprint_type_id)',
    ],
    boundary: SDE_BATCH,
    dataClass: 'global-reference',
  },
  {
    table: schema.industryTargetFilters,
    owner: 'data/eve-data',
    reads: 'open',
    invariants: ['pk(id)'],
    boundary: SDE_BATCH,
    dataClass: 'global-reference',
  },
  {
    table: schema.industryModifiers,
    owner: 'data/eve-data',
    reads: 'open',
    invariants: ['pk(source_type_id,activity,kind,attribute_id)'],
    boundary: SDE_BATCH,
    dataClass: 'global-reference',
  },
  {
    table: schema.industryAssemblyLines,
    owner: 'data/eve-data',
    reads: 'open',
    invariants: ['pk(id)'],
    boundary: SDE_BATCH,
    dataClass: 'global-reference',
  },
  {
    table: schema.industryInstallationTypes,
    owner: 'data/eve-data',
    reads: 'open',
    invariants: ['pk(type_id)'],
    boundary: SDE_BATCH,
    dataClass: 'global-reference',
  },
  {
    table: schema.blueprintFlatMaterials,
    owner: 'data/eve-data',
    reads: 'open',
    invariants: [
      'fk(blueprint_type_id→industry_blueprints.blueprint_type_id)',
      'pk(blueprint_type_id,raw_material_type_id)',
    ],
    boundary: SDE_BATCH,
    dataClass: 'global-reference',
  },
  {
    table: schema.eveRegions,
    owner: 'data/eve-data',
    reads: 'open',
    invariants: ['pk(id)'],
    boundary: SDE_BATCH,
    dataClass: 'global-reference',
  },
  {
    table: schema.eveConstellations,
    owner: 'data/eve-data',
    reads: 'open',
    invariants: ['fk(region_id→eve_regions.id)', 'pk(id)'],
    boundary: SDE_BATCH,
    dataClass: 'global-reference',
  },
  {
    table: schema.eveSolarSystems,
    owner: 'data/eve-data',
    reads: 'open',
    invariants: [
      'fk(constellation_id→eve_constellations.id)',
      'fk(region_id→eve_regions.id)',
      'pk(id)',
    ],
    boundary: SDE_BATCH,
    dataClass: 'global-reference',
  },
  {
    table: schema.eveStationOperations,
    owner: 'data/eve-data',
    reads: 'open',
    invariants: ['pk(id)'],
    boundary: SDE_BATCH,
    dataClass: 'global-reference',
  },
  {
    table: schema.eveNpcStations,
    owner: 'data/eve-data',
    reads: 'open',
    invariants: [
      'fk(operation_id→eve_station_operations.id)',
      'fk(solar_system_id→eve_solar_systems.id)',
      'pk(id)',
    ],
    boundary: SDE_BATCH,
    dataClass: 'global-reference',
  },
  {
    table: schema.eveSystemJumps,
    owner: 'data/eve-data',
    reads: 'open',
    invariants: [
      'fk(from_system_id→eve_solar_systems.id)',
      'fk(to_system_id→eve_solar_systems.id)',
      'pk(from_system_id,to_system_id)',
    ],
    boundary: SDE_BATCH,
    dataClass: 'global-reference',
  },
  {
    table: schema.eveDataMeta,
    owner: 'data/eve-data',
    reads: 'open',
    invariants: ['pk(key)'],
    boundary: {
      kind: 'transactional-batch',
      note: 'Publication commits installed metadata and the cache marker with the release. Acknowledgment deletes only the matching generation. Status writes are keyed upserts.',
    },
    dataClass: 'global-reference',
  },
  {
    table: schema.sdeUniverseAssets,
    owner: 'data/eve-data',
    reads: 'open',
    invariants: ['pk(name)'],
    boundary: SDE_BATCH,
    dataClass: 'global-reference',
  },
  {
    table: schema.sdeRollbackData,
    owner: 'data/eve-data',
    reads: [],
    invariants: [],
    boundary: SDE_BATCH,
    dataClass: 'global-reference',
  },
  {
    table: schema.eveEntityNames,
    owner: 'data/eve-data',
    reads: 'open',
    invariants: ['pk(id)'],
    boundary: KEYED_UPSERT,
    dataClass: 'global-reference',
  },

  {
    table: schema.sites,
    owner: 'features/wormhole-sites',
    reads: 'open',
    invariants: ['pk(id)', 'unique(source_tab,name)'],
    boundary: SEED_ONLY,
    dataClass: 'global-reference',
  },
  {
    table: schema.waves,
    owner: 'features/wormhole-sites',
    reads: 'open',
    invariants: ['fk(site_id→sites.id)', 'pk(id)', 'unique(site_id,wave_number)'],
    boundary: SEED_ONLY,
    dataClass: 'global-reference',
  },
  {
    table: schema.npcs,
    owner: 'features/wormhole-sites',
    reads: 'open',
    invariants: ['fk(wave_id→waves.id)', 'pk(id)', 'unique(wave_id,order_in_wave)'],
    boundary: SEED_ONLY,
    dataClass: 'global-reference',
  },
  {
    table: schema.siteResources,
    owner: 'features/wormhole-sites',
    reads: 'open',
    invariants: ['fk(site_id→sites.id)', 'pk(id)', 'unique(site_id,order_in_site)'],
    boundary: SEED_ONLY,
    dataClass: 'global-reference',
  },
  {
    table: schema.escalations,
    owner: 'features/wormhole-sites',
    reads: 'open',
    invariants: ['pk(id)', 'unique(name)'],
    boundary: SEED_ONLY,
    dataClass: 'global-reference',
  },

  {
    table: schema.marketPrices,
    owner: 'data/market-prices',
    reads: 'open',
    invariants: ['pk(type_id)'],
    boundary: KEYED_UPSERT,
    dataClass: 'global-reference',
  },
  {
    table: schema.marketHistory,
    owner: 'data/market-history',
    reads: 'open',
    invariants: ['pk(type_id,date)'],
    boundary: {
      kind: 'ordered-sequence',
      note: 'Per type: upsert the fetched daily rows in batches, prune rows past the retention cutoff, then stamp the freshness row. Not atomic; a failure mid-sequence leaves the type stale and the next refresh repeats it idempotently.',
    },
    dataClass: 'global-reference',
  },
  {
    table: schema.marketHistoryMeta,
    owner: 'data/market-history',
    reads: 'open',
    invariants: ['pk(type_id)'],
    boundary: SYNC_STAMP,
    dataClass: 'global-reference',
  },
  {
    table: schema.adjustedPrices,
    owner: 'data/industry-indices',
    reads: 'open',
    invariants: ['pk(type_id)'],
    boundary: KEYED_UPSERT,
    dataClass: 'global-reference',
  },
  {
    table: schema.industryCostIndices,
    owner: 'data/industry-indices',
    reads: 'open',
    invariants: ['pk(solar_system_id,activity)'],
    boundary: KEYED_UPSERT,
    dataClass: 'global-reference',
  },

  {
    table: schema.gscSearchAnalytics,
    owner: 'data/gsc',
    reads: 'open',
    invariants: ['pk(date,dimension,key)'],
    boundary: KEYED_UPSERT,
    dataClass: 'global-reference',
  },
  {
    table: schema.gscSitemaps,
    owner: 'data/gsc',
    reads: 'open',
    invariants: ['pk(path)'],
    boundary: KEYED_UPSERT,
    dataClass: 'global-reference',
  },
  {
    table: schema.gscUrlInspection,
    owner: 'data/gsc',
    reads: 'open',
    invariants: ['pk(inspection_date,url)'],
    boundary: KEYED_UPSERT,
    dataClass: 'global-reference',
  },

  {
    table: schema.whObservations,
    owner: 'data/wh-observations',
    reads: 'open',
    invariants: [
      'check(wh_observations_attributable_type)',
      'check(wh_observations_hour_coarse)',
      'unique(dedupe_key)',
    ],
    boundary: KEYED_UPSERT,
    dataClass: 'operational',
  },

  {
    table: schema.whStaticsSnapshots,
    owner: 'data/wh-statics',
    reads: 'open',
    invariants: [
      "partial-unique(status) where(\"status\" = 'pending')",
      'pk(id)',
    ],
    boundary: WH_STATICS_SNAPSHOT_BATCH,
    dataClass: 'operational',
  },
  {
    table: schema.whSystemStatics,
    owner: 'data/wh-statics',
    reads: 'open',
    invariants: [
      'fk(source_snapshot_id→wh_statics_snapshots.id)',
      'pk(system_id,code)',
    ],
    boundary: WH_STATICS_PROMOTE_BATCH,
    dataClass: 'global-reference',
  },

  {
    table: schema.user,
    owner: 'platform/auth',
    reads: [
      {
        by: 'composition/account-lifecycle',
        purpose:
          'Resolves the human whose last linked character is being removed, so the deletion decision is made above both slices.',
      },
    ],
    writers: [
      {
        by: 'composition/synthetic-pilot-store.ts',
        reason:
          'Resets and recreates only the reserved synthetic user after local environment checks, session revocation, and owned map cleanup.',
      },
      {
        by: 'composition/account-lifecycle',
        reason:
          'Login merge promotes the survivor role and deletes the source identity only after cross-slice rekeying and source-empty assertions; purge composition delegates final empty-user deletion to the auth-owned fence after every slice contributor completes.',
      },
    ],
    invariants: ['pk(id)', 'unique(email)'],
    boundary: AUTH_ADAPTER,
    dataClass: 'identity-credential',
  },
  {
    table: schema.session,
    owner: 'platform/auth',
    reads: [],
    invariants: ['fk(user_id→user.id)', 'pk(id)', 'unique(token)'],
    boundary: AUTH_ADAPTER,
    dataClass: 'identity-credential',
  },
  {
    table: schema.account,
    owner: 'platform/auth',
    reads: [
      {
        by: 'composition/account-lifecycle',
        purpose:
          'Reads the EVE character link being transferred between users to decide whether a transfer or a deletion is correct.',
      },
    ],
    writers: [
      {
        by: 'composition/synthetic-pilot-store.ts',
        reason:
          'Creates the reserved token-free EVE account after rejecting conflicting character ownership and resetting the synthetic user.',
      },
      {
        by: 'composition/account-lifecycle',
        reason:
          'Login merge re-points EVE links between users; character deletion and owner transfer remove only the captured original link after the required cross-slice purge completes.',
      },
    ],
    invariants: ['fk(user_id→user.id)', 'pk(id)', 'unique(provider_id,account_id)'],
    boundary: AUTH_ADAPTER,
    dataClass: 'identity-credential',
  },
  {
    table: schema.verification,
    owner: 'platform/auth',
    reads: [],
    invariants: ['pk(id)'],
    boundary: AUTH_ADAPTER,
    dataClass: 'identity-credential',
  },
  {
    table: schema.jwks,
    owner: 'platform/auth',
    reads: [],
    invariants: ['pk(id)'],
    boundary: AUTH_ADAPTER,
    dataClass: 'identity-credential',
  },
  {
    table: schema.characters,
    owner: 'platform/auth',
    reads: [
      {
        by: 'data/telemetry',
        purpose:
          'Joins the character profile onto usage-log rows for the admin activity readout; telemetry holds the foreign key and never writes back.',
      },
    ],
    writers: [
      {
        by: 'composition/synthetic-pilot-store.ts',
        reason:
          'Clears the reserved synthetic character affiliations and restores its fixed profile during the local fixture reset.',
      },
    ],
    invariants: ['pk(character_id)'],
    boundary: {
      kind: 'single-statement',
      note: 'One keyed upsert per character on link or affiliation refresh, plus a single blanking update when a link is removed. `user.active_character_id` deliberately carries no foreign key to this table (documented write-ordering rationale at the column) and is repaired by a self-healing resolver instead.',
    },
    dataClass: 'identity-credential',
  },
  {
    table: schema.corpAccessAudit,
    owner: 'platform/auth',
    reads: [],
    invariants: ['pk(id)'],
    boundary: {
      kind: 'single-statement',
      note: 'Append-only: one insert per corporation-access decision, plus the retention prune. No row is ever updated.',
    },
    dataClass: 'identity-credential',
  },

  {
    table: schema.maps,
    owner: 'data/maps',
    reads: [],
    writers: [
      {
        by: 'scripts',
        reason:
          'The dev-only map replay tool (src/scripts/map-replay.ts) seeds one disposable local map row so a generated corpus chain has a home to replay into; the user-facing creation path is owned separately by data/maps.',
      },
    ],
    invariants: ['fk(user_id→user.id)', 'pk(id)'],
    boundary: {
      kind: 'single-statement',
      note: 'User-facing creation inserts a hidden purge-queued map plus selected map_access grants in one atomic CTE before one-way access projection, then publishes by writing the exclusive active lifecycle. Delete and restore are atomic authorization-guarded lifecycle updates; creator-only permanent delete queues the map for the bounded daily purge, which tombstones only after all map-keyed Convex documents are gone. Compensation retries deletion and cascades grants; exhausted cleanup stays hidden for the later purge owner. Whole-account deletion uses the same full-chain purge before removing the Neon identity. The dev-only replay seed remains a separate owned path.',
    },
    dataClass: 'personal',
  },
  {
    table: schema.mapAccess,
    owner: 'data/maps',
    reads: [],
    writers: [
      {
        by: 'composition/synthetic-pilot-store.ts',
        reason:
          'Removes direct grants for the reserved synthetic character because those grants have no user foreign key.',
      },
    ],
    invariants: [
      'fk(map_id→maps.id)',
      'unique(map_id,owner_type,owner_id)',
    ],
    boundary: {
      kind: 'single-statement',
      note: 'Creation writes explicitly selected grants inside the same atomic CTE as the map row; compensation and account teardown delete them through the map foreign-key cascade. Grant edits atomically require admin authority on an unarchived, untombstoned map and apply one composite-keyed upsert or exact revoke, then reconverge the complete one-way Convex projection only after the guarded write succeeds. Lifecycle archive and restore enqueue the captured generation in the same statement as the lifecycle write, then tear down or re-project only after that write succeeds. Character-grant purge captures affected map ids, deletes those grants, and enqueues in one statement before captured delivery.',
    },
    dataClass: 'personal',
  },
  {
    table: schema.mapBlocks,
    owner: 'data/maps',
    reads: [],
    invariants: [
      'fk(map_id→maps.id)',
      'pk(id)',
      'unique(map_id,character_id)',
    ],
    boundary: {
      kind: 'single-statement',
      note: 'Block and unblock each require admin authority on an active map and enqueue the map in the same statement; a block also refuses a character held by the caller or the map creator, and records its current holder, in that statement. Projection then drops every blocked account. Map deletion cascades blocks and their holder rows; account deletion clears the blocker of record and keeps the block; a merge moves the blocker of record to the survivor.',
    },
    dataClass: 'personal',
  },
  {
    table: schema.mapBlockAccounts,
    owner: 'data/maps',
    reads: [],
    invariants: [
      'fk(block_id→map_blocks.id)',
      'fk(user_id→user.id)',
      'pk(block_id,user_id)',
    ],
    boundary: {
      kind: 'single-statement',
      note: 'Each account that holds a blocked character while the block stands is recorded once, never the map creator: at block time inside the block statement, and on every character link change inside the statement that enqueues the affected maps. Unblock and map deletion cascade the rows; account deletion deletes that account\'s rows; a merge moves them to the survivor without duplicates.',
    },
    dataClass: 'personal',
  },
  {
    table: schema.pendingDeletions,
    owner: 'platform/auth',
    reads: [{ by: 'composition/account-lifecycle', purpose: 'Resumes the immutable deletion or transfer request, including reconciliation after its original link is gone.' }],
    writers: [{ by: 'composition/account-lifecycle', reason: 'Locked delivery acknowledges the independent receipt only after purge and identity reconciliation succeed.' }],
    invariants: ['pk(id)', 'unique(user_id)'],
    boundary: {
      kind: 'transactional-batch',
      note: 'Enqueue captures original identity under the same user lock as merge and admin movement. Delivery locks only the independent receipt in a dedicated transaction pool while purge and projection use their existing connections; no cascading foreign key or purge contributor removes the held row. Immutable request identity fences stale discoveries; failure rotates queued_at without changing requested_at, and acknowledgement waits for final reconciliation.',
    },
    dataClass: 'personal',
  },
  {
    table: schema.pendingTrackingMerges,
    owner: 'data/location-tracking',
    reads: [{ by: 'composition/account-lifecycle', purpose: 'Reconcile durable tracking selections after a login merge.' }],
    writers: [{ by: 'composition/account-lifecycle', reason: 'Locked delivery acknowledges successful restores and rotates failed work for retry.' }],
    invariants: ['fk(user_id→user.id)', 'pk(id)'],
    boundary: {
      kind: 'transactional-batch',
      note: 'Snapshot jobs commit with the login merge. Delivery locks the destination and linked characters through Convex restore and acknowledgement; an atomic Convex receipt makes response-loss retries safe. Chained merges rekey jobs, unlink cancels selections, and user deletion cascades them.',
    },
    dataClass: 'personal',
  },
  {
    table: schema.trackingReceiptCleanup,
    owner: 'data/location-tracking',
    reads: [],
    invariants: ['check(tracking_receipt_cleanup_singleton)', 'pk(task)'],
    boundary: {
      kind: 'single-statement',
      note: 'A singleton insert fixes the cutoff for one receipt-cleanup traversal. Cursor advancement and terminal deletion compare both the captured cutoff and cursor, so stale workers cannot overwrite newer progress. The checkpoint holds no user or character identity.',
    },
    dataClass: 'operational',
  },
  {
    table: schema.pendingMapAccessChanges,
    owner: 'data/maps',
    reads: [],
    writers: [
      {
        by: 'platform/auth',
        reason: 'Affiliation updates atomically queue affected maps; successful projection acknowledges only the captured generation.',
      },
      {
        by: 'data/maps',
        reason: 'Authorized grant and block edits, lifecycle archive and restore, and character-grant purge enqueue the same pending generation in the same statement as the mutation.',
      },
    ],
    invariants: ['fk(map_id→maps.id)', 'pk(map_id)'],
    boundary: {
      kind: 'single-statement',
      note: 'One pending generation per map coalesces membership changes. Conditional acknowledgement preserves newer work; retries rotate to avoid starvation. Map deletion cascades pending work.',
    },
    dataClass: 'personal',
  },
  {
    table: schema.characterSkills,
    owner: 'features/skill-queue',
    reads: [],
    invariants: ['pk(character_id)'],
    boundary: OWNER_ANSWER_WRITE,
    dataClass: 'personal',
  },
  {
    table: schema.characterSkillSyncs,
    owner: 'features/skill-queue',
    reads: [],
    invariants: ['pk(character_id)'],
    boundary: OWNER_ANSWER_WRITE,
    dataClass: 'personal',
  },
  {
    table: schema.characterSheets,
    owner: 'features/character-sheet',
    reads: [],
    invariants: ['pk(character_id)'],
    boundary: {
      kind: 'single-statement',
      note: 'One jsonb envelope per section, saved with a keyed `insert … select … on conflict do update set sections = sections || excluded.sections` in the section sync\'s commit batch, after its esi_responses rows and guarded on them (OWNER_ANSWER_WRITE: one atomic serializable HTTP batch), so a section\'s data and the stored answers that vouch for it land together and an older answer changes neither. Concurrent refreshes of different sections merge instead of clobbering; the stamp is a `jsonb_set` on the section\'s refreshedAt.',
    },
    dataClass: 'personal',
  },
  {
    table: schema.netWorthDays,
    owner: 'features/net-worth',
    reads: [],
    invariants: ['fk(user_id→user.id)', 'pk(user_id,day)'],
    boundary: {
      kind: 'single-statement',
      note: 'One statement per revalue (the nightly daily-batch step, or a roster change): a data-modifying CTE upserts the account\'s row for the UTC day (last write of the day wins) and the outer DELETE prunes the account to its newest 365 days, ranked against the pre-statement rows plus today, so the snapshot and its prune land together without a transaction on the neon-http driver both writers share.',
    },
    dataClass: 'personal',
  },
  {
    table: schema.netWorthRevalues,
    owner: 'features/net-worth',
    reads: [],
    invariants: ['fk(user_id→user.id)', 'pk(user_id)'],
    boundary: {
      kind: 'single-statement',
      note: "One upsert per account, after the nightly revalue has written the account's day. A run that dies between the two values the account again.",
    },
    dataClass: 'personal',
  },
  {
    table: schema.characterIndustryJobs,
    owner: 'features/industry-jobs',
    reads: [],
    invariants: ['pk(character_id)'],
    boundary: OWNER_ANSWER_WRITE,
    dataClass: 'personal',
  },
  {
    table: schema.characterIndustryJobSyncs,
    owner: 'features/industry-jobs',
    reads: [],
    invariants: ['pk(character_id)'],
    boundary: OWNER_ANSWER_WRITE,
    dataClass: 'personal',
  },
  {
    table: schema.ownedAssets,
    owner: 'features/owned-assets',
    reads: [
      {
        by: 'composition/pipelines',
        purpose: `Snapshot retention checks whether a snapshot is still referenced before deleting it. ${SNAPSHOT_ID_FK}`,
      },
    ],
    invariants: [
      'fk(snapshot_id→esi_snapshots.id)',
      'pk(id)',
      'unique(owner_type,owner_id,type_id,location_id,location_flag,location_type)',
    ],
    boundary: {
      kind: 'transactional-batch',
      note: `${OWNER_SNAPSHOT.note} The natural-key unique index stays as the backstop: the ESI projection aggregates by that key before every write, so a set that would still double a row rolls back whole and reports 'superseded' instead of corrupting the ledger.`,
    },
    dataClass: 'personal',
  },
  {
    table: schema.ownedAssetSyncs,
    owner: 'features/owned-assets',
    reads: [],
    invariants: ['pk(owner_type,owner_id)'],
    boundary: OWNER_SNAPSHOT_LOCK,
    dataClass: 'personal',
  },
  {
    table: schema.ownedBlueprints,
    owner: 'features/owned-blueprints',
    reads: [],
    invariants: ['pk(id)'],
    boundary: OWNER_SNAPSHOT,
    dataClass: 'personal',
  },
  {
    table: schema.ownedBlueprintSyncs,
    owner: 'features/owned-blueprints',
    reads: [],
    invariants: ['pk(owner_type,owner_id)'],
    boundary: OWNER_SNAPSHOT_LOCK,
    dataClass: 'personal',
  },
  {
    table: schema.savedPlans,
    owner: 'features/industry-planner',
    reads: [],
    invariants: ['fk(user_id→user.id)', 'pk(id)'],
    boundary: {
      kind: 'single-statement',
      note: 'One insert, update, or delete per user action. The per-user plan cap is one serializable conditional insert (insertWithinCap): the count and the insert are one statement, so of two saves racing for the last slot one is rejected, retried, and finds the account full.',
    },
    dataClass: 'personal',
  },
  {
    table: schema.industryProfiles,
    owner: 'features/industry-planner',
    reads: [],
    invariants: ['fk(user_id→user.id)', 'pk(id)'],
    boundary: {
      kind: 'single-statement',
      note: 'One insert or update per user action. Edits are revision-guarded in the update statement itself, so a stale writer changes nothing. Delete stamps deleted_at and keeps the row for later references. The per-user cap on live profiles is the same serializable conditional insert as saved plans (insertWithinCap).',
    },
    dataClass: 'personal',
  },
  {
    table: schema.customStructures,
    owner: 'features/custom-structures',
    reads: [],
    invariants: ['fk(user_id→user.id)', 'pk(id)'],
    boundary: {
      kind: 'single-statement',
      note: 'One insert, update, or delete per user action. The per-user structure cap is the same serializable conditional insert as saved plans (insertWithinCap), so two concurrent saves at the cap admit exactly one.',
    },
    dataClass: 'personal',
  },
  {
    table: schema.siteAnnouncement,
    owner: 'data/announcements',
    reads: [],
    invariants: ['pk(slot)'],
    boundary: {
      kind: 'single-statement',
      note: 'Insert the singleton once, then replace or withdraw only the revision the admin saw.',
    },
    dataClass: 'operational',
  },
  {
    table: schema.userPreferences,
    owner: 'data/preferences',
    reads: [],
    invariants: ['fk(user_id→user.id)', 'pk(user_id,key)'],
    boundary: {
      kind: 'single-statement',
      note: 'One keyed upsert per user and preference key. `key` stays JS-validated against the registered preference vocabulary by documented design rather than a database check.',
    },
    dataClass: 'personal',
  },
  {
    table: schema.usageLogs,
    owner: 'data/telemetry',
    reads: [],
    invariants: ['fk(character_id→characters.character_id)', 'pk(id)'],
    boundary: {
      kind: 'single-statement',
      note: 'Append-only: one insert per recorded tool use, plus the retention prune. No row is ever updated.',
    },
    dataClass: 'personal',
  },

  {
    table: schema.corpIndustryJobs,
    owner: 'features/industry-jobs',
    reads: [],
    invariants: ['pk(user_id,corporation_id)'],
    boundary: OWNER_ANSWER_WRITE,
    dataClass: 'corp-shared',
  },
  {
    table: schema.corpIndustryJobSyncs,
    owner: 'features/industry-jobs',
    reads: [],
    invariants: ['pk(user_id,corporation_id)'],
    boundary: OWNER_ANSWER_WRITE,
    dataClass: 'corp-shared',
  },
  {
    table: schema.corpStructures,
    owner: 'features/owned-structures',
    reads: [],
    invariants: ['pk(corporation_id,structure_id)'],
    boundary: OWNER_SNAPSHOT,
    dataClass: 'corp-shared',
  },
  {
    table: schema.corpStructureSyncs,
    owner: 'features/owned-structures',
    reads: [],
    invariants: ['pk(corporation_id)'],
    boundary: OWNER_SNAPSHOT_LOCK,
    dataClass: 'corp-shared',
  },
  {
    table: schema.corpDataSharing,
    owner: 'platform/auth',
    reads: [],
    invariants: ['pk(corporation_id)'],
    boundary: APP_SINGLE,
    dataClass: 'corp-shared',
  },
  {
    table: schema.corpMemberRoles,
    owner: 'platform/auth',
    reads: [],
    invariants: ['fk(character_id→characters.character_id)', 'pk(character_id)'],
    boundary: {
      kind: 'single-statement',
      note: 'One keyed INSERT ... SELECT ... ON CONFLICT DO UPDATE per character that also captures the corp from `characters` in the same statement, so the stored corp and the roles come from one point in time.',
    },
    dataClass: 'personal',
  },
  {
    table: schema.corpHoldingNodes,
    owner: 'data/corp-holdings',
    reads: [],
    invariants: ['pk(corporation_id,item_id)'],
    boundary: {
      kind: 'transactional-batch',
      note: 'Replaced inside the corporation\'s owned-assets replaceOwnerSnapshot transaction, after the asset sync-row lock and before the contents: delete the corp\'s nodes, then insert the fresh tree in 1000-row statements. Tree and contents commit together, so a reader never pairs one publication\'s placements with another\'s contents.',
    },
    dataClass: 'corp-shared',
  },
  {
    table: schema.corpProfiles,
    owner: 'data/corp-holdings',
    reads: [],
    invariants: ['pk(corporation_id)'],
    boundary: {
      kind: 'transactional-batch',
      note: 'One row per corporation, upserted first in the context pass\'s replaceOwnerSnapshot, right after the pass\'s esi_responses rows on the same direct-client commit transaction: its row lock serializes context passes, and freshness, HQ and member bases commit together as one authorization snapshot. An unchanged pass stamps it alone with one keyed update.',
    },
    dataClass: 'corp-shared',
  },
  {
    table: schema.corpMemberBases,
    owner: 'data/corp-holdings',
    reads: [],
    invariants: ['pk(character_id)'],
    boundary: {
      kind: 'transactional-batch',
      note: 'Partially replaced in the corporation\'s context-pass transaction, after the profile upsert locks the corporation: delete the rows for members no longer in the pass, then upsert the linked members\' bases on pk(character_id), re-homing a member who changed corps. Concurrent passes queue on the profile row, a failure rolls bases and profile back together, and a missing row reads as base unknown, which withholds tier-specific grants.',
    },
    dataClass: 'corp-shared',
  },
  {
    table: schema.corpStructureRigs,
    owner: 'features/owned-structures',
    reads: [],
    invariants: ['pk(corporation_id,structure_id)'],
    boundary: {
      kind: 'single-statement',
      note: 'One keyed upsert per authored structure rig set. Rig-array length and tax bounds are Zod-validated on every write path, so concurrency cannot produce an out-of-range value; they are application-validated by design rather than CHECK constraints.',
    },
    dataClass: 'corp-shared',
  },

  {
    table: schema.esiSnapshots,
    owner: 'data/esi-snapshots',
    reads: [],
    writers: [
      {
        by: 'composition/pipelines',
        reason:
          'Retention must know which snapshots the owning feature slices still reference, a cross-slice read the snapshot slice may not perform, so the prune composes above both.',
      },
    ],
    invariants: ['pk(id)'],
    boundary: {
      kind: 'single-statement',
      note: 'One insert per retained raw ESI response, on the owner sync\'s commit transaction beside the projection write it accompanies, so a superseded or failed publication rolls its snapshot back with it; one delete on the retention path.',
    },
    dataClass: 'operational',
  },
  {
    table: schema.esiResponses,
    owner: 'data/esi-store',
    reads: [],
    invariants: ['pk(route,holder_type,holder_id,user_id,params)'],
    boundary: {
      kind: 'single-statement',
      note: 'Keyed multi-row `insert … on conflict do update … where checked_at <= excluded.checked_at` statements in identity order, so an answer asked for earlier never replaces a later one. A 304 or a cron\'s answers record at once, chunked at 1000 rows. An owner sync\'s 200s commit atomically with the owner\'s domain write (commitWithWrite), so an ETag can never describe data from a different answer: in the same serializable HTTP batch as guarded data statements (one insert-select that writes every key or none), or, for an owner snapshot replace, on that replace\'s direct-client transaction. No ESI call takes a lock: a duplicate call is a shared copy or a 304; only the commit\'s row locks and serialization checks order two writes of one key.',
    },
    dataClass: 'operational',
  },
  {
    table: schema.domainEvents,
    owner: 'data/domain-events',
    reads: [],
    invariants: ['pk(id)'],
    boundary: {
      kind: 'single-statement',
      note: 'Append-only: one insert per emitted event, plus the retention prune. Emission is deliberately outside the emitting write\'s failure path, so an event is only emitted once that write has stood.',
    },
    dataClass: 'operational',
  },
  {
    table: schema.jobRuns,
    owner: 'data/job-runs',
    reads: [],
    invariants: ['pk(job)'],
    boundary: {
      kind: 'single-statement',
      note: 'One keyed upsert per write. A start is refused while another run of the job is within its time limit, and an end is refused once a newer run has started, so two overlapping runs never mix their results.',
    },
    dataClass: 'operational',
  },
] as const satisfies readonly DataOwnershipEntry[];
