import {
  copyMassObservation,
  massObservationPatch,
  type MassObservation,
  type MassReport,
} from '@/data/eve-data/wormhole-contract';
import type { ConnectionDoorSide, ConnectionHallway } from './connection-hallway';

export type TrackedMass = Pick<ConnectionHallway,
  'observedMassKg' | 'firstCrossingAt' | 'lastCrossingAt' | 'massCheckpoints'
>;

// Keep cumulative readings, so dropping an old checkpoint never loses travel.
const MAX_CHECKPOINTS = 128;

function trackedAt(row: TrackedMass, at: number): number | undefined {
  if (row.lastCrossingAt !== undefined && at >= row.lastCrossingAt) return row.observedMassKg;
  if (row.firstCrossingAt !== undefined && at < row.firstCrossingAt) return 0;
  return row.massCheckpoints?.findLast((point) => point.at <= at)?.totalKg;
}

export function massCheckpointsAfterCrossing(row: TrackedMass, at: number, kg: number | null) {
  const { observedMassKg, lastCrossingAt } = row;
  // A saved connection from before checkpoints still has one known reading.
  const history = row.massCheckpoints ?? (lastCrossingAt !== undefined && observedMassKg !== undefined
    ? [{ at: lastCrossingAt, totalKg: observedMassKg }]
    : undefined);
  if (kg === null) return history;
  // A delayed crossing also changes every subsequent reading.
  const points = (history ?? []).map((point) =>
    point.at >= at ? { at: point.at, totalKg: point.totalKg + kg } : point,
  );
  const before = row.observedMassKg === undefined ? 0 : trackedAt(row, at);
  if (before !== undefined && !points.some((point) => point.at === at)) {
    points.push({ at, totalKg: before + kg });
    points.sort((a, b) => a.at - b.at);
  }
  return points.slice(-MAX_CHECKPOINTS);
}

function alignedReports(row: TrackedMass, stub: MassObservation): MassReport[] {
  const reports: MassReport[] = [];
  for (const prior of stub.priorMassReports ?? []) {
    if (prior.observedAt === undefined) continue;
    const atKg = trackedAt(row, prior.observedAt);
    if (atKg !== undefined) reports.push({ ...prior, atKg });
  }
  return reports;
}

function mergeReports(survivor: MassObservation, incoming: MassReport[], stub: MassReport, newer: boolean) {
  const reports = [...(survivor.priorMassReports ?? []), ...incoming];
  let latest = stub;
  if (survivor.massState !== null && survivor.observedMassAtStateKg !== undefined) {
    const current = {
      state: survivor.massState,
      atKg: survivor.observedMassAtStateKg,
      observedAt: survivor.massObservedAt,
    };
    if (!newer) latest = current;
    if (stub.observedAt !== current.observedAt) reports.push(newer ? current : stub);
  }
  reports.sort((a, b) => a.atKg - b.atKg || (a.observedAt ?? 0) - (b.observedAt ?? 0));
  let merged: MassObservation = { massState: null };
  for (const { state, atKg, observedAt } of reports) {
    if (atKg > latest.atKg) break;
    merged = massObservationPatch(merged, state, atKg, observedAt) ?? merged;
  }
  return massObservationPatch(merged, latest.state, latest.atKg, latest.observedAt) ?? merged;
}

function stubIsNewer(surviving: MassObservation, observedAt: number | undefined) {
  if (surviving.massState === null) return true;
  if (observedAt === undefined || surviving.massObservedAt === undefined) return null;
  return observedAt > surviving.massObservedAt;
}

export function absorbedMass(surviving: MassObservation & TrackedMass, stub: MassObservation) {
  const { massState, massObservedAt } = stub;
  const newer = stubIsNewer(surviving, massObservedAt);
  if (massState === null || newer === null) return;
  if (surviving.observedMassKg === undefined) return newer ? copyMassObservation(stub) : undefined;
  if (!newer && surviving.observedMassAtStateKg === undefined) return;

  const anchor = massObservedAt === undefined ? undefined : trackedAt(surviving, massObservedAt);
  if (anchor === undefined) {
    // Undated or older than the retained history. Do not invent a prior ceiling.
    if (!newer) return;
    return { massState, massObservedAt, observedMassAtStateKg: undefined, priorMassReports: undefined };
  }
  const report = { state: massState, atKg: anchor, observedAt: massObservedAt };
  return mergeReports(surviving, alignedReports(surviving, stub), report, newer);
}

export interface SignatureMass {
  signatureId: string;
  report: MassObservation;
  cleared?: boolean;
}

export interface LinkedMass {
  base: MassObservation;
  from?: SignatureMass;
  to?: SignatureMass;
}

export type LinkedConnection = MassObservation & TrackedMass & { linkedMass?: LinkedMass };

// Keep direct observations independent of both signatures. Either door can
// be replaced later, including a door attached by elimination in the same edit.
export function linkSignatureMass(
  connection: LinkedConnection,
  stub: MassObservation,
  side: ConnectionDoorSide,
  signatureId: string | null,
) {
  const report = copyMassObservation(stub);
  const patch = absorbedMass(connection, stub);
  if (!report || signatureId === null) return patch;
  const sources = connection.linkedMass ?? { base: copyMassObservation(connection) ?? { massState: null } };
  return { ...patch, linkedMass: { ...sources, [side]: { signatureId, report } } };
}

export function detachSignatureMass(connection: LinkedConnection, side: ConnectionDoorSide, signatureId: string) {
  const sources = connection.linkedMass;
  const source = sources?.[side];
  if (!sources || source?.signatureId !== signatureId) return;
  const otherSide = side === 'from' ? 'to' : 'from';
  const other = sources[otherSide];
  const { base } = sources;
  const { observedMassKg, firstCrossingAt, lastCrossingAt, massCheckpoints } = connection;
  const direct = { ...base, observedMassKg, firstCrossingAt, lastCrossingAt, massCheckpoints };
  const restored = other && !other.cleared
    ? absorbedMass(direct, other.report) ?? base
    : base;
  return {
    connection: {
      massState: restored.massState,
      massObservedAt: restored.massObservedAt,
      observedMassAtStateKg: restored.observedMassAtStateKg,
      priorMassReports: restored.priorMassReports,
      linkedMass: other ? { base, [otherSide]: other } : undefined,
    },
    stub: {
      ...source.report,
      observedMassAtStateKg: 0,
      priorMassReports: source.report.priorMassReports?.map((prior) => ({ ...prior, atKg: 0 })),
    },
  };
}
