import { v } from 'convex/values';
import { internalQuery } from './_generated/server';
import type { Doc } from './_generated/dataModel';
import { uniqueByUserCharacter } from './lib/indexedQuery';

/**
 * Everything one location run reads before calling ESI, in one query. It only
 * excludes per-run scheduling and presence rows. Reads are restricted to
 * currently tracked characters, so leftover state neither costs reads nor
 * invalidates this cache. Probe or location changes still invalidate it.
 */
export const syncInputs = internalQuery({
  args: { userId: v.string() },
  returns: v.object({
    trackedIds: v.array(v.number()),
    locations: v.array(v.object({ characterId: v.number(), solarSystemId: v.number(),
      etagLocation: v.union(v.string(), v.null()), etagShip: v.union(v.string(), v.null()) })),
    online: v.array(v.object({ characterId: v.number(), online: v.boolean(),
      etagOnline: v.union(v.string(), v.null()), onlineExpiresAt: v.number() })),
    leases: v.array(v.object({ characterId: v.number(), accessToken: v.string(), expiresAt: v.number() })),
  }),
  handler: async (ctx, { userId }) => {
    const trackedIds: number[] = [];
    while (true) {
      const previous = trackedIds.at(-1);
      // Seek past this pilot's memberships instead of reading each map copy.
      const tracking = await ctx.db.query('mapTracking')
        .withIndex('by_user_character', (q) => {
          const user = q.eq('userId', userId);
          return previous === undefined ? user : user.gt('characterId', previous);
        })
        .first();
      if (tracking === null) break;
      trackedIds.push(tracking.characterId);
    }
    if (trackedIds.length === 0) {
      return { trackedIds, locations: [], online: [], leases: [] };
    }
    // One read set per pilot, all in flight together; trackedIds order is kept.
    const perPilot = await Promise.all(trackedIds.map((characterId) => Promise.all([
      uniqueByUserCharacter(ctx, 'characterLocation', userId, characterId),
      uniqueByUserCharacter(ctx, 'characterLocationOnline', userId, characterId),
      uniqueByUserCharacter(ctx, 'characterLocationAccess', userId, characterId),
      uniqueByUserCharacter(ctx, 'characterLocationEtags', userId, characterId),
    ])));
    const locations = [];
    const online: Doc<'characterLocationOnline'>[] = [];
    const leases: Doc<'characterLocationAccess'>[] = [];
    for (const [location, probe, lease, metadata] of perPilot) {
      if (location !== null) {
        // A null validator in the new row deliberately clears the legacy one.
        const validators = metadata ?? location;
        locations.push({
          characterId: location.characterId,
          solarSystemId: location.solarSystemId,
          etagLocation: validators.etagLocation ?? null,
          etagShip: validators.etagShip ?? null,
        });
      }
      if (probe !== null) online.push(probe);
      if (lease !== null) leases.push(lease);
    }
    return {
      trackedIds,
      locations,
      online: online.map((doc) => ({
        characterId: doc.characterId,
        online: doc.online,
        etagOnline: doc.etagOnline,
        onlineExpiresAt: doc.onlineExpiresAt,
      })),
      leases: leases.map((row) => ({
        characterId: row.characterId,
        accessToken: row.accessToken,
        expiresAt: row.expiresAt,
      })),
    };
  },
});
