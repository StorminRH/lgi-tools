import { ConvexError, v } from 'convex/values';
import { copyMassObservation, type MassObservation } from '@/data/eve-data/wormhole-contract';
import {
  blankDoor,
  destinationProvenanceOf,
  destinationResolution,
} from '@/data/maps/connection-hallway';
import { detachSignatureMass, linkSignatureMass, ownSignatureMass } from '@/data/maps/connection-mass';
import { isTombstoned } from '@/data/maps/chain-contract';
import type { Doc } from './_generated/dataModel';
import { internalMutation, type MutationCtx } from './_generated/server';
import { requireMapAccessForUser } from './lib/mapAccess';
import { connectionTravel, matchesJumpCandidate, requireLiveConnectionOnMap } from './lib/mapConnectionLookup';
import { emissionFacts, readConnectionsFrom, type EmissionFacts } from './mapJumpReads';
import { upsertLiveDestination } from './mapAuthoringHome';
import { supersedeDyingPairsForEndpoints } from './mapJumpAuthoring';
import { requireLiveSystem } from './lib/mapSystemLookup';

export const confirmJumpIdentity = internalMutation({
  args: {
    userId: v.string(),
    mapId: v.string(),
    connectionId: v.id('mapConnections'),
  },
  handler: async (ctx, { userId, mapId, connectionId }) => {
    await requireMapAccessForUser(ctx, mapId, userId, 'edit');
    const connection = await requireLiveConnectionOnMap(ctx, mapId, connectionId);
    if (connection.toSystemId === null) {
      throw new ConvexError({ code: 'UNRESOLVED_CONNECTION' });
    }
    const provenance = destinationProvenanceOf(connection.resolution);
    if (provenance !== 'assumed' && provenance !== 'confirmed') {
      throw new ConvexError({ code: 'INVALID_CONFIRMATION' });
    }
    const confirmed = destinationResolution('confirmed');
    if (
      connection.resolution.kind !== 'destination'
      || connection.resolution.provenance !== 'confirmed'
    ) {
      await ctx.db.patch(connectionId, { resolution: confirmed });
    }
    const facts: EmissionFacts = emissionFacts({
      ...connection,
      resolution: confirmed,
    });
    return facts;
  },
});

function currentReport(target: MassObservation, total: number | undefined, report?: MassObservation): Partial<MassObservation> {
  if ((report?.observedMassAtStateKg ?? report?.massBaselineUpperKg ?? 0) > (total ?? 0)) return {};
  if (!report || report.massState !== target.massState || report.massObservedAt !== target.massObservedAt) {
    return {};
  }
  return {
    observedMassAtStateKg: report.observedMassAtStateKg,
    priorMassReports: report.priorMassReports,
    massBaselineUpperKg: report.massBaselineUpperKg,
  };
}

function restoredReport(source: Doc<'mapConnections'>, target: Doc<'mapConnections'>) {
  // The previous counter only applies if we undo the same assignment.
  const previous = target.resolution.kind === 'open' ? target.resolution.previousAssignment : undefined;
  if (!source.travelId || previous?.travelId !== source.travelId || previous.destinationSystemId !== source.toSystemId) return {};
  return currentReport(target, source.observedMassKg, previous.report);
}

async function answerAwaitingSignature(
  ctx: MutationCtx,
  source: Doc<'mapConnections'>,
  target: Doc<'mapConnections'>,
): Promise<EmissionFacts> {
  if (source.resolution.kind !== 'awaiting-signature') {
    throw new ConvexError({ code: 'INVALID_REASSOCIATION' });
  }
  const { destinationSystemId, candidates } = source.resolution;
  const offered = candidates.find((candidate) => matchesJumpCandidate(candidate, target));
  if (offered === undefined) throw new ConvexError({ code: 'INVALID_SIGNATURE_CHOICE' });
  await requireLiveSystem(ctx, source.mapId, source.fromSystemId, { code: 'UNKNOWN_ORIGIN' });
  const [forward, reverse] = await Promise.all([
    readConnectionsFrom(ctx, source.mapId, source.fromSystemId, 'pair'),
    readConnectionsFrom(ctx, source.mapId, destinationSystemId, 'pair'),
  ]);
  if ([...forward, ...reverse].some((row) =>
    !isTombstoned(row)
    && ((row.fromSystemId === source.fromSystemId && row.toSystemId === destinationSystemId)
      || (row.fromSystemId === destinationSystemId && row.toSystemId === source.fromSystemId)),
  )) {
    throw new ConvexError({ code: 'DESTINATION_ALREADY_CONNECTED' });
  }
  await upsertLiveDestination(ctx, source.mapId, destinationSystemId);
  const report = currentReport(target, source.observedMassKg, offered.massObservation);
  const moved = {
    ...report,
    ...ownSignatureMass(target, target.from.signatureId, report),
    toSystemId: destinationSystemId,
    resolution: destinationResolution('human'),
    ...connectionTravel(source),
    observationKey: target.observationKey ?? source.observationKey,
  };
  await ctx.db.patch(target._id, moved);
  await ctx.db.delete(source._id);
  await supersedeDyingPairsForEndpoints(
    ctx,
    source.mapId,
    source.fromSystemId,
    destinationSystemId,
    target._id,
    Date.now(),
  );
  return emissionFacts({ ...target, ...moved });
}

function moveReturnMass(source: Doc<'mapConnections'>, target: Doc<'mapConnections'>) {
  const signatureId = source.to.signatureId;
  const detached = signatureId && detachSignatureMass(source, 'to', signatureId);
  if (!detached) return { report: copyMassObservation(source) };
  const moved = linkSignatureMass(target, detached.stub, 'to', signatureId, source.linkedMass?.to?.aligned);
  return { report: copyMassObservation(detached.connection), moved };
}

function validateReassignment(source: Doc<'mapConnections'>, target: Doc<'mapConnections'>) {
  if (
    (source.toSystemId === null && source.resolution.kind !== 'awaiting-signature')
    || target.toSystemId !== null
    || target.resolution.kind === 'awaiting-signature'
  ) {
    throw new ConvexError({ code: 'INVALID_REASSOCIATION' });
  }
  if (source.fromSystemId !== target.fromSystemId) {
    throw new ConvexError({ code: 'DIFFERENT_ORIGIN' });
  }
  // Setting a mass state before the first crossing records a zero baseline.
  if (
    target.observedMassKg !== undefined
    || (target.observedMassAtStateKg ?? 0) !== 0
  ) {
    throw new ConvexError({ code: 'TARGET_HAS_JUMP_FACTS' });
  }
}

export const reassociateJumpDestination = internalMutation({
  args: {
    userId: v.string(),
    mapId: v.string(),
    connectionId: v.id('mapConnections'),
    targetConnectionId: v.id('mapConnections'),
  },
  handler: async (
    ctx,
    { userId, mapId, connectionId, targetConnectionId },
  ) => {
    await requireMapAccessForUser(ctx, mapId, userId, 'edit');
    if (connectionId === targetConnectionId) {
      throw new ConvexError({ code: 'SAME_CONNECTION' });
    }
    const source = await requireLiveConnectionOnMap(ctx, mapId, connectionId);
    const target = await requireLiveConnectionOnMap(ctx, mapId, targetConnectionId);
    validateReassignment(source, target);
    if (source.resolution.kind === 'awaiting-signature') {
      return await answerAwaitingSignature(ctx, source, target);
    }

    // The same travel can move through several signatures before an undo.
    const travelId = source.travelId ?? crypto.randomUUID();
    const movedTo = {
      ...target.to,
      signatureId: source.to.signatureId,
      leadsTo: source.to.leadsTo,
    };
    const clearedTo = {
      ...blankDoor(),
      typeCode: source.to.typeCode,
    };
    const restoredMass = restoredReport(source, target);
    const restored = {
      ...restoredMass,
      ...ownSignatureMass(target, target.from.signatureId, restoredMass),
      ...connectionTravel(source),
    };
    const { report, moved: returnMass } = moveReturnMass(source, { ...target, ...restored });
    const moved = {
      ...restored,
      ...returnMass,
      toSystemId: source.toSystemId,
      to: movedTo,
      resolution: destinationResolution('human'),
      travelId,
      observationKey: target.observationKey ?? source.observationKey,
    };
    await ctx.db.patch(target._id, moved);
    await ctx.db.patch(source._id, {
      toSystemId: null,
      to: clearedTo,
      resolution: {
        kind: 'open',
        previousAssignment: report && source.toSystemId !== null
          ? { destinationSystemId: source.toSystemId, travelId, report }
          : undefined,
      },
      observedMassKg: undefined,
      travelId: undefined,
      massCheckpoints: undefined,
      firstCrossingAt: undefined,
      lastCrossingAt: undefined,
      linkedMass: undefined,
      massState: report?.massState ?? null,
      massObservedAt: report?.massObservedAt,
      massBaselineUpperKg: undefined,
      observedMassAtStateKg: report ? 0 : undefined,
      priorMassReports: undefined,
      observationKey: target.observationKey === undefined ? undefined : source.observationKey,
    });
    const facts: EmissionFacts = emissionFacts({ ...target, ...moved });
    return facts;
  },
});
