'use client';

import { api } from '@/data/convex/api';
import type { Id } from '@/data/convex/data-model';
import {
  insertAtBottomIfLoaded,
  insertAtTop,
  optimisticallyUpdateValueInPaginatedQuery,
  useMutation,
  type OptimisticLocalStore,
} from '@/data/convex/use-mutation';
import {
  connectionRemovedTombstone,
  isTombstoned,
  tombstoneDeletedAt,
} from '@/data/maps/chain-contract';
import {
  deathWindowForReport,
  deathWindowFrom,
  intersectOrReset,
  typedLifetimeWindow,
  type ConnectionDeathWindow,
} from '@/data/maps/connection-lifetime';
import {
  isTypedCodexEntry,
  massObservationPatch,
  type WormholeDestinationHint,
  type WormholeLifeStage,
} from '@/data/eve-data/wormhole-contract';
import type { WormholeCodexEntry } from '@/data/eve-data/universe-assets';
import { loadWormholeCodex } from '@/data/eve-data/universe-assets-client';
import { followUpTypeSetterElimination } from '../signatures/type-setter-follow-up';
import { connectionTypePatch, namedDoorType } from '@/data/maps/connection-door-types';
import {
  blankHallway,
  clearPendingResolution,
  connectionLifetimeFrom,
  hallwayDoor,
  hallwayDoorTypes,
  isStaticPlaceholder,
  leadsToFromHint,
  leadsToFromSystem,
  lifetimeDeathWindow,
  lifetimeObservedAt,
  lifetimeStage,
  liveTombstone,
  replaceDoor,
  staticClaimMassPatch,
} from '@/data/maps/connection-hallway';
import type {
  ConnectionDoorSide,
  ConnectionDoorValue,
  ConnectionHallway,
  ConnectionLifetime,
  DoorLeadsTo,
} from '@/data/maps/connection-hallway';
import type { ConnectionEditorDetail } from './connection-detail';

export interface OptimisticSystemRow {
  readonly _id: string;
  readonly _creationTime: number;
  readonly mapId: string;
  readonly systemId: number;
  readonly deletedAt: number | null;
  readonly purgeAfter: number | null;
}

export type OptimisticConnectionRow = ConnectionHallway & {
  readonly _id: string;
  readonly _creationTime: number;
};

const OPTIMISTIC_ID_PREFIX = 'optimistic:';

export function isOptimisticTempId(id: string): boolean {
  return id.startsWith(OPTIMISTIC_ID_PREFIX);
}

export function optimisticTempId(table: 'mapSystems' | 'mapConnections'): string {
  return `${OPTIMISTIC_ID_PREFIX}${table}:${crypto.randomUUID()}`;
}

type ChainPageQuery =
  | typeof api.mapChainSystems.watchMapSystems
  | typeof api.mapChainConnections.watchMapConnections
  | typeof api.mapChainConnections.watchUnresolvedHoles;

/**
 * The loaded pages of one chain query for one map. The local store gives
 * loading and errored pages an undefined value, so both are skipped.
 */
function loadedPages<Query extends ChainPageQuery>(
  localStore: OptimisticLocalStore,
  query: Query,
  mapId: string,
) {
  return localStore.getAllQueries(query).flatMap(({ args, value }) =>
    value === undefined || args.mapId !== mapId ? [] : [{ args, value }],
  );
}

/**
 * Applies one row update wherever the row is loaded. The two connection
 * queries split a map's rows on whether toSystemId is set, so each row is in
 * exactly one of them and the update leaves the other one's rows alone.
 */
function updateConnectionRows(
  localStore: OptimisticLocalStore,
  mapId: string,
  apply: <Row extends OptimisticConnectionRow>(row: Row) => Row,
): void {
  optimisticallyUpdateValueInPaginatedQuery(
    localStore,
    api.mapChainConnections.watchMapConnections,
    { mapId },
    apply,
  );
  optimisticallyUpdateValueInPaginatedQuery(
    localStore,
    api.mapChainConnections.watchUnresolvedHoles,
    { mapId },
    apply,
  );
}

/** Inserts cast it `as never`: temp ids are not branded `Id<'mapSystems'>`. */
function optimisticSystemRow(
  mapId: string,
  systemId: number,
  now: number,
): OptimisticSystemRow {
  return {
    _id: optimisticTempId('mapSystems'),
    _creationTime: now,
    mapId,
    systemId,
    deletedAt: null,
    purgeAfter: null,
  };
}

function insertOptimisticSystemIfAbsent(
  localStore: OptimisticLocalStore,
  mapId: string,
  systemId: number,
  now: number,
): void {
  if (liveSystemPresent(localStore, mapId, systemId)) return;
  insertAtBottomIfLoaded({
    paginatedQuery: api.mapChainSystems.watchMapSystems,
    argsToMatch: { mapId },
    localQueryStore: localStore,
    item: optimisticSystemRow(mapId, systemId, now) as never,
  });
}

function liveSystemPresent(
  localStore: OptimisticLocalStore,
  mapId: string,
  systemId: number,
): boolean {
  return loadedPages(localStore, api.mapChainSystems.watchMapSystems, mapId).some(
    ({ value }) =>
      value.page.some((row) => row.systemId === systemId && row.deletedAt == null),
  );
}

export function optimisticSetHomeSystem(
  localStore: OptimisticLocalStore,
  args: { mapId: string; systemId: number },
  now = Date.now(),
): void {
  const pages = loadedPages(localStore, api.mapChainSystems.watchMapSystems, args.mapId);
  if (pages.some(({ value }) => value.page.some((row) => row.deletedAt == null))) return;
  insertAtTop({
    paginatedQuery: api.mapChainSystems.watchMapSystems,
    argsToMatch: { mapId: args.mapId },
    localQueryStore: localStore,
    item: optimisticSystemRow(args.mapId, args.systemId, now) as never,
  });
}

export function optimisticAddSystemFromNode(
  localStore: OptimisticLocalStore,
  args: { mapId: string; fromSystemId: number; toSystemId: number },
  now = Date.now(),
): void {
  if (args.fromSystemId === args.toSystemId) return;
  if (!liveSystemPresent(localStore, args.mapId, args.fromSystemId)) return;

  insertOptimisticSystemIfAbsent(
    localStore,
    args.mapId,
    args.toSystemId,
    now,
  );

  const pages = loadedPages(localStore, api.mapChainConnections.watchMapConnections, args.mapId);
  if (pages.some(({ value }) => value.page.some((row) => !isTombstoned(row) && (
    (row.fromSystemId === args.fromSystemId && row.toSystemId === args.toSystemId)
    || (row.fromSystemId === args.toSystemId && row.toSystemId === args.fromSystemId)
  )))) return;

  insertAtTop({
    paginatedQuery: api.mapChainConnections.watchMapConnections,
    argsToMatch: { mapId: args.mapId },
    localQueryStore: localStore,
    item: {
      _id: optimisticTempId('mapConnections'),
      _creationTime: now,
      ...blankHallway({
        mapId: args.mapId,
        fromSystemId: args.fromSystemId,
        toSystemId: args.toSystemId,
      }),
    } satisfies OptimisticConnectionRow as never,
  });
}

export type ConnectionFieldPatch = Partial<
  Pick<
    OptimisticConnectionRow,
    | 'from'
    | 'to'
    | 'identity'
    | 'lifetime'
    | 'resolution'
    | 'tombstone'
    | 'shipSize'
    | 'massState'
  >
>;

export function optimisticPatchConnection(
  localStore: OptimisticLocalStore,
  args: {
    mapId: string;
    connectionId: string;
    patch: ConnectionFieldPatch;
  },
): void {
  updateConnectionRows(localStore, args.mapId, (row) =>
    row._id === args.connectionId ? { ...row, ...args.patch } : row,
  );
}

export function optimisticSeverConnection(
  localStore: OptimisticLocalStore,
  args: { mapId: string; connectionId: string },
  now = Date.now(),
): void {
  optimisticPatchConnection(localStore, {
    mapId: args.mapId,
    connectionId: args.connectionId,
    patch: connectionRemovedTombstone(now),
  });
}

function severStamp(
  localStore: OptimisticLocalStore,
  mapId: string,
  connectionId: string,
): number | null {
  for (const { value } of loadedPages(
    localStore,
    api.mapChainConnections.watchMapConnections,
    mapId,
  )) {
    const connection = value.page.find((row) => row._id === connectionId);
    if (connection !== undefined && isTombstoned(connection)) {
      return tombstoneDeletedAt(connection);
    }
  }
  return null;
}

export function optimisticRestoreSeveredBranch(
  localStore: OptimisticLocalStore,
  args: { mapId: string; connectionId: string },
): void {
  const deletedAt = severStamp(localStore, args.mapId, args.connectionId);
  if (deletedAt === null) return;
  optimisticallyUpdateValueInPaginatedQuery(
    localStore,
    api.mapChainSystems.watchMapSystems,
    { mapId: args.mapId },
    (row) =>
      row.deletedAt === deletedAt
        ? { ...row, deletedAt: null, purgeAfter: null }
        : row,
  );
  // runBranchRestore restores every connection with the stamp, unresolved
  // holes included.
  updateConnectionRows(localStore, args.mapId, (row) =>
    tombstoneDeletedAt(row) === deletedAt
      ? { ...row, tombstone: liveTombstone() }
      : row,
  );
}

function optimisticRestoreConnection(
  localStore: OptimisticLocalStore,
  args: { mapId: string; connectionId: string },
): void {
  optimisticPatchConnection(localStore, {
    mapId: args.mapId,
    connectionId: args.connectionId,
    patch: { tombstone: liveTombstone() },
  });
}

export function optimisticSetConnectionLifeStage(
  localStore: OptimisticLocalStore,
  args: {
    mapId: string;
    connectionId: string;
    value: WormholeLifeStage | null;
    deathEarliestAt?: number | null;
    deathLatestAt?: number | null;
  },
  now = Date.now(),
): void {
  optimisticPatchConnection(localStore, {
    mapId: args.mapId,
    connectionId: args.connectionId,
    patch: {
      lifetime: connectionLifetimeFrom({
        lifeStage: args.value,
        observedAt: now,
        death: deathWindowFrom(args.deathEarliestAt, args.deathLatestAt),
      }),
    },
  });
}

export function optimisticSetConnectionWormholeType(
  localStore: OptimisticLocalStore,
  args: {
    mapId: string;
    connectionId: string;
    value: string | null;
    side?: ConnectionDoorSide;
    deathEarliestAt?: number | null;
    deathLatestAt?: number | null;
  },
): void {
  const apply = <Row extends OptimisticConnectionRow>(row: Row): Row => {
    if (row._id !== args.connectionId) return row;
    const typePatch = connectionTypePatch(
      row,
      args.side ?? 'from',
      args.value,
      args.value === null ? null : 'human',
    );
    return {
      ...row,
      ...typePatch,
      lifetime: connectionLifetimeFrom({
        lifeStage: lifetimeStage(row.lifetime),
        observedAt: lifetimeObservedAt(row.lifetime),
        death: deathWindowFrom(args.deathEarliestAt, args.deathLatestAt),
      }),
      resolution: clearPendingResolution(row.resolution),
    };
  };
  updateConnectionRows(localStore, args.mapId, apply);
  if (args.value !== null) {
    optimisticClaimStaticPlaceholder(localStore, {
      mapId: args.mapId,
      connectionId: args.connectionId,
      typeCode: args.value,
    });
  }
}

function optimisticClaimStaticPlaceholder(
  localStore: OptimisticLocalStore,
  args: {
    readonly mapId: string;
    readonly connectionId: string;
    readonly typeCode: string;
  },
): void {
  const pages = loadedPages(
    localStore,
    api.mapChainConnections.watchUnresolvedHoles,
    args.mapId,
  );
  const rows = pages.flatMap(({ value }) => value.page);
  const claimant = rows.find((row) => row._id === args.connectionId);
  if (
    claimant === undefined
    || claimant.staticCode !== undefined
    || claimant.toSystemId !== null
    || isTombstoned(claimant)
  ) {
    return;
  }
  const placeholder = rows.find((row) =>
    row._id !== args.connectionId
    && row.mapId === args.mapId
    && row.fromSystemId === claimant.fromSystemId
    && row.staticCode === args.typeCode
    && isStaticPlaceholder(row)
    && !isTombstoned(row),
  );
  if (placeholder === undefined) return;
  for (const entry of pages) {
    localStore.setQuery(api.mapChainConnections.watchUnresolvedHoles, entry.args, {
      ...entry.value,
      page: entry.value.page.flatMap((row) => {
        if (row._id === claimant._id) return [];
        if (row._id !== placeholder._id) return [row];
        return [{
          ...row,
          from: {
            ...row.from,
            signatureId: claimant.from.signatureId,
            signalPct: claimant.from.signalPct,
            leadsTo: claimant.from.leadsTo,
          },
          identity: claimant.identity,
          lifetime: claimant.lifetime,
          ...staticClaimMassPatch(claimant),
        }];
      }),
    });
  }
}

export interface ConnectionWindowSource {
  readonly connectionId: Id<'mapConnections'>;
  readonly _creationTime: number;
  readonly firstSeenAt: number | null;
  readonly from: ConnectionDoorValue;
  readonly to: ConnectionDoorValue;
  readonly lifetime: ConnectionLifetime;
}

function storedWindow(
  connection: ConnectionWindowSource,
): ConnectionDeathWindow | null {
  return lifetimeDeathWindow(connection.lifetime);
}

function namedTypeCode(connection: {
  readonly from: ConnectionDoorValue;
  readonly to: ConnectionDoorValue;
}): string | null {
  return namedDoorType(hallwayDoorTypes(connection)).typeCode;
}

export function wormholeTypeWindowProposal(
  connection: ConnectionWindowSource,
  lifetimeMinutes: number | null,
): ConnectionDeathWindow | null {
  const stored = storedWindow(connection);
  const typed = typedLifetimeWindow(connection, lifetimeMinutes);
  return typed === null ? stored : intersectOrReset(stored, typed);
}

export function lifeStageWindowProposal(
  value: WormholeLifeStage | null,
  observedAt: number,
  lifetimeMinutes: number | null,
): ConnectionDeathWindow | null {
  return value === null
    ? null
    : deathWindowForReport(value, observedAt, lifetimeMinutes);
}

function windowArgs(window: ConnectionDeathWindow | null): {
  readonly deathEarliestAt: number | null;
  readonly deathLatestAt: number | null;
} {
  if (window === null) {
    return { deathEarliestAt: null, deathLatestAt: null };
  }
  return {
    deathEarliestAt: window.earliestAt,
    deathLatestAt: window.latestAt,
  };
}

async function nullOnRejection<Value>(
  promise: Promise<Value>,
): Promise<Value | null> {
  return await promise.catch(() => null);
}

export function lifetimeMinutesFromEntry(
  entry: WormholeCodexEntry | null,
): number | null {
  return isTypedCodexEntry(entry) ? entry.lifetimeMinutes : null;
}

async function lifetimeMinutesFor(code: string | null): Promise<number | null> {
  if (code === null) return null;
  const codex = await nullOnRejection(loadWormholeCodex());
  if (codex === null) return null;
  return lifetimeMinutesFromEntry(codex.byCode(code));
}

export function swallowMutationRejection<Args, Result>(
  mutation: (args: Args) => Promise<Result>,
): (args: Args) => Promise<Result | undefined> {
  return async (args) => {
    try {
      return await mutation(args);
    } catch {
      return undefined;
    }
  };
}

function optimisticPatchDoorLeadsTo(
  localStore: OptimisticLocalStore,
  args: {
    mapId: string;
    connectionId: string;
    side: ConnectionDoorSide;
    leadsTo: DoorLeadsTo;
  },
): void {
  const apply = <Row extends OptimisticConnectionRow>(row: Row): Row => {
    if (row._id !== args.connectionId) return row;
    return {
      ...row,
      ...replaceDoor(row, args.side, {
        ...hallwayDoor(row, args.side),
        leadsTo: args.leadsTo,
      }),
    };
  };
  updateConnectionRows(localStore, args.mapId, apply);
}

export function optimisticSetConnectionDestination(
  localStore: OptimisticLocalStore,
  args: {
    mapId: string;
    connectionId: string;
    side: ConnectionDoorSide;
    value: number | null;
  },
): void {
  optimisticPatchDoorLeadsTo(localStore, {
    mapId: args.mapId,
    connectionId: args.connectionId,
    side: args.side,
    leadsTo: leadsToFromSystem(args.value),
  });
}

function optimisticSetConnectionDestinationHint(
  localStore: OptimisticLocalStore,
  args: {
    mapId: string;
    connectionId: string;
    side: ConnectionDoorSide;
    value: WormholeDestinationHint | null;
  },
): void {
  optimisticPatchDoorLeadsTo(localStore, {
    mapId: args.mapId,
    connectionId: args.connectionId,
    side: args.side,
    leadsTo: leadsToFromHint(args.value),
  });
}

export function optimisticSetConnectionMassState(
  localStore: OptimisticLocalStore,
  args: { mapId: string; connectionId: string; value: ConnectionHallway['massState'] },
): void {
  updateConnectionRows(localStore, args.mapId, (row) => {
    if (row._id !== args.connectionId) return row;
    const patch = massObservationPatch(row, args.value, row.observedMassKg);
    return patch === null ? row : { ...row, ...patch };
  });
}

export function useChainAuthoringMutations() {
  const setHomeSystem = swallowMutationRejection(
    useMutation(api.mapAuthoringHome.setHomeSystem).withOptimisticUpdate(
      optimisticSetHomeSystem,
    ),
  );
  const addSystemFromNode = swallowMutationRejection(
    useMutation(api.mapAuthoringHome.addSystemFromNode).withOptimisticUpdate(
      optimisticAddSystemFromNode,
    ),
  );
  const setConnectionWormholeType = swallowMutationRejection(
    useMutation(api.mapAuthoringFields.setConnectionWormholeType).withOptimisticUpdate(
      optimisticSetConnectionWormholeType,
    ),
  );
  const setConnectionShipSize = swallowMutationRejection(
    useMutation(api.mapAuthoringFields.setConnectionShipSize).withOptimisticUpdate(
      (store, args) => optimisticPatchConnection(store, {
        mapId: args.mapId,
        connectionId: args.connectionId,
        patch: { shipSize: args.value },
      }),
    ),
  );
  const setConnectionMassState = swallowMutationRejection(
    useMutation(api.mapAuthoringFields.setConnectionMassState).withOptimisticUpdate(
      optimisticSetConnectionMassState,
    ),
  );
  const setConnectionLifeStage = swallowMutationRejection(
    useMutation(api.mapAuthoringFields.setConnectionLifeStage).withOptimisticUpdate(
      optimisticSetConnectionLifeStage,
    ),
  );
  const setConnectionDestinationHint = swallowMutationRejection(
    useMutation(api.mapAuthoringFields.setConnectionDestinationHint).withOptimisticUpdate(
      optimisticSetConnectionDestinationHint,
    ),
  );
  const setConnectionDestination = swallowMutationRejection(
    useMutation(api.mapAuthoringFields.setConnectionDestination).withOptimisticUpdate(
      optimisticSetConnectionDestination,
    ),
  );
  const severConnection = swallowMutationRejection(
    useMutation(api.mapAuthoringCollapse.severConnection).withOptimisticUpdate(
      optimisticSeverConnection,
    ),
  );
  const restoreSeveredBranch = swallowMutationRejection(
    useMutation(api.mapAuthoringCollapse.restoreSeveredBranch).withOptimisticUpdate(
      optimisticRestoreSeveredBranch,
    ),
  );
  const restoreConnection = swallowMutationRejection(
    useMutation(api.mapAuthoringTombstone.restoreConnection).withOptimisticUpdate(
      optimisticRestoreConnection,
    ),
  );
  const removeSignatures = swallowMutationRejection(
    useMutation(api.mapScan.removeSignatures),
  );
  const restoreSignatures = swallowMutationRejection(
    useMutation(api.mapScan.restoreSignatures),
  );
  const linkStubToResolvedConnection = swallowMutationRejection(
    useMutation(api.mapScan.linkStubToResolvedConnection),
  );

  return {
    setHomeSystem,
    addSystemFromNode,
    setConnectionWormholeType: async (args: {
      mapId: string;
      connection: ConnectionEditorDetail;
      value: string | null;
      side?: ConnectionDoorSide;
    }) => {
      const proposal = wormholeTypeWindowProposal(
        args.connection,
        await lifetimeMinutesFor(args.value),
      );
      const result = await setConnectionWormholeType({
        mapId: args.mapId,
        connectionId: args.connection.connectionId,
        value: args.value,
        side: args.side,
        ...windowArgs(proposal),
      });
      const typedSystemId = args.side === 'to'
        && args.connection.toSystemId !== null
        ? args.connection.toSystemId
        : args.connection.fromSystemId;
      await followUpTypeSetterElimination({
        mapId: args.mapId,
        connectionId: args.connection.connectionId,
        systemId: typedSystemId,
        write: result,
      });
      return result;
    },
    setConnectionShipSize,
    setConnectionMassState,
    setConnectionDestinationHint,
    setConnectionDestination,
    setConnectionLifeStage: async (args: {
      mapId: string;
      connection: ConnectionWindowSource;
      value: WormholeLifeStage | null;
    }) => {
      const proposal = lifeStageWindowProposal(
        args.value,
        Date.now(),
        await lifetimeMinutesFor(namedTypeCode(args.connection)),
      );
      return await setConnectionLifeStage({
        mapId: args.mapId,
        connectionId: args.connection.connectionId,
        value: args.value,
        ...windowArgs(proposal),
      });
    },
    severConnection,
    restoreSeveredBranch,
    restoreConnection,
    removeSignatures,
    restoreSignatures,
    linkStubToResolvedConnection,
  };
}

export type ChainAuthoringMutations = ReturnType<typeof useChainAuthoringMutations>;
