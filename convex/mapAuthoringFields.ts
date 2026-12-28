import { ConvexError, v } from 'convex/values';
import type { SignatureMass } from '@/data/maps/connection-mass';
import { doorDestination } from '@/data/maps/connection-door-destinations';
import { connectionTypePatch, sameDoorTyping } from '@/data/maps/connection-door-types';
import {
  typeSetterSemanticWrite,
  type SemanticWrite,
} from '@/data/maps/semantic-write';
import {
  clearPendingResolution,
  connectionLifetimeFrom,
  hallwayDoor,
  leadsToEquals,
  leadsToFromHint,
  leadsToFromSystem,
  lifetimeDeathWindow,
  lifetimeObservedAt,
  lifetimeStage,
  replaceDoor,
  type ConnectionDoorSide,
} from '@/data/maps/connection-hallway';
import {
  deathWindowFrom,
  intersectOrReset,
  type ConnectionDeathWindow,
} from '@/data/maps/connection-lifetime';
import {
  isWormholeTypeCode,
  massObservationPatch,
  type ConnectionMassState,
  type WormholeDestinationHint,
  type WormholeSizeClass,
} from '@/data/eve-data/wormhole-contract';
import type { Doc, Id } from './_generated/dataModel';
import { mutation, type MutationCtx } from './_generated/server';
import { requireMapAccess } from './lib/mapAccess';
import {
  readPendingJumps,
  matchesJumpCandidate,
  requireLiveConnectionOnMap,
} from './lib/mapConnectionLookup';
import { claimStaticPlaceholder, writeDoorTypeAndClaim } from './lib/mapStaticClaim';
import {
  connectionDoorSideValidator,
  destinationHintValidator,
  lifeStageValidator,
  massStateValidator,
  optionalTimestampValidator,
  shipSizeValidator,
  validateDeathWindowInput,
  wormholeTypeCodeValidator,
  type WormholeLifeStage,
} from './lib/mapEntityContracts';
import { requireSystemId } from './lib/mapSystemLookup';

async function requireLiveConnection(
  ctx: MutationCtx,
  mapId: string,
  connectionId: Id<'mapConnections'>,
): Promise<Doc<'mapConnections'>> {
  await requireMapAccess(ctx, mapId, 'edit');
  const connection = await requireLiveConnectionOnMap(ctx, mapId, connectionId);
  if (connection.resolution.kind === 'awaiting-signature') {
    throw new ConvexError({ code: 'UNANSWERED_JUMP' });
  }
  return connection;
}

async function writeDoorLeadsTo(
  ctx: MutationCtx,
  connection: Doc<'mapConnections'>,
  side: ConnectionDoorSide,
  leadsTo: Doc<'mapConnections'>['from']['leadsTo'],
): Promise<{ changed: boolean }> {
  const door = hallwayDoor(connection, side);
  if (leadsToEquals(door.leadsTo, leadsTo)) return { changed: false };
  await ctx.db.patch(connection._id, replaceDoor(connection, side, { ...door, leadsTo }));
  return { changed: true };
}

interface DeathWindowArgs {
  readonly deathEarliestAt?: number | null;
  readonly deathLatestAt?: number | null;
}

function storedDeathWindow(
  connection: Doc<'mapConnections'>,
): ConnectionDeathWindow | null {
  return lifetimeDeathWindow(connection.lifetime);
}

function resolveDeathWindow(
  connection: Doc<'mapConnections'>,
  proposal: DeathWindowArgs,
): ConnectionDeathWindow | null {
  const hasEarliest = proposal.deathEarliestAt !== undefined;
  const hasLatest = proposal.deathLatestAt !== undefined;
  if (!hasEarliest && !hasLatest) return storedDeathWindow(connection);
  if (hasEarliest !== hasLatest) {
    validateDeathWindowInput({
      deathEarliestAt: proposal.deathEarliestAt,
      deathLatestAt: proposal.deathLatestAt,
    });
    throw new ConvexError({
      code: 'INVALID_DEATH_WINDOW',
      detail: 'Death-window timestamps must both be supplied.',
    });
  }

  validateDeathWindowInput(proposal);
  const proposed = deathWindowFrom(proposal.deathEarliestAt, proposal.deathLatestAt);
  return proposed === null
    ? null
    : intersectOrReset(storedDeathWindow(connection), proposed);
}

function sameDeathWindow(
  connection: Doc<'mapConnections'>,
  window: ConnectionDeathWindow | null,
): boolean {
  const current = storedDeathWindow(connection);
  if (current === null && window === null) return true;
  if (current === null || window === null) return false;
  return current.earliestAt === window.earliestAt
    && current.latestAt === window.latestAt;
}

async function applyConnectionWormholeType(
  ctx: MutationCtx,
  input: {
    readonly mapId: string;
    readonly connectionId: Id<'mapConnections'>;
    readonly value: string | null;
    readonly side?: ConnectionDoorSide;
    readonly deathEarliestAt?: number | null;
    readonly deathLatestAt?: number | null;
  },
): Promise<SemanticWrite> {
  const connection = await requireLiveConnection(
    ctx,
    input.mapId,
    input.connectionId,
  );
  if (input.value !== null && !isWormholeTypeCode(input.value)) {
    throw new ConvexError({
      code: 'INVALID_WORMHOLE_CODE',
      detail: `Unknown wormhole code "${input.value}".`,
    });
  }
  const window = resolveDeathWindow(connection, {
    deathEarliestAt: input.deathEarliestAt,
    deathLatestAt: input.deathLatestAt,
  });
  const door = input.side ?? 'from';
  const typePatch = connectionTypePatch(
    connection,
    door,
    input.value,
    input.value === null ? null : 'human',
  );
  const lifetime = connectionLifetimeFrom({
    lifeStage: lifetimeStage(connection.lifetime),
    observedAt: lifetimeObservedAt(connection.lifetime),
    death: window,
  });
  const resolution = clearPendingResolution(connection.resolution);
  if (
    sameDoorTyping(connection, typePatch)
    && connection.resolution.kind === resolution.kind
    && sameDeathWindow(connection, window)
  ) {
    const claimed = input.value !== null
      && (await claimStaticPlaceholder(ctx, connection._id, door)) === 'claimed';
    return typeSetterSemanticWrite({ changed: false, claimed });
  }
  const patch = { ...typePatch, resolution, lifetime };
  if (input.value === null) {
    await ctx.db.patch('mapConnections', input.connectionId, patch);
  } else {
    await writeDoorTypeAndClaim(ctx, connection, door, patch);
  }
  return typeSetterSemanticWrite({ changed: true, claimed: false });
}

async function applyConnectionDestinationHint(
  ctx: MutationCtx,
  input: {
    readonly mapId: string;
    readonly connectionId: Id<'mapConnections'>;
    readonly side: ConnectionDoorSide;
    readonly value: WormholeDestinationHint | null;
  },
): Promise<{ changed: boolean }> {
  const connection = await requireLiveConnection(
    ctx,
    input.mapId,
    input.connectionId,
  );
  return writeDoorLeadsTo(
    ctx,
    connection,
    input.side,
    leadsToFromHint(input.value),
  );
}

async function applyConnectionDestination(
  ctx: MutationCtx,
  input: {
    readonly mapId: string;
    readonly connectionId: Id<'mapConnections'>;
    readonly side: ConnectionDoorSide;
    readonly value: number | null;
  },
): Promise<{ changed: boolean }> {
  const connection = await requireLiveConnection(
    ctx,
    input.mapId,
    input.connectionId,
  );
  const here = input.side === 'from' ? connection.fromSystemId : connection.toSystemId;
  const derived = doorDestination(
    connection.fromSystemId,
    connection.toSystemId,
    input.side,
  );
  let nextSystem: number | null = null;
  if (input.value !== null) {
    requireSystemId(input.value);
    if (here !== null && input.value === here) {
      throw new ConvexError({
        code: 'SELF_LOOP',
        detail: 'A connection must join two distinct systems.',
      });
    }
    nextSystem = input.value === derived ? null : input.value;
  }
  return writeDoorLeadsTo(
    ctx,
    connection,
    input.side,
    leadsToFromSystem(nextSystem),
  );
}

async function applyConnectionShipSize(
  ctx: MutationCtx,
  mapId: string,
  connectionId: Id<'mapConnections'>,
  value: WormholeSizeClass | null,
): Promise<{ changed: boolean }> {
  const connection = await requireLiveConnection(ctx, mapId, connectionId);
  if (connection.shipSize === value) return { changed: false };
  await ctx.db.patch(connectionId, {
    shipSize: value satisfies WormholeSizeClass | null,
  });
  return { changed: true };
}

// Until a pilot picks a signature, its pending travel belongs to none of
// the choices. Record the observation against each possible jump separately.
async function observePendingTravel(
  ctx: MutationCtx,
  target: Doc<'mapConnections'>,
  value: ConnectionMassState | null,
  observedAt: number,
): Promise<boolean> {
  const rows = await readPendingJumps(ctx, target.mapId, target.fromSystemId);
  let changed = false;
  for (const row of rows) {
    if (row.resolution.kind !== 'awaiting-signature') continue;
    const { candidates } = row.resolution;
    const choice = candidates.find((candidate) => matchesJumpCandidate(candidate, target));
    if (choice === undefined) continue;
    // A linked target's odometer belongs to a different jump.
    const previous = choice.massObservation ?? (target.toSystemId === null ? target : { massState: null });
    const massObservation = massObservationPatch(previous, value, row.observedMassKg, observedAt);
    if (massObservation === null) continue;
    await ctx.db.patch(row._id, {
      resolution: {
        ...row.resolution,
        candidates: candidates.map((item) => item === choice ? { ...item, massObservation } : item),
      },
    });
    changed = true;
  }
  return changed;
}

function updateLinkedMass(connection: Doc<'mapConnections'>, value: ConnectionMassState | null, at: number) {
  const sources = connection.linkedMass;
  if (!sources) return {};
  const base = massObservationPatch(sources.base, value, connection.observedMassKg, at) ?? sources.base;
  if (value !== null) return { linkedMass: { ...sources, base } };
  // A clear must survive later corrections on either side.
  const cleared = (source?: SignatureMass) => source && { ...source, cleared: true };
  return {
    linkedMass: {
      base,
      from: cleared(sources.from),
      to: cleared(sources.to),
    },
  };
}

async function applyConnectionMassState(
  ctx: MutationCtx,
  mapId: string,
  connectionId: Id<'mapConnections'>,
  value: ConnectionMassState | null,
): Promise<{ changed: boolean }> {
  const connection = await requireLiveConnection(ctx, mapId, connectionId);
  // Other prompts can still offer this signature while a provisional link is corrected.
  const observedAt = Date.now();
  const pendingChanged = await observePendingTravel(ctx, connection, value, observedAt);
  const patch = massObservationPatch(connection, value, connection.observedMassKg, observedAt);
  if (patch !== null) {
    const open = connection.resolution.kind === 'open';
    await ctx.db.patch(connectionId, {
      ...patch,
      ...updateLinkedMass(connection, value, observedAt),
      ...(open ? { resolution: { kind: 'open' as const } } : {}),
    });
  }
  return { changed: pendingChanged || patch !== null };
}

async function applyConnectionLifeStage(
  ctx: MutationCtx,
  input: {
    readonly mapId: string;
    readonly connectionId: Id<'mapConnections'>;
    readonly value: WormholeLifeStage | null;
    readonly deathEarliestAt?: number | null;
    readonly deathLatestAt?: number | null;
  },
): Promise<{ changed: boolean }> {
  const connection = await requireLiveConnection(
    ctx,
    input.mapId,
    input.connectionId,
  );
  const window = resolveDeathWindow(connection, {
    deathEarliestAt: input.deathEarliestAt,
    deathLatestAt: input.deathLatestAt,
  });
  const lifetime = connectionLifetimeFrom({
    lifeStage: input.value,
    observedAt: Date.now(),
    death: window,
  });
  if (
    lifetimeStage(connection.lifetime) === input.value
    && sameDeathWindow(connection, window)
  ) {
    return { changed: false as const };
  }
  await ctx.db.patch(input.connectionId, { lifetime });
  return { changed: true as const };
}

const semanticWriteValidator = v.union(
  v.object({ kind: v.literal('idle') }),
  v.object({ kind: v.literal('mutated') }),
  v.object({ kind: v.literal('claimed') }),
);

export const setConnectionWormholeType = mutation({
  args: {
    mapId: v.string(),
    connectionId: v.id('mapConnections'),
    value: wormholeTypeCodeValidator,
    side: v.optional(connectionDoorSideValidator),
    deathEarliestAt: optionalTimestampValidator,
    deathLatestAt: optionalTimestampValidator,
  },
  returns: semanticWriteValidator,
  handler: (ctx, args) => applyConnectionWormholeType(ctx, args),
});

export const setConnectionDestinationHint = mutation({
  args: {
    mapId: v.string(),
    connectionId: v.id('mapConnections'),
    side: connectionDoorSideValidator,
    value: v.union(destinationHintValidator, v.null()),
  },
  handler: (ctx, args) => applyConnectionDestinationHint(ctx, args),
});

export const setConnectionDestination = mutation({
  args: {
    mapId: v.string(),
    connectionId: v.id('mapConnections'),
    side: connectionDoorSideValidator,
    value: v.union(v.number(), v.null()),
  },
  handler: (ctx, args) => applyConnectionDestination(ctx, args),
});

export const setConnectionShipSize = mutation({
  args: {
    mapId: v.string(),
    connectionId: v.id('mapConnections'),
    value: shipSizeValidator,
  },
  handler: (ctx, { mapId, connectionId, value }) =>
    applyConnectionShipSize(ctx, mapId, connectionId, value),
});

export const setConnectionMassState = mutation({
  args: {
    mapId: v.string(),
    connectionId: v.id('mapConnections'),
    value: massStateValidator,
  },
  handler: (ctx, { mapId, connectionId, value }) =>
    applyConnectionMassState(ctx, mapId, connectionId, value),
});

export const setConnectionLifeStage = mutation({
  args: {
    mapId: v.string(),
    connectionId: v.id('mapConnections'),
    value: lifeStageValidator,
    deathEarliestAt: optionalTimestampValidator,
    deathLatestAt: optionalTimestampValidator,
  },
  handler: (ctx, args) => applyConnectionLifeStage(ctx, args),
});
