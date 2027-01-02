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
  if (kg === null) {
    if (observedMassKg !== undefined) return history;
    return [{ at: Math.min(row.firstCrossingAt ?? at, at), totalKg: 0 }];
  }
  // A delayed crossing also changes every subsequent reading.
  const initial = observedMassKg === undefined && row.firstCrossingAt !== undefined
    ? [{ at: row.firstCrossingAt, totalKg: 0 }] : [];
  const points = (history ?? initial).map((point) =>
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

function alignReport(row: TrackedMass, report: MassObservation): MassObservation {
  if (row.observedMassKg === undefined) return report;
  const anchor = report.massObservedAt === undefined ? undefined : trackedAt(row, report.massObservedAt);
  const priors = alignedReports(row, report);
  return {
    ...report,
    observedMassAtStateKg: anchor,
    massBaselineUpperKg: anchor === undefined ? row.observedMassKg : undefined,
    priorMassReports: priors.length ? priors : undefined,
  };
}

function mergeReports(earlier: MassObservation, latest: MassObservation, total: number): MassObservation {
  const reports = [...(earlier.priorMassReports ?? []), ...(latest.priorMassReports ?? [])];
  if (earlier.massState !== null && earlier.observedMassAtStateKg !== undefined
    && earlier.massObservedAt !== latest.massObservedAt) {
    reports.push({ state: earlier.massState, atKg: earlier.observedMassAtStateKg, observedAt: earlier.massObservedAt });
  }
  reports.sort((a, b) => a.atKg - b.atKg || (a.observedAt ?? 0) - (b.observedAt ?? 0));
  // Use the upper bound to order the history, never as an exact reading.
  const limit = latest.observedMassAtStateKg ?? latest.massBaselineUpperKg ?? total;
  let merged: MassObservation = { massState: null };
  for (const { state, atKg, observedAt } of reports) {
    if (atKg > limit) break;
    merged = massObservationPatch(merged, state, atKg, observedAt) ?? merged;
  }
  const current = massObservationPatch(merged, latest.massState, limit, latest.massObservedAt) ?? merged;
  return {
    ...current,
    observedMassAtStateKg: latest.observedMassAtStateKg,
    massBaselineUpperKg: latest.massBaselineUpperKg,
  };
}

function stubIsNewer(surviving: MassObservation, observedAt: number | undefined) {
  if (surviving.massState === null) return true;
  if (observedAt === undefined || surviving.massObservedAt === undefined) return null;
  return observedAt > surviving.massObservedAt;
}

export function absorbedMass(
  surviving: MassObservation & TrackedMass,
  stub: MassObservation,
  aligned?: MassObservation,
) {
  const newer = stubIsNewer(surviving, stub.massObservedAt);
  if (stub.massState === null || newer === null) return;
  const total = surviving.observedMassKg;
  if (total === undefined) return newer ? copyMassObservation(stub) : undefined;
  const incoming = aligned ?? alignReport(surviving, stub);
  return newer ? mergeReports(surviving, incoming, total) : mergeReports(incoming, surviving, total);
}

export interface SignatureMass {
  signatureId: string;
  report: MassObservation;
  // Preserve the alignment independently of the rolling crossing history.
  aligned?: MassObservation;
  cleared?: boolean;
}

export interface LinkedMass {
  base: MassObservation;
  from?: SignatureMass;
  to?: SignatureMass;
}

export type LinkedConnection = MassObservation & TrackedMass & { linkedMass?: LinkedMass };

// A signature's row becomes the connection when its jump is identified. Keep
// the reports made on that signature apart from those made on the connection,
// so a later correction can hand them back.
export function ownSignatureMass(
  row: LinkedConnection,
  signatureId: string | null,
  aligned: Partial<MassObservation> = {},
): { linkedMass?: LinkedMass } {
  const report = copyMassObservation(row);
  if (row.linkedMass || signatureId === null || !report) return {};
  return { linkedMass: { base: { massState: null }, from: { signatureId, report, aligned: { ...report, ...aligned } } } };
}

// Keep direct observations independent of both signatures. Either door can
// be replaced later, including a door attached by elimination in the same edit.
export function linkSignatureMass(
  connection: LinkedConnection,
  stub: MassObservation,
  side: ConnectionDoorSide,
  signatureId: string | null,
  aligned?: MassObservation,
) {
  const report = copyMassObservation(stub);
  if (!report) return;
  const snapshot = aligned ?? alignReport(connection, report);
  const patch = absorbedMass(connection, report, snapshot);
  if (signatureId === null) return patch;
  const sources = connection.linkedMass ?? { base: copyMassObservation(connection) ?? { massState: null } };
  return { ...patch, linkedMass: { ...sources, [side]: { signatureId, report, aligned: snapshot } } };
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
    ? absorbedMass(direct, other.report, other.aligned) ?? base
    : base;
  return {
    connection: {
      massState: restored.massState,
      massObservedAt: restored.massObservedAt,
      observedMassAtStateKg: restored.observedMassAtStateKg,
      priorMassReports: restored.priorMassReports,
      massBaselineUpperKg: restored.massBaselineUpperKg,
      linkedMass: other ? { base, [otherSide]: other } : undefined,
    },
    stub: source.cleared ? { massState: null } : {
      ...source.report,
      massBaselineUpperKg: undefined,
      observedMassAtStateKg: 0,
      priorMassReports: source.report.priorMassReports?.map((prior) => ({ ...prior, atKg: 0 })),
    },
  };
}
