import { ConvexError, v } from 'convex/values';
import { isTombstoned } from '@/data/maps/chain-contract';
import { isPositiveSafeInteger } from '@/lib/id-schemas';
import { internalMutation, type MutationCtx } from './_generated/server';
import { uniqueByUserCharacter } from './lib/indexedQuery';
import { deleteCharacterCache } from './lib/locationCaches';
import { clearCoverageForUser, findCoverage } from './lib/locationCoverage';
import { findSystem, requireSystemId } from './lib/mapSystemLookup';
import { readMapTracking, requireMapTrackingSpace } from './lib/mapTrackingCapacity';
import { ensureLocationSync } from './lib/locationSchedule';
import { characterTrackable, tryMapAccessForUser } from './lib/mapAccess';

function requireTrackedFixtureIdentity(
  userId: string,
  characterId: number,
  transitionObservedAt: number,
): void {
  if (userId.trim().length === 0) {
    throw new ConvexError({
      code: 'INVALID_FIXTURE_USER',
      detail: 'A tracked-location fixture needs a non-empty user id.',
    });
  }
  if (!isPositiveSafeInteger(characterId)) {
    throw new ConvexError({
      code: 'INVALID_CHARACTER_ID',
      detail: 'A tracked-location fixture needs a positive safe character id.',
    });
  }
  if (!Number.isFinite(transitionObservedAt) || transitionObservedAt <= 0) {
    throw new ConvexError({
      code: 'INVALID_TRANSITION_TIME',
      detail: 'A tracked-location fixture needs a positive finite transition time.',
    });
  }
}

async function stampSubjectFreshness(
  ctx: MutationCtx,
  userId: string,
  characterId: number,
  lastFinishedAt: number,
): Promise<void> {
  const state = await ensureLocationSync(ctx, userId);
  const covered = state.coveredCharacterIds;
  await ctx.db.patch('locationSync', state._id, {
    lastFinishedAt,
    coveredCharacterIds: covered.includes(characterId) ? covered : [...covered, characterId],
  });
  await stampCoverage(ctx, userId, characterId);
}

async function stampCoverage(
  ctx: MutationCtx,
  userId: string,
  characterId: number,
): Promise<void> {
  const held = await findCoverage(ctx, userId, characterId);
  if (held === null) {
    await ctx.db.insert('characterLocationCovered', { userId, characterId });
  }
}

async function loadTrackedPair(
  ctx: MutationCtx,
  mapId: string,
  userId: string,
  characterId: number,
) {
  const [location, tracking] = await Promise.all([
    uniqueByUserCharacter(ctx, 'characterLocation', userId, characterId),
    ctx.db
      .query('mapTracking')
      .withIndex('by_user_character', (q) =>
        q.eq('userId', userId).eq('characterId', characterId),
      )
      .filter((q) => q.eq(q.field('mapId'), mapId))
      .unique(),
  ]);
  return { location, tracking };
}

/** Seeding may run without a claim; a claim that lists characters must include this one. */
async function requireFixtureCharacterTrackable(
  ctx: MutationCtx,
  mapId: string,
  userId: string,
  characterId: number,
): Promise<void> {
  const principal = await tryMapAccessForUser(ctx, mapId, userId, 'view');
  if (principal !== null && !characterTrackable(principal, characterId)) {
    throw new ConvexError({
      code: 'CHARACTER_NOT_ELIGIBLE',
      detail: 'This character is not on the map\'s access list.',
    });
  }
}

export const clearTrackedCoverage = internalMutation({
  args: {
    userId: v.string(),
    characterId: v.optional(v.number()),
  },
  handler: async (ctx, { userId, characterId }) => {
    if (characterId === undefined) {
      await clearCoverageForUser(ctx, userId);
      return;
    }
    const held = await findCoverage(ctx, userId, characterId);
    if (held !== null) await ctx.db.delete(held._id);
  },
});

const trackedLocationFixtureResult = v.object({
  trackingId: v.id('mapTracking'),
  locationId: v.id('characterLocation'),
  fromSolarSystemId: v.union(v.number(), v.null()),
  toSolarSystemId: v.number(),
  transitionObservedAt: v.number(),
});

export const seedTrackedLocationFixture = internalMutation({
  args: {
    mapId: v.string(),
    userId: v.string(),
    characterId: v.number(),
    solarSystemId: v.number(),
    shipTypeId: v.union(v.number(), v.null()),
    transitionObservedAt: v.number(),
    feedFreshAt: v.optional(v.number()),
  },
  returns: trackedLocationFixtureResult,
  handler: async (ctx, args) => {
    requireSystemId(args.solarSystemId);
    requireTrackedFixtureIdentity(
      args.userId,
      args.characterId,
      args.transitionObservedAt,
    );

    const system = await findSystem(ctx, args.mapId, args.solarSystemId);
    if (system === null) {
      await ctx.db.insert('mapSystems', {
        mapId: args.mapId,
        systemId: args.solarSystemId,
      });
    } else if (isTombstoned(system)) {
      throw new ConvexError({
        code: 'FIXTURE_ORIGIN_TOMBSTONED',
        detail: `System ${args.solarSystemId} is tombstoned on map ${args.mapId}.`,
      });
    }

    const { location, tracking } = await loadTrackedPair(
      ctx,
      args.mapId,
      args.userId,
      args.characterId,
    );
    if (tracking === null) {
      await requireFixtureCharacterTrackable(ctx, args.mapId, args.userId, args.characterId);
      requireMapTrackingSpace((await readMapTracking(ctx, args.mapId)).length);
    }
    const trackingId = tracking?._id ?? await ctx.db.insert('mapTracking', {
      mapId: args.mapId,
      userId: args.userId,
      characterId: args.characterId,
    });
    const source = {
      userId: args.userId,
      characterId: args.characterId,
      solarSystemId: args.solarSystemId,
      stationId: null,
      structureId: null,
      shipTypeId: args.shipTypeId,
      prevSolarSystemId: null,
      prevFresh: false,
      transitionObservedAt: args.transitionObservedAt,
      observedAt: args.transitionObservedAt,
      etagLocation: undefined,
      etagShip: undefined,
    };
    const locationId = location?._id
      ?? await ctx.db.insert('characterLocation', source);
    if (location !== null) {
      await ctx.db.patch('characterLocation', location._id, source);
    }
    await deleteCharacterCache(ctx, 'characterLocationEtags', args.userId, args.characterId);
    await stampSubjectFreshness(
      ctx,
      args.userId,
      args.characterId,
      args.feedFreshAt ?? args.transitionObservedAt,
    );

    return {
      trackingId,
      locationId,
      fromSolarSystemId: null,
      toSolarSystemId: args.solarSystemId,
      transitionObservedAt: args.transitionObservedAt,
    };
  },
});

export const advanceTrackedLocationFixture = internalMutation({
  args: {
    mapId: v.string(),
    userId: v.string(),
    characterId: v.number(),
    fromSolarSystemId: v.number(),
    toSolarSystemId: v.number(),
    prevFresh: v.boolean(),
    transitionObservedAt: v.number(),
    feedFreshAt: v.optional(v.number()),
  },
  returns: trackedLocationFixtureResult,
  handler: async (ctx, args) => {
    requireSystemId(args.fromSolarSystemId);
    requireSystemId(args.toSolarSystemId);
    requireTrackedFixtureIdentity(
      args.userId,
      args.characterId,
      args.transitionObservedAt,
    );

    const { location, tracking } = await loadTrackedPair(
      ctx,
      args.mapId,
      args.userId,
      args.characterId,
    );
    if (location === null) {
      throw new ConvexError({
        code: 'FIXTURE_LOCATION_MISSING',
        detail: `Character ${args.characterId} has no seeded location.`,
      });
    }
    if (location.solarSystemId !== args.fromSolarSystemId) {
      throw new ConvexError({
        code: 'FIXTURE_LOCATION_STALE',
        detail: `Character ${args.characterId} is not in ${args.fromSolarSystemId}.`,
      });
    }
    if (tracking === null) {
      throw new ConvexError({
        code: 'FIXTURE_TRACKING_MISSING',
        detail: `Character ${args.characterId} has no seeded tracking row.`,
      });
    }

    await ctx.db.patch('characterLocation', location._id, {
      solarSystemId: args.toSolarSystemId,
      stationId: null,
      structureId: null,
      prevSolarSystemId: args.fromSolarSystemId,
      prevFresh: args.prevFresh,
      transitionObservedAt: args.transitionObservedAt,
      observedAt: args.transitionObservedAt,
      etagLocation: undefined,
      etagShip: undefined,
    });
    await deleteCharacterCache(ctx, 'characterLocationEtags', args.userId, args.characterId);
    await stampSubjectFreshness(
      ctx,
      args.userId,
      args.characterId,
      args.feedFreshAt ?? args.transitionObservedAt,
    );

    return {
      trackingId: tracking._id,
      locationId: location._id,
      fromSolarSystemId: args.fromSolarSystemId,
      toSolarSystemId: args.toSolarSystemId,
      transitionObservedAt: args.transitionObservedAt,
    };
  },
});
