import {
  copyMassObservation,
  massObservationPatch,
  type MassObservation,
  type ConnectionProvenance,
  type WormholeSizeClass,
} from '@/data/eve-data/wormhole-contract';
import { isTombstoned } from '@/data/maps/chain-contract';
import { returnDoorTypePatch } from '@/data/maps/connection-door-types';
import type {
  ConnectionDoorSide,
  ConnectionDoorValue,
  ConnectionIdentity,
  ConnectionLifetime,
  DoorLeadsTo,
} from '@/data/maps/connection-hallway';
import {
  connectionLifetimeFrom,
  doorSystemNote,
  leadsToFromSystem,
  lifetimeDeathWindow,
  lifetimeObservedAt,
  lifetimeStage,
} from '@/data/maps/connection-hallway';

export function doorDestination(
  fromSystemId: number,
  toSystemId: number | null,
  side: ConnectionDoorSide,
): number | null {
  if (toSystemId === null) return null;
  return side === 'from' ? toSystemId : fromSystemId;
}

export function keepTypedLeadsTo(
  otherLocation: number | null,
  typedSystem: number | null | undefined,
): number | null {
  if (typedSystem == null) return otherLocation;
  if (otherLocation !== null && typedSystem === otherLocation) return otherLocation;
  return typedSystem;
}

export function doorLeadsTo(
  fromSystemId: number,
  toSystemId: number | null,
  side: ConnectionDoorSide,
  door: ConnectionDoorValue,
): number | null {
  return keepTypedLeadsTo(
    doorDestination(fromSystemId, toSystemId, side),
    doorSystemNote(door),
  );
}

export function absorbDoorLeadsNote(
  surviving: DoorLeadsTo,
  stub: DoorLeadsTo,
  otherLocation: number | null,
): DoorLeadsTo {
  const survivingTyped = surviving.kind === 'system' ? surviving.systemId : null;
  const stubTyped = stub.kind === 'system' ? stub.systemId : null;
  const kept = keepTypedLeadsTo(otherLocation, survivingTyped ?? stubTyped);
  if (kept === null || kept === otherLocation) return { kind: 'unset' };
  return leadsToFromSystem(kept);
}

export interface DoorKnowledgeHallway extends MassObservation {
  readonly observedMassKg?: number;
  readonly firstCrossingAt?: number;
  readonly lastCrossingAt?: number;
  readonly from: ConnectionDoorValue;
  readonly to: ConnectionDoorValue;
  readonly identity: ConnectionIdentity;
  readonly lifetime: ConnectionLifetime;
  readonly shipSize: WormholeSizeClass | null;
}

export interface DoorKnowledgePatch extends Partial<MassObservation> {
  readonly from?: ConnectionDoorValue;
  readonly to?: ConnectionDoorValue;
  readonly identity?: ConnectionIdentity;
  readonly lifetime?: ConnectionLifetime;
  readonly shipSize?: WormholeSizeClass | null;
}

const TYPE_PROVENANCE_RANK: Record<ConnectionProvenance, number> = {
  assumed: 1,
  human: 2,
  confirmed: 3,
  'jump-verified': 4,
};

export function winningTypeProvenance(
  surviving: ConnectionProvenance | null | undefined,
  stub: ConnectionProvenance | null | undefined,
): ConnectionProvenance | undefined {
  const survivingRank = surviving == null ? 0 : TYPE_PROVENANCE_RANK[surviving];
  const stubRank = stub == null ? 0 : TYPE_PROVENANCE_RANK[stub];
  if (stubRank > survivingRank && stub != null) return stub;
  return undefined;
}

function provenanceOf(identity: ConnectionIdentity): ConnectionProvenance | null {
  return identity.kind === 'typed' ? identity.provenance : null;
}

export function uniqueCounterpartStub<
  T extends {
    readonly _id: string;
    readonly toSystemId: number | null;
    readonly tombstone?: { readonly kind: 'live' | 'removed' };
    readonly deletedAt?: number | null;
  },
>(rows: readonly T[], excludeIds: ReadonlySet<string>): T | null {
  const stubs = rows.filter((row) => (
    row.toSystemId === null
    && !isTombstoned(row)
    && !excludeIds.has(row._id)
  ));
  return stubs.length === 1 ? stubs[0]! : null;
}

function absorbedMass(surviving: DoorKnowledgeHallway, stub: MassObservation) {
  const { massState, massObservedAt } = stub;
  if (massState === null) return;
  if (surviving.massState !== null && (
    massObservedAt === undefined || surviving.massObservedAt === undefined
    || massObservedAt <= surviving.massObservedAt
  )) return;

  const { observedMassKg, firstCrossingAt, lastCrossingAt } = surviving;
  if (observedMassKg === undefined) return copyMassObservation(stub);
  // Only the surviving connection's counter is meaningful after linking.
  if (massObservedAt !== undefined) {
    if (lastCrossingAt !== undefined && massObservedAt >= lastCrossingAt) {
      return massObservationPatch(surviving, massState, observedMassKg, massObservedAt);
    }
    if (firstCrossingAt !== undefined && massObservedAt < firstCrossingAt) {
      return massObservationPatch(surviving, massState, 0, massObservedAt);
    }
  }
  // The counter at an intermediate or undated sighting cannot be recovered.
  return { massState, massObservedAt, observedMassAtStateKg: undefined, priorMassReports: undefined };
}

export function absorbDoorKnowledge(
  surviving: DoorKnowledgeHallway,
  stub: DoorKnowledgeHallway,
  attachedSide: ConnectionDoorSide,
): DoorKnowledgePatch {
  const typePatch = returnDoorTypePatch(
    surviving,
    attachedSide,
    stub.from.typeCode,
    winningTypeProvenance(provenanceOf(surviving.identity), provenanceOf(stub.identity))
      ?? provenanceOf(surviving.identity),
  );
  const patch: {
    from: ConnectionDoorValue;
    to: ConnectionDoorValue;
    identity: ConnectionIdentity;
    lifetime?: ConnectionLifetime;
    shipSize?: WormholeSizeClass | null;
  } = {
    from: typePatch.from,
    to: typePatch.to,
    identity: typePatch.identity,
    ...absorbedMass(surviving, stub),
  };
  if (surviving.shipSize === null && stub.shipSize !== null) {
    patch.shipSize = stub.shipSize;
  }
  if (surviving.lifetime.kind === 'unknown' && stub.lifetime.kind !== 'unknown') {
    patch.lifetime = stub.lifetime;
  } else if (
    lifetimeDeathWindow(surviving.lifetime) === null
    && lifetimeDeathWindow(stub.lifetime) !== null
  ) {
    patch.lifetime = connectionLifetimeFrom({
      lifeStage: lifetimeStage(surviving.lifetime) ?? lifetimeStage(stub.lifetime),
      observedAt: lifetimeObservedAt(surviving.lifetime) ?? lifetimeObservedAt(stub.lifetime),
      death: lifetimeDeathWindow(stub.lifetime),
    });
  }
  return patch;
}
