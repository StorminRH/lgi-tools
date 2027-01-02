import { ConvexError, type Infer, v } from 'convex/values';
import type { Doc, Id } from './_generated/dataModel';
import {
  internalMutation,
  type MutationCtx,
  type QueryCtx,
} from './_generated/server';
import { requireMapAccessForUser } from './lib/mapAccess';
import { unlinkedSignatureId } from './lib/mapConnectionLookup';
import { setRemovedPurgeAfter } from './lib/mapConnectionTombstone';
import { findSystem, requireSystemId } from './lib/mapSystemLookup';
import { upsertLiveDestination } from './mapAuthoringHome';
import { advanceJumpStamp, findJumpStamp } from './mapJumpBookkeeping';
import { massCheckpointsAfterCrossing, ownSignatureMass, type SignatureMass } from '@/data/maps/connection-mass';
import { chainTombstoneState, isTombstoned } from '@/data/maps/chain-contract';
import { copyMassObservation, type MassObservation } from '@/data/eve-data/wormhole-contract';
import {
  blankHallway,
  destinationResolution,
} from '@/data/maps/connection-hallway';
import {
  emissionFacts,
  hasAwaitingReturn,
  type EmissionFacts,
  JUMP_CONNECTION_SCAN_CAP,
  readConnectionsFrom,
  readTrackedLocation,
  type TrackedLocation,
  unresolvedCandidatesOf,
} from './mapJumpReads';

const jumpDecisionValidator = v.union(
  v.object({
    kind: v.literal('resolve'),
    candidateId: v.id('mapConnections'),
    provenance: v.union(v.literal('jump-verified'), v.literal('assumed')),
    candidateIds: v.array(v.id('mapConnections')),
    survivors: v.array(v.id('mapConnections')),
  }),
  v.object({
    kind: v.literal('insert'),
    candidateIds: v.array(v.id('mapConnections')),
    survivors: v.array(v.id('mapConnections')),
  }),
);

type JumpDecision = Infer<typeof jumpDecisionValidator>;

interface ResolveJumpInput {
  readonly userId: string;
  readonly mapId: string;
  readonly characterId: number;
  readonly fromSolarSystemId: number;
  readonly toSolarSystemId: number;
  readonly transitionObservedAt: number;
  readonly observedShipMassKg: number | null;
  readonly observationKey: string;
  readonly decision: JumpDecision;
}

type StaleReason =
  | 'same-system'
  | 'transition'
  | 'origin'
  | 'candidates'
  | 'survivors'
  | 'selected-candidate'
  | 'candidate';

interface StaleResult {
  readonly status: 'stale';
  readonly reason: StaleReason;
}

interface TopologyResult {
  readonly outcome: 'authored' | 'converged';
  readonly connection: Doc<'mapConnections'>;
}

function stale(reason: StaleReason): StaleResult {
  return { status: 'stale', reason };
}

async function readPairRows(
  ctx: QueryCtx,
  mapId: string,
  fromSystemId: number,
  toSystemId: number,
): Promise<{
  readonly pairRows: Doc<'mapConnections'>[];
  readonly forward: Doc<'mapConnections'>[];
  readonly reverse: Doc<'mapConnections'>[];
}> {
  const [forward, reverse] = await Promise.all([
    readConnectionsFrom(ctx, mapId, fromSystemId, 'pair'),
    readConnectionsFrom(ctx, mapId, toSystemId, 'pair'),
  ]);
  return {
    forward,
    reverse,
    pairRows: [
      ...forward.filter((row) => row.toSystemId === toSystemId
        || (row.resolution.kind === 'awaiting-signature'
          && row.resolution.destinationSystemId === toSystemId)),
      ...reverse.filter((row) => row.toSystemId === fromSystemId
        || (row.resolution.kind === 'awaiting-signature'
          && row.resolution.destinationSystemId === fromSystemId)),
    ],
  };
}

function sameIds(
  left: readonly Id<'mapConnections'>[],
  right: readonly Id<'mapConnections'>[],
): boolean {
  if (left.length !== right.length) return false;
  const rightSet = new Set(right);
  return rightSet.size === right.length && left.every((id) => rightSet.has(id));
}

function initialTravel(args: ResolveJumpInput) {
  return {
    observationKey: args.observationKey,
    massCheckpoints: massCheckpointsAfterCrossing({}, args.transitionObservedAt, args.observedShipMassKg),
    firstCrossingAt: args.transitionObservedAt,
    lastCrossingAt: args.transitionObservedAt,
    observedMassKg: args.observedShipMassKg ?? undefined,
  };
}

type CandidateSelection =
  | {
      readonly kind: 'resolve';
      readonly candidate: Doc<'mapConnections'>;
      readonly provenance: 'jump-verified' | 'assumed';
      readonly survivors: readonly Id<'mapConnections'>[];
    }
  | { readonly kind: 'insert' };

function validateJumpInput(args: ResolveJumpInput): StaleResult | null {
  requireSystemId(args.fromSolarSystemId);
  requireSystemId(args.toSolarSystemId);
  if (args.fromSolarSystemId === args.toSolarSystemId) return stale('same-system');
  if (
    !Number.isFinite(args.transitionObservedAt)
    || args.observationKey.trim() === ''
  ) {
    throw new ConvexError({ code: 'INVALID_JUMP_INPUT' });
  }
  const mass = args.observedShipMassKg;
  if (mass !== null && (!Number.isFinite(mass) || mass <= 0)) {
    throw new ConvexError({ code: 'INVALID_OBSERVED_MASS' });
  }
  return null;
}

function transitionMatches(
  tracked: TrackedLocation | null,
  args: ResolveJumpInput,
): boolean {
  return tracked !== null
    && tracked.location.prevFresh
    && tracked.location.prevSolarSystemId === args.fromSolarSystemId
    && tracked.location.solarSystemId === args.toSolarSystemId
    && tracked.location.transitionObservedAt === args.transitionObservedAt;
}

async function endpointLapse(
  ctx: QueryCtx,
  args: ResolveJumpInput,
): Promise<StaleResult | null> {
  const origin = await findSystem(ctx, args.mapId, args.fromSolarSystemId);
  if (origin !== null) return isTombstoned(origin) ? stale('origin') : null;
  return await hasAwaitingReturn(ctx, args.mapId, args.fromSolarSystemId, args.toSolarSystemId)
    ? null
    : stale('origin');
}

function selectExistingPair(
  pairRows: readonly Doc<'mapConnections'>[],
): Doc<'mapConnections'> | null {
  const livePairs = pairRows.filter((row) => !isTombstoned(row));
  if (livePairs.length > 1) {
    throw new ConvexError({ code: 'DUPLICATE_LIVE_CONNECTION' });
  }
  return livePairs[0] ?? null;
}

// The location feed can record a crossing before its mass is authored.
// A report made after that transition already accounts for the ship.
function reportAfterCrossing(
  report: MassObservation | undefined,
  { transitionObservedAt, observedShipMassKg }: ResolveJumpInput,
): MassObservation | undefined {
  if (observedShipMassKg === null || report?.massState === null || report?.massObservedAt === undefined
    || report.massObservedAt < transitionObservedAt) return undefined;
  return {
    massState: report.massState,
    massObservedAt: report.massObservedAt,
    observedMassAtStateKg: report.observedMassAtStateKg === undefined
      ? undefined : report.observedMassAtStateKg + observedShipMassKg,
    massBaselineUpperKg: report.massBaselineUpperKg === undefined
      ? undefined : report.massBaselineUpperKg + observedShipMassKg,
    priorMassReports: report.priorMassReports?.map((prior) =>
      prior.observedAt !== undefined && prior.observedAt >= transitionObservedAt
        ? { ...prior, atKg: prior.atKg + observedShipMassKg }
        : prior,
    ),
  };
}

function crossingTimes(connection: Doc<'mapConnections'>, at: number) {
  // An older connection with travel but no clock has an unknown start.
  const first = connection.firstCrossingAt ?? (connection.observedMassKg === undefined ? at : undefined);
  return {
    firstCrossingAt: first === undefined ? undefined : Math.min(first, at),
    lastCrossingAt: Math.max(connection.lastCrossingAt ?? at, at),
  };
}

function pendingCrossing(
  resolution: Extract<Doc<'mapConnections'>['resolution'], { kind: 'awaiting-signature' }>,
  args: ResolveJumpInput,
) {
  // Travel is shared, but only the owner's outbound trips refresh their prompt.
  const outbound = args.characterId === resolution.characterId
    && args.toSolarSystemId === resolution.destinationSystemId
    && args.transitionObservedAt > (resolution.lastOutboundAt ?? -Infinity);
  const candidates = args.observedShipMassKg === null ? resolution.candidates : resolution.candidates.map((candidate) => {
    const massObservation = reportAfterCrossing(candidate.massObservation, args);
    return massObservation ? { ...candidate, massObservation } : candidate;
  });
  return {
    ...resolution,
    candidates,
    lastOutboundAt: outbound ? args.transitionObservedAt : resolution.lastOutboundAt,
  };
}

function crossedReport(report: MassObservation, total: number | undefined, args: ResolveJumpInput) {
  // An imported report can carry a counter from a different connection.
  const orphaned = total === undefined && (report.observedMassAtStateKg ?? 0) > 0;
  if (orphaned) {
    const reset = { observedMassAtStateKg: 0, massBaselineUpperKg: undefined, priorMassReports: undefined };
    return { ...reset, ...reportAfterCrossing({ ...report, ...reset }, args) };
  }
  const unknown = report.massState !== null && report.observedMassAtStateKg === undefined;
  const bound = unknown ? { massBaselineUpperKg: report.massBaselineUpperKg ?? total ?? 0 } : {};
  return { ...bound, ...reportAfterCrossing({ ...report, ...bound }, args) };
}

function crossedSignature(source: SignatureMass | undefined, total: number | undefined, args: ResolveJumpInput) {
  if (!source?.aligned || source.cleared) return source;
  return { ...source, aligned: { ...source.aligned, ...crossedReport(source.aligned, total, args) } };
}

function crossingMassPatch(connection: Doc<'mapConnections'>, args: ResolveJumpInput) {
  const { resolution, observedMassKg } = connection;
  const travel = {
    ...crossingTimes(connection, args.transitionObservedAt),
    massCheckpoints: massCheckpointsAfterCrossing(connection, args.transitionObservedAt, args.observedShipMassKg),
    observedMassKg: args.observedShipMassKg === null ? observedMassKg : (observedMassKg ?? 0) + args.observedShipMassKg,
  };
  if (resolution.kind === 'awaiting-signature') {
    return { ...travel, resolution: pendingCrossing(resolution, args) };
  }
  if (args.observedShipMassKg === null) return travel;
  const { linkedMass } = connection;
  const patch = { ...travel, ...crossedReport(connection, observedMassKg, args) };
  if (!linkedMass) return patch;
  const base = { ...linkedMass.base, ...crossedReport(linkedMass.base, observedMassKg, args) };
  const from = crossedSignature(linkedMass.from, observedMassKg, args);
  const to = crossedSignature(linkedMass.to, observedMassKg, args);
  return { ...patch, linkedMass: { base, from, to } };
}

async function convergeExistingPair(
  ctx: MutationCtx,
  connection: Doc<'mapConnections'>,
  args: ResolveJumpInput,
): Promise<TopologyResult> {
  const patch = {
    ...crossingMassPatch(connection, args),
    observationKey: connection.observationKey ?? args.observationKey,
  };
  await ctx.db.patch(connection._id, patch);
  return { outcome: 'converged', connection: { ...connection, ...patch } };
}

function validateCandidateDecision(
  candidates: readonly Doc<'mapConnections'>[],
  decision: JumpDecision,
): CandidateSelection | StaleResult {
  if (!sameIds(candidates.map((row) => row._id), decision.candidateIds)) {
    return stale('candidates');
  }
  if (decision.survivors.length > JUMP_CONNECTION_SCAN_CAP) {
    throw new ConvexError({ code: 'TOO_MANY_CANDIDATES' });
  }
  const survivorSet = new Set(decision.survivors);
  if (
    survivorSet.size !== decision.survivors.length
    || decision.survivors.some((id) => !decision.candidateIds.includes(id))
  ) {
    return stale('survivors');
  }
  if (decision.kind === 'insert') return { kind: 'insert' };
  if (!survivorSet.has(decision.candidateId)) return stale('selected-candidate');
  const candidate = candidates.find((row) => row._id === decision.candidateId);
  return candidate === undefined
    ? stale('candidate')
    : {
        kind: 'resolve',
        candidate,
        provenance: decision.provenance,
        survivors: decision.survivors,
      };
}

async function resolveCandidateTopology(
  ctx: MutationCtx,
  args: ResolveJumpInput,
  selection: Extract<CandidateSelection, { kind: 'resolve' }>,
): Promise<TopologyResult> {
  const { candidate } = selection;
  const own = ownSignatureMass(candidate, candidate.from.signatureId);
  const patch = {
    ...crossingMassPatch({ ...candidate, ...own }, args),
    toSystemId: args.toSolarSystemId,
    resolution: destinationResolution(selection.provenance),
    observationKey: candidate.observationKey ?? args.observationKey,
  };
  await ctx.db.patch(candidate._id, patch);
  return { outcome: 'authored', connection: { ...candidate, ...patch } };
}

async function awaitSignatureTopology(
  ctx: MutationCtx,
  args: ResolveJumpInput,
  selection: Extract<CandidateSelection, { kind: 'resolve' }>,
  candidates: readonly Doc<'mapConnections'>[],
): Promise<TopologyResult> {
  const connectionId = await ctx.db.insert('mapConnections', {
    ...blankHallway({
      mapId: args.mapId,
      fromSystemId: args.fromSolarSystemId,
      toSystemId: null,
    }),
    resolution: {
      kind: 'awaiting-signature',
      lastOutboundAt: args.transitionObservedAt,
      destinationSystemId: args.toSolarSystemId,
      candidates: candidates
        .filter((row) => selection.survivors.includes(row._id))
        .map((row) => ({
          connectionId: row._id,
          signatureId: row.from.signatureId,
          // Snapshot even pre-crossing reports before another prompt can link this row.
          massObservation: reportAfterCrossing(row, args) ?? copyMassObservation(row),
        })),
      characterId: args.characterId,
    },
    ...initialTravel(args),
  });
  const connection = await ctx.db.get(connectionId);
  if (connection === null) {
    throw new ConvexError({ code: 'INSERTED_CONNECTION_MISSING' });
  }
  return { outcome: 'authored', connection };
}

async function insertJumpTopology(
  ctx: MutationCtx,
  args: ResolveJumpInput,
): Promise<TopologyResult> {
  const connectionId = await ctx.db.insert('mapConnections', {
    ...blankHallway({
      mapId: args.mapId,
      fromSystemId: args.fromSolarSystemId,
      toSystemId: args.toSolarSystemId,
    }),
    ...initialTravel(args),
  });
  const connection = await ctx.db.get(connectionId);
  if (connection === null) {
    throw new ConvexError({ code: 'INSERTED_CONNECTION_MISSING' });
  }
  return { outcome: 'authored', connection };
}

async function supersedeDyingPairConnections(
  ctx: MutationCtx,
  pairRows: readonly Doc<'mapConnections'>[],
  liveId: Id<'mapConnections'>,
  now: number,
): Promise<void> {
  for (const row of pairRows) {
    if (row._id === liveId) continue;
    if (chainTombstoneState(row, now) !== 'dying') continue;
    await setRemovedPurgeAfter(ctx, row, now);
  }
}

export async function supersedeDyingPairsForEndpoints(
  ctx: MutationCtx,
  mapId: string,
  fromSystemId: number,
  toSystemId: number,
  liveId: Id<'mapConnections'>,
  now: number,
): Promise<void> {
  const { pairRows } = await readPairRows(ctx, mapId, fromSystemId, toSystemId);
  await supersedeDyingPairConnections(ctx, pairRows, liveId, now);
}

async function authorNewTopology(
  ctx: MutationCtx,
  args: ResolveJumpInput,
  pairRows: readonly Doc<'mapConnections'>[],
  forward: readonly Doc<'mapConnections'>[],
  now: number,
): Promise<TopologyResult | StaleResult> {
  const candidates = unresolvedCandidatesOf(forward);
  const selection = validateCandidateDecision(candidates, args.decision);
  if ('status' in selection) return selection;

  if (selection.kind === 'resolve' && selection.survivors.length > 1) {
    const authored = await awaitSignatureTopology(
      ctx,
      args,
      selection,
      candidates,
    );
    await supersedeDyingPairConnections(ctx, pairRows, authored.connection._id, now);
    return authored;
  }

  await upsertLiveDestination(ctx, args.mapId, args.toSolarSystemId);
  const authored = selection.kind === 'resolve'
    ? await resolveCandidateTopology(ctx, args, selection)
    : await insertJumpTopology(ctx, args);
  await supersedeDyingPairConnections(ctx, pairRows, authored.connection._id, now);
  return authored;
}

// The pair scans are complete or throw. The newly resolved connection is
// the only stub we linked since those scans, all in this same transaction.
function signatureStatus(
  connection: Doc<'mapConnections'>,
  forward: Doc<'mapConnections'>[],
  reverse: Doc<'mapConnections'>[],
) {
  if (connection.toSystemId === null) return {};
  const pending = (row: Doc<'mapConnections'>) =>
    row._id !== connection._id && unlinkedSignatureId(row) !== null;
  return forward.some(pending) || reverse.some(pending) ? {} : { noPendingSignatures: true as const };
}

export const resolveJumpAuthoring = internalMutation({
  args: {
    userId: v.string(),
    mapId: v.string(),
    characterId: v.number(),
    fromSolarSystemId: v.number(),
    toSolarSystemId: v.number(),
    transitionObservedAt: v.number(),
    observedShipMassKg: v.union(v.number(), v.null()),
    observationKey: v.string(),
    decision: jumpDecisionValidator,
    includeSignatureStatus: v.optional(v.literal(true)),
  },
  handler: async (ctx, args) => {
    await requireMapAccessForUser(ctx, args.mapId, args.userId, 'edit');
    const validated = validateJumpInput(args);
    if (validated !== null) return validated;
    const stamp = await findJumpStamp(ctx, args.mapId, args.characterId);
    if (
      stamp !== null
      && stamp.lastProcessedTransitionAt >= args.transitionObservedAt
    ) {
      return { status: 'converged' as const, reason: 'processed' as const };
    }

    const tracked = await readTrackedLocation(ctx, args.mapId, args.characterId);
    if (!transitionMatches(tracked, args)) return stale('transition');
    const lapse = await endpointLapse(ctx, args);
    if (lapse !== null) return lapse;

    const { pairRows, forward, reverse } = await readPairRows(
      ctx,
      args.mapId,
      args.fromSolarSystemId,
      args.toSolarSystemId,
    );
    const existingPair = selectExistingPair(pairRows);
    const now = Date.now();
    const topology = existingPair === null
      ? await authorNewTopology(
          ctx,
          args,
          pairRows,
          forward,
          now,
        )
      : await convergeExistingPair(ctx, existingPair, args);
    if ('status' in topology) return topology;

    await advanceJumpStamp(
      ctx,
      args.mapId,
      args.characterId,
      args.transitionObservedAt,
      stamp,
    );
    const emission: EmissionFacts = emissionFacts(topology.connection);
    return {
      status: topology.outcome,
      ...(args.includeSignatureStatus ? signatureStatus(topology.connection, forward, reverse) : {}),
      emission,
    };
  },
});
