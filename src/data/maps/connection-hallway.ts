import {
  copyMassObservation,
  type MassObservation,
  type ConnectionProvenance,
  type WormholeDestinationHint,
  type WormholeLifeStage,
  type WormholeSizeClass,
} from '@/data/eve-data/wormhole-contract';
import type { ConnectionDeathWindow } from '@/data/maps/connection-lifetime';

export const CONNECTION_DOOR_SIDES = ['from', 'to'] as const;

export type ConnectionDoorSide = (typeof CONNECTION_DOOR_SIDES)[number];

export type ConnectionRowId = string & { __tableName: 'mapConnections' };

// Linking a different signature can reuse the original connection row.
export function matchesSignatureChoice(
  candidate: { connectionId: ConnectionRowId; signatureId: string | null },
  connectionId: ConnectionRowId,
  signatureId: string | null,
): boolean {
  return candidate.signatureId !== null && signatureId !== null
    ? candidate.signatureId === signatureId
    : candidate.connectionId === connectionId;
}

export type DoorLeadsTo =
  | { kind: 'unset' }
  | { kind: 'hint'; hint: WormholeDestinationHint }
  | { kind: 'system'; systemId: number };

export interface ConnectionDoorValue {
  typeCode: string | null;
  signatureId: string | null;
  signalPct: number | null;
  leadsTo: DoorLeadsTo;
}

export type ConnectionIdentity =
  | { kind: 'unknown' }
  | { kind: 'typed'; provenance: ConnectionProvenance };

export type ConnectionLifetime =
  | { kind: 'unknown' }
  | {
      kind: 'stage';
      lifeStage: WormholeLifeStage;
      observedAt: number;
    }
  | {
      kind: 'window';
      earliestAt: number;
      latestAt: number;
      lifeStage: WormholeLifeStage | null;
      observedAt: number | null;
    };

export type ConnectionResolution =
  | {
      kind: 'open';
      previousAssignment?: {
        destinationSystemId: number;
        connectionId?: ConnectionRowId;
        travelId?: string;
        report: MassObservation;
      };
    }
  | {
      kind: 'awaiting-signature';
      lastOutboundAt?: number;
      destinationSystemId: number;
      candidates: {
        connectionId: ConnectionRowId;
        signatureId: string | null;
        massObservation?: MassObservation;
      }[];
      characterId: number;
    }
  | { kind: 'destination'; provenance: ConnectionProvenance }
  | {
      kind: 'pending';
      provenance: 'assumed';
      candidateIds: ConnectionRowId[];
      characterId: number;
    };

export type ConnectionTombstone =
  | { kind: 'live' }
  | {
      kind: 'removed';
      deletedAt: number;
      purgeAfter: number | null;
    };

export interface ConnectionHallway extends MassObservation {
  mapId: string;
  fromSystemId: number;
  toSystemId: number | null;
  from: ConnectionDoorValue;
  to: ConnectionDoorValue;
  shipSize: WormholeSizeClass | null;
  identity: ConnectionIdentity;
  lifetime: ConnectionLifetime;
  resolution: ConnectionResolution;
  tombstone: ConnectionTombstone;
  firstSeenAt?: number;
  observedMassKg?: number;
  travelId?: string;
  massCheckpoints?: { at: number; totalKg: number }[];
  firstCrossingAt?: number;
  lastCrossingAt?: number;
  observationKey?: string;
  staticCode?: string;
  seatOrderAt?: number;
}

export function blankDoor(): ConnectionDoorValue {
  return {
    typeCode: null,
    signatureId: null,
    signalPct: null,
    leadsTo: { kind: 'unset' },
  };
}

export function blankHallway(args: {
  readonly mapId: string;
  readonly fromSystemId: number;
  readonly toSystemId: number | null;
}): ConnectionHallway {
  return {
    mapId: args.mapId,
    fromSystemId: args.fromSystemId,
    toSystemId: args.toSystemId,
    from: blankDoor(),
    to: blankDoor(),
    massState: null,
    shipSize: null,
    identity: { kind: 'unknown' },
    lifetime: { kind: 'unknown' },
    resolution: { kind: 'open' },
    tombstone: { kind: 'live' },
  };
}

export function leadsToFromHint(
  hint: WormholeDestinationHint | null | undefined,
): DoorLeadsTo {
  return hint == null ? { kind: 'unset' } : { kind: 'hint', hint };
}

export function leadsToFromSystem(systemId: number | null | undefined): DoorLeadsTo {
  return systemId == null ? { kind: 'unset' } : { kind: 'system', systemId };
}

export function doorHint(door: ConnectionDoorValue): WormholeDestinationHint | null {
  return door.leadsTo.kind === 'hint' ? door.leadsTo.hint : null;
}

export function doorSystemNote(door: ConnectionDoorValue): number | null {
  return door.leadsTo.kind === 'system' ? door.leadsTo.systemId : null;
}

export function identityFromDoors(
  fromType: string | null,
  toType: string | null,
  provenance: ConnectionProvenance | null | undefined,
): ConnectionIdentity {
  if (fromType === null && toType === null) return { kind: 'unknown' };
  if (provenance == null) return { kind: 'unknown' };
  return { kind: 'typed', provenance };
}

export function connectionLifetimeFrom(input: {
  readonly lifeStage: WormholeLifeStage | null | undefined;
  readonly observedAt: number | null | undefined;
  readonly death: ConnectionDeathWindow | null;
}): ConnectionLifetime {
  if (input.death !== null) {
    return {
      kind: 'window',
      earliestAt: input.death.earliestAt,
      latestAt: input.death.latestAt,
      lifeStage: input.lifeStage ?? null,
      observedAt: input.observedAt ?? null,
    };
  }
  if (input.lifeStage != null && input.observedAt != null) {
    return {
      kind: 'stage',
      lifeStage: input.lifeStage,
      observedAt: input.observedAt,
    };
  }
  return { kind: 'unknown' };
}

export function lifetimeDeathWindow(
  lifetime: ConnectionLifetime,
): ConnectionDeathWindow | null {
  return lifetime.kind === 'window'
    ? { earliestAt: lifetime.earliestAt, latestAt: lifetime.latestAt }
    : null;
}

export function lifetimeStage(
  lifetime: ConnectionLifetime,
): WormholeLifeStage | null {
  return lifetime.kind === 'unknown' ? null : lifetime.lifeStage;
}

export function lifetimeObservedAt(lifetime: ConnectionLifetime): number | null {
  if (lifetime.kind === 'unknown') return null;
  return lifetime.observedAt;
}

export function pendingResolution(
  candidateIds: readonly ConnectionRowId[],
  characterId: number,
): ConnectionResolution {
  return {
    kind: 'pending',
    provenance: 'assumed',
    candidateIds: [...candidateIds],
    characterId,
  };
}

export function destinationResolution(
  provenance: ConnectionProvenance,
): ConnectionResolution {
  return { kind: 'destination', provenance };
}

export function isPendingResolution(
  resolution: ConnectionResolution,
): resolution is Extract<ConnectionResolution, { kind: 'pending' }> {
  return resolution.kind === 'pending';
}

export function hasAnswerablePrompt(resolution: ConnectionResolution): boolean {
  return resolution.kind === 'awaiting-signature'
    ? resolution.candidates.length > 1
    : isPendingResolution(resolution) && resolution.candidateIds.length > 1;
}

export function leadsToEquals(left: DoorLeadsTo, right: DoorLeadsTo): boolean {
  if (left.kind !== right.kind) return false;
  if (left.kind === 'hint' && right.kind === 'hint') return left.hint === right.hint;
  if (left.kind === 'system' && right.kind === 'system') {
    return left.systemId === right.systemId;
  }
  return true;
}

export function identityEquals(
  left: ConnectionIdentity,
  right: ConnectionIdentity,
): boolean {
  if (left.kind !== right.kind) return false;
  if (left.kind === 'typed' && right.kind === 'typed') {
    return left.provenance === right.provenance;
  }
  return true;
}

export function destinationProvenanceOf(
  resolution: ConnectionResolution,
): ConnectionProvenance | null {
  return resolution.kind === 'open' || resolution.kind === 'awaiting-signature'
    ? null
    : resolution.provenance;
}

export function clearPendingResolution(
  resolution: ConnectionResolution,
): ConnectionResolution {
  if (resolution.kind === 'open') return resolution;
  const provenance = destinationProvenanceOf(resolution);
  if (provenance === null) return { kind: 'open' };
  return { kind: 'destination', provenance };
}

// The signature's report and its saved assignment move together when the
// static placeholder takes over its row. An unreported signature adds neither.
export function staticClaimMassPatch(claimant: ConnectionHallway) {
  const report = copyMassObservation(claimant);
  if (!report) return {};
  return claimant.resolution.kind === 'open' ? { ...report, resolution: claimant.resolution } : report;
}

export function isConnectionRemoved(tombstone: ConnectionTombstone): boolean {
  return tombstone.kind === 'removed';
}

export function connectionTombstoneStamps(deletedAt: number, purgeAfter: number): {
  readonly tombstone: ConnectionTombstone;
} {
  return {
    tombstone: { kind: 'removed', deletedAt, purgeAfter },
  };
}

export function liveTombstone(): ConnectionTombstone {
  return { kind: 'live' };
}

export function hallwayDoor(
  hallway: { readonly from: ConnectionDoorValue; readonly to: ConnectionDoorValue },
  side: ConnectionDoorSide,
): ConnectionDoorValue {
  return side === 'from' ? hallway.from : hallway.to;
}

export function replaceDoor(
  hallway: { readonly from: ConnectionDoorValue; readonly to: ConnectionDoorValue },
  side: ConnectionDoorSide,
  door: ConnectionDoorValue,
): { readonly from: ConnectionDoorValue; readonly to: ConnectionDoorValue } {
  return side === 'from'
    ? { from: door, to: hallway.to }
    : { from: hallway.from, to: door };
}

export function hallwayDoorTypes(hallway: {
  readonly from: ConnectionDoorValue;
  readonly to: ConnectionDoorValue;
}): { readonly from: string | null; readonly to: string | null } {
  return { from: hallway.from.typeCode, to: hallway.to.typeCode };
}

export function isStaticPlaceholder(row: {
  readonly staticCode?: string;
  readonly toSystemId: number | null;
  readonly from: { readonly signatureId: string | null };
}): boolean {
  return (
    row.staticCode !== undefined
    && row.toSystemId === null
    && row.from.signatureId === null
  );
}

export function seatOrderOf(row: {
  readonly seatOrderAt?: number;
  readonly _creationTime: number;
}): number {
  return row.seatOrderAt ?? row._creationTime;
}
