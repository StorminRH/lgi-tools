// @vitest-environment edge-runtime
import { convexTest, type TestConvex } from 'convex-test';
import { getFunctionName, type FunctionReference } from 'convex/server';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { silenceConsolePrefixes } from '@/lib/__tests__/console-tags';
import { conflictFailure } from '@/lib/failure';
import { computeChainBoundary, LOCATION_CADENCE_FLOOR_MS } from '@/lib/sync-engine';
import { problemBody, serializeProblem } from '@/lib/problem';
import { __resetEsiGateForTests, __setScoreboardForTests } from '@/platform/esi';
import { internal } from './_generated/api';
import type { ActionCtx } from './_generated/server';
import { clearAccessLeases, writeAccessLeases } from './characterLocationAccess';
import schema from './schema';

import { modules } from './__tests__/modules.setup';

const USER = 'user_locationsync_1';
const GEN = 1_700_000_000_000;
const SITE = 'https://app.test';
const EXP = new Date(Date.now() + 5_000).toUTCString();
/** What CCP still sends on event-cached reads for old clients: never a pace to follow. */
const STALE_CLIENT_EXPIRES = new Date(Date.now() + 86_400_000).toUTCString();
const SYSTEM_A = 30_000_142;
const SYSTEM_B = 30_000_144;
const SHIP_A = 587;
const SHIP_B = 11_985;

const permissiveScoreboard = {
  async preDispatch() {
    return { effectiveRemaining: 1000, blockedRetryAfter: null, etag: null };
  },
  async budgetSnapshot() {
    return { effectiveRemaining: 1000, selfCount: 0, echo: null, source: 'process-local' as const };
  },
  async availabilitySnapshot() {
    return { calls: 0, failures: 0, source: 'process-local' as const };
  },
  async report() {},
  async getCachedBody() {
    return null;
  },
};

const TOKEN_EXP = Date.now() + 1_200_000;

const RL = {
  ETag: 'loc1',
  'Cache-Control': 'private, max-age=5',
  Expires: EXP,
  'X-Ratelimit-Group': 'char-location',
  'X-Ratelimit-Limit': '600',
  'X-Ratelimit-Remaining': '599',
  'X-Ratelimit-Used': '1',
};

function stubFetch(opts: {
  token?: () => Response | Promise<Response>;
  esi?: (url: string) => Response | Promise<Response>;
}) {
  const fn = vi.fn(async (input: string | URL | Request, _init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input.toString();
    if (url.endsWith('/api/internal/eve-token')) {
      return (opts.token ?? (() => Response.json({ accessToken: 'tok', expiresAt: TOKEN_EXP })))();
    }
    if (opts.esi) return opts.esi(url);
    throw new Error(`unexpected url ${url}`);
  });
  vi.stubGlobal('fetch', fn);
  return fn;
}

beforeEach(() => {
  vi.stubEnv('SITE_URL', SITE);
  vi.stubEnv('CONVEX_SERVICE_SECRET', 'secret');
  __setScoreboardForTests(permissiveScoreboard);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  __resetEsiGateForTests();
  vi.restoreAllMocks();
});

type RunCall = { name: string; args: Record<string, unknown> };
type SyncUserHandler = (ctx: ActionCtx, args: { userId: string; generation: number; schedulerVersion?: 2 }) => Promise<unknown>;

// Every runQuery/runMutation the action issues, in order.
const calls: RunCall[] = [];

beforeEach(() => {
  calls.length = 0;
});

/**
 * A convex-test instance whose syncUser records every nested call. No
 * presence row is seeded, so each finish sees a cold watcher and schedules
 * nothing: one action call is exactly one run.
 */
async function testConvex() {
  const sync = await import('./characterLocationSync');
  const handler = (sync.syncUser as unknown as { _handler: SyncUserHandler })._handler;
  const observed: SyncUserHandler = (ctx, args) => handler({
    ...ctx,
    runQuery: ((ref: FunctionReference<'query', 'internal'>, queryArgs: Record<string, unknown>) => {
      calls.push({ name: getFunctionName(ref), args: queryArgs });
      return ctx.runQuery(ref, queryArgs);
    }) as ActionCtx['runQuery'],
    runMutation: ((ref: FunctionReference<'mutation', 'internal'>, mutationArgs: Record<string, unknown>) => {
      calls.push({ name: getFunctionName(ref), args: mutationArgs });
      return ctx.runMutation(ref, mutationArgs);
    }) as ActionCtx['runMutation'],
  }, args);
  return convexTest(schema, {
    ...modules,
    '../characterLocationSync.ts': async () => ({
      ...sync,
      syncUser: { ...sync.syncUser, _handler: observed },
    }),
  });
}

function finishArgs() {
  const finishes = calls.filter((call) => call.name === 'characterLocationApply:finishSync');
  expect(finishes).toHaveLength(1);
  return finishes[0]!.args;
}

async function seedSyncState(t: TestConvex<typeof schema>, overrides: Record<string, unknown> = {}) {
  await t.run(async (ctx) => {
    await ctx.db.insert('locationSync', {
      userId: USER,
      runId: GEN,
      jobId: null,
      minExpiresAt: null,
      syncedCharacterIds: [] as number[],
      coveredCharacterIds: [] as number[],
      lastFinishedAt: null,
      ...overrides,
    });
  });
}

function readSyncState(t: TestConvex<typeof schema>) {
  return t.run((ctx) =>
    ctx.db
      .query('locationSync')
      .withIndex('by_user', (q) => q.eq('userId', USER))
      .unique(),
  );
}

async function seedTracking(t: TestConvex<typeof schema>, characterId = 101) {
  await t.run(async (ctx) => {
    await ctx.db.insert('mapTracking', {
      mapId: 'map-a',
      userId: USER,
      characterId,
    });
  });
}

async function seedOnline(
  t: TestConvex<typeof schema>,
  overrides: Partial<{ online: boolean; etagOnline: string | null; onlineExpiresAt: number }> = {},
  characterId = 101,
) {
  await t.run(async (ctx) => {
    await ctx.db.insert('characterLocationOnline', {
      userId: USER,
      characterId,
      online: true,
      etagOnline: 'on0',
      onlineExpiresAt: Date.now() + 60_000,
      ...overrides,
    });
  });
}

function readOnlineRow(t: TestConvex<typeof schema>, characterId = 101) {
  return t.run((ctx) =>
    ctx.db
      .query('characterLocationOnline')
      .withIndex('by_user_character', (q) => q.eq('userId', USER).eq('characterId', characterId))
      .unique(),
  );
}

function readLease(t: TestConvex<typeof schema>, characterId = 101) {
  return t.run((ctx) =>
    ctx.db
      .query('characterLocationAccess')
      .withIndex('by_user_character', (q) => q.eq('userId', USER).eq('characterId', characterId))
      .unique(),
  );
}

function readDoc(t: TestConvex<typeof schema>, characterId = 101) {
  return t.run((ctx) =>
    ctx.db
      .query('characterLocation')
      .withIndex('by_user_character', (q) => q.eq('userId', USER).eq('characterId', characterId))
      .unique(),
  );
}

async function seedLease(
  t: TestConvex<typeof schema>,
  overrides: Partial<{ accessToken: string; expiresAt: number }> = {},
  characterId = 101,
) {
  await t.run(async (ctx) => {
    await ctx.db.insert('characterLocationAccess', {
      userId: USER,
      characterId,
      accessToken: 'leased-tok',
      expiresAt: Date.now() + 600_000,
      updatedAt: Date.now(),
      ...overrides,
    });
  });
}

function run(t: TestConvex<typeof schema>) {
  return t.action(internal.characterLocationSync.syncUser, { userId: USER, generation: GEN, schedulerVersion: 2 });
}

// A newer run takes the generation mid-flight and stores its own token.
async function replaceRunLease(t: TestConvex<typeof schema>) {
  await t.run(async (ctx) => {
    const state = await ctx.db.query('locationSync').unique();
    if (state === null) throw new Error('missing location sync state');
    await ctx.db.patch(state._id, { runId: GEN + 1 });
    await writeAccessLeases(ctx, USER, [
      { characterId: 101, accessToken: 'new-run-token', expiresAt: TOKEN_EXP },
    ], Date.now());
  });
}

test('completes as failed when the deployment env is unset', async () => {
  vi.unstubAllEnvs();
  silenceConsolePrefixes('error', ['{"scope":"location:sync",']);
  const t = await testConvex();
  await seedSyncState(t);
  await seedTracking(t);
  await run(t);
  expect(calls.map((call) => call.name)).toEqual(['characterLocationApply:finishSync']);
  expect(finishArgs()).toEqual({
    userId: USER,
    generation: GEN,
    outcome: { kind: 'failed', error: expect.stringMatching(/SITE_URL/) },
    leases: [],
    clearedLeaseCharacterIds: [],
  });
  expect(await readSyncState(t)).toMatchObject({ minExpiresAt: null, lastFinishedAt: null, jobId: null });
});

test('writes a fresh 200 location + ship for a tracked character', async () => {
  const t = await testConvex();
  await seedSyncState(t);
  await seedTracking(t);
  await seedOnline(t);
  stubFetch({
    esi: (url) => {
      if (url.includes('/location')) {
        return Response.json({ solar_system_id: SYSTEM_A }, { headers: RL });
      }
      if (url.includes('/ship')) {
        return Response.json({ ship_type_id: SHIP_A }, { headers: { ...RL, ETag: 'ship1' } });
      }
      throw new Error(`unexpected esi ${url}`);
    },
  });

  await run(t);

  const doc = await readDoc(t);
  expect(doc).toMatchObject({
    solarSystemId: SYSTEM_A,
    stationId: null,
    structureId: null,
    shipTypeId: SHIP_A,
    prevSolarSystemId: null,
    prevFresh: false,
  });
  expect(doc).not.toHaveProperty('etagLocation');
  expect(await t.run((ctx) => ctx.db.query('characterLocationEtags').unique())).toMatchObject({
    etagLocation: 'loc1',
    etagShip: 'ship1',
  });
  const lease = await readLease(t);
  expect(lease).toMatchObject({ accessToken: 'tok', expiresAt: TOKEN_EXP });
  expect(await readSyncState(t)).toMatchObject({
    syncedCharacterIds: [101],
    coveredCharacterIds: [101],
    minExpiresAt: expect.any(Number),
    lastFinishedAt: expect.any(Number),
  });
});

test('keeps the held document byte-identical on a 304', async () => {
  const t = await testConvex();
  await seedSyncState(t);
  await seedTracking(t);
  await seedOnline(t);
  const before = await t.run(async (ctx) =>
    ctx.db.insert('characterLocation', {
      userId: USER,
      characterId: 101,
      solarSystemId: SYSTEM_A,
      stationId: null,
      structureId: null,
      shipTypeId: SHIP_A,
      prevSolarSystemId: null,
      prevFresh: false,
      observedAt: GEN - 1_000,
      etagLocation: 'loc0',
      etagShip: 'ship0',
    }),
  );
  const createdAt = (await t.run((ctx) => ctx.db.get(before)))?._creationTime;
  stubFetch({
    esi: () => new Response(null, { status: 304, headers: { Expires: EXP } }),
  });

  await run(t);

  const doc = await readDoc(t);
  expect(doc?._id).toBe(before);
  expect(doc?._creationTime).toBe(createdAt);
  expect(doc).toMatchObject({
    solarSystemId: SYSTEM_A,
    shipTypeId: SHIP_A,
    etagLocation: 'loc0',
    etagShip: 'ship0',
  });
});

test('fetches ship and stamps prev on a system change', async () => {
  const t = await testConvex();
  const recentFinish = Date.now() - 5_000;
  await seedSyncState(t, {
    lastFinishedAt: recentFinish,
    syncedCharacterIds: [101],
    coveredCharacterIds: [101],
  });
  await seedTracking(t);
  await seedOnline(t);
  await t.run((ctx) =>
    ctx.db.insert('characterLocation', {
      userId: USER,
      characterId: 101,
      solarSystemId: SYSTEM_A,
      stationId: null,
      structureId: null,
      shipTypeId: SHIP_A,
      prevSolarSystemId: null,
      prevFresh: false,
      observedAt: recentFinish,
      etagLocation: 'loc0',
      etagShip: 'ship0',
    }),
  );
  const fetchFn = stubFetch({
    esi: (url) => {
      if (url.includes('/location')) {
        return Response.json({ solar_system_id: SYSTEM_B }, { headers: { ...RL, ETag: 'loc2' } });
      }
      if (url.includes('/ship')) {
        return Response.json({ ship_type_id: SHIP_B }, { headers: { ...RL, ETag: 'ship2' } });
      }
      throw new Error(`unexpected esi ${url}`);
    },
  });

  await run(t);

  const doc = await readDoc(t);
  expect(doc).toMatchObject({
    solarSystemId: SYSTEM_B,
    shipTypeId: SHIP_B,
    prevSolarSystemId: SYSTEM_A,
    prevFresh: true,
  });
  expect(doc).not.toHaveProperty('etagLocation');
  expect(await t.run((ctx) => ctx.db.query('characterLocationEtags').unique())).toMatchObject({
    etagLocation: 'loc2',
    etagShip: 'ship2',
  });
  expect(fetchFn.mock.calls.filter(([u]) => String(u).includes('/ship'))).toHaveLength(1);
});

test('does not fetch ship on a same-system dock change', async () => {
  const t = await testConvex();
  await seedSyncState(t);
  await seedTracking(t);
  await seedOnline(t);
  await t.run((ctx) =>
    ctx.db.insert('characterLocation', {
      userId: USER,
      characterId: 101,
      solarSystemId: SYSTEM_A,
      stationId: null,
      structureId: null,
      shipTypeId: SHIP_A,
      prevSolarSystemId: 30_000_001,
      prevFresh: true,
      observedAt: GEN - 5_000,
      etagLocation: 'loc0',
      etagShip: 'ship0',
    }),
  );
  const fetchFn = stubFetch({
    esi: (url) => {
      if (url.includes('/location')) {
        return Response.json(
          { solar_system_id: SYSTEM_A, station_id: 60_003_760 },
          { headers: { ...RL, ETag: 'loc3' } },
        );
      }
      throw new Error(`unexpected ship fetch ${url}`);
    },
  });

  await run(t);

  const doc = await readDoc(t);
  expect(doc).toMatchObject({
    solarSystemId: SYSTEM_A,
    stationId: 60_003_760,
    shipTypeId: SHIP_A,
    prevSolarSystemId: 30_000_001,
    prevFresh: true,
  });
  expect(doc).not.toHaveProperty('etagLocation');
  expect(await t.run((ctx) => ctx.db.query('characterLocationEtags').unique())).toMatchObject({
    etagLocation: 'loc3',
    etagShip: 'ship0',
  });
  expect(fetchFn.mock.calls.some(([u]) => String(u).includes('/ship'))).toBe(false);
});

test('skips untracked characters entirely (no token vend)', async () => {
  const t = await testConvex();
  await seedSyncState(t);
  const fetchFn = stubFetch({
    esi: () => {
      throw new Error('should not call ESI');
    },
  });

  await run(t);

  expect(await readDoc(t)).toBeNull();
  expect(fetchFn.mock.calls.some(([u]) => String(u).endsWith('/eve-token'))).toBe(false);
  expect(finishArgs().outcome).toMatchObject({ kind: 'success', trackedCharacterIds: [], results: [] });
  expect(await readSyncState(t)).toMatchObject({ syncedCharacterIds: [], jobId: null });
});

test('records reauth_required when vend returns 409', async () => {
  const t = await testConvex();
  await seedSyncState(t);
  await seedTracking(t);
  const fetchFn = stubFetch({
    token: () =>
      serializeProblem(problemBody(conflictFailure('reauth_required'), 'correlation-id')),
  });

  await run(t);

  expect(await readDoc(t)).toBeNull();
  expect(fetchFn.mock.calls.some(([u]) => String(u).endsWith('/eve-token'))).toBe(true);
  expect(await readLease(t)).toBeNull();
  const subject = await readSyncState(t);
  expect(subject?.minExpiresAt).toBeNull();
  expect(subject?.syncedCharacterIds).toEqual([101]);
});

test('keeps the last-known doc on ESI 403 and clears a vended or held lease', async () => {
  const seedDoc = (t: TestConvex<typeof schema>) => t.run((ctx) =>
    ctx.db.insert('characterLocation', {
      userId: USER,
      characterId: 101,
      solarSystemId: SYSTEM_A,
      stationId: null,
      structureId: null,
      shipTypeId: SHIP_A,
      prevSolarSystemId: null,
      prevFresh: false,
      observedAt: GEN - 1_000,
      etagLocation: 'loc0',
      etagShip: 'ship0',
    }),
  );

  const vended = await testConvex();
  await seedSyncState(vended);
  await seedTracking(vended);
  await seedOnline(vended);
  await seedDoc(vended);
  const vendedFetch = stubFetch({ esi: () => new Response(null, { status: 403 }) });
  await run(vended);
  expect(await readDoc(vended)).toMatchObject({ solarSystemId: SYSTEM_A, etagLocation: 'loc0' });
  expect(vendedFetch.mock.calls.some(([u]) => String(u).endsWith('/eve-token'))).toBe(true);
  expect(await readLease(vended)).toBeNull();
  expect(finishArgs()).toMatchObject({ leases: [], clearedLeaseCharacterIds: [101] });

  calls.length = 0;
  const held = await testConvex();
  await seedSyncState(held);
  await seedTracking(held);
  await seedOnline(held);
  await seedLease(held);
  await seedDoc(held);
  const heldFetch = stubFetch({ esi: () => new Response(null, { status: 403 }) });
  await run(held);
  expect(await readDoc(held)).toMatchObject({ solarSystemId: SYSTEM_A, etagLocation: 'loc0' });
  expect(heldFetch.mock.calls.some(([u]) => String(u).endsWith('/eve-token'))).toBe(false);
  expect(await readLease(held)).toBeNull();
  expect(finishArgs()).toMatchObject({ leases: [], clearedLeaseCharacterIds: [101] });
});

test('reuses a held online answer inside its window, then re-reads /online once it lapses and a 304 refreshes the window', async () => {
  const t = await testConvex();
  await seedSyncState(t);
  await seedTracking(t);
  await seedOnline(t);
  const fetchFn = stubFetch({
    esi: (url) => {
      if (url.includes('/online')) {
        return new Response(null, { status: 304, headers: { 'Cache-Control': 'private, max-age=60', Expires: STALE_CLIENT_EXPIRES } });
      }
      if (url.includes('/location')) {
        return new Response(null, { status: 304, headers: { Expires: EXP } });
      }
      throw new Error(`unexpected esi ${url}`);
    },
  });

  await run(t);
  expect(fetchFn.mock.calls.some(([u]) => String(u).includes('/online'))).toBe(false);
  expect((await readOnlineRow(t))?.etagOnline).toBe('on0');

  const lapsed = Date.now() - 1;
  await t.run(async (ctx) => {
    const row = await ctx.db.query('characterLocationOnline').unique();
    if (row === null) throw new Error('missing online row');
    await ctx.db.patch(row._id, { onlineExpiresAt: lapsed });
  });
  fetchFn.mockClear();
  await run(t);
  expect(fetchFn.mock.calls.some(([u]) => String(u).includes('/online'))).toBe(true);
  const row = await readOnlineRow(t);
  expect(row?.online).toBe(true);
  expect(row?.onlineExpiresAt).toBeGreaterThan(lapsed);
  expect(row?.onlineExpiresAt).toBeLessThanOrEqual(Date.now() + 60_000);
});

test('keeps the published pace when event-cached reads send only an Expires a day away, and the ship its own', async () => {
  const t = await testConvex();
  await seedSyncState(t);
  await seedTracking(t);
  stubFetch({
    esi: (url) => {
      if (url.includes('/online')) {
        return Response.json({ online: true }, { headers: { ETag: 'on1', Expires: STALE_CLIENT_EXPIRES } });
      }
      if (url.includes('/location')) {
        return Response.json({ solar_system_id: SYSTEM_A }, { headers: { ETag: 'loc1', Expires: STALE_CLIENT_EXPIRES } });
      }
      return Response.json({ ship_type_id: SHIP_A }, { headers: { ETag: 'ship1', Expires: STALE_CLIENT_EXPIRES } });
    },
  });

  await run(t);

  expect((await readOnlineRow(t))?.onlineExpiresAt).toBeLessThanOrEqual(Date.now() + 60_000);
  expect((await readSyncState(t))?.minExpiresAt).toBeLessThanOrEqual(Date.now() + 5_000);
  expect(await readDoc(t)).toMatchObject({ solarSystemId: SYSTEM_A, shipTypeId: SHIP_A });
});

test('skips location and ship for an offline pilot, paces at the online window, and resumes on login', async () => {
  const t = await testConvex();
  await seedSyncState(t);
  await seedTracking(t);
  const offlineFetch = stubFetch({
    esi: (url) => {
      if (url.includes('/online')) {
        return Response.json({ online: false }, { headers: { ETag: 'on1', 'Cache-Control': 'private, max-age=60', Expires: STALE_CLIENT_EXPIRES } });
      }
      throw new Error(`unexpected esi ${url}`);
    },
  });

  await run(t);

  expect(offlineFetch.mock.calls.some(([u]) => String(u).includes('/location'))).toBe(false);
  expect(offlineFetch.mock.calls.some(([u]) => String(u).includes('/ship'))).toBe(false);
  expect(await readDoc(t)).toBeNull();
  const offline = await readOnlineRow(t);
  expect(offline?.online).toBe(false);
  expect(offline?.etagOnline).toBe('on1');
  const subject = await readSyncState(t);
  expect(subject?.minExpiresAt).toBeGreaterThan(Date.now() + 30_000);
  expect(subject?.minExpiresAt).toBeLessThanOrEqual(Date.now() + 60_000);
  expect(subject?.coveredCharacterIds).toEqual([]);

  // The online window lapses and the next probe sees a login.
  await t.run(async (ctx) => {
    const row = await ctx.db.query('characterLocationOnline').unique();
    if (row === null) throw new Error('missing online row');
    await ctx.db.patch(row._id, { onlineExpiresAt: Date.now() - 1 });
  });
  stubFetch({
    esi: (url) => {
      if (url.includes('/online')) {
        return Response.json({ online: true }, { headers: { ETag: 'on2', Expires: EXP } });
      }
      if (url.includes('/location')) {
        return Response.json({ solar_system_id: SYSTEM_A }, { headers: RL });
      }
      if (url.includes('/ship')) {
        return Response.json({ ship_type_id: SHIP_A }, { headers: { ...RL, ETag: 'ship1' } });
      }
      throw new Error(`unexpected esi ${url}`);
    },
  });

  await run(t);

  expect((await readOnlineRow(t))?.online).toBe(true);
  expect((await readDoc(t))?.solarSystemId).toBe(SYSTEM_A);
});

/**
 * Runs the tracker back to back for `seconds`, each run as soon as the last
 * one's expiries allow, and counts the reads. This is the most a pilot can
 * cost: production adds jitter when every pilot is offline.
 */
async function track(
  headers: Partial<Record<'online' | 'location' | 'ship', Record<string, string>>>,
  { seconds = 66, offline = [] as number[], pilots = [101], jumping = false, unchanged = false } = {},
) {
  const start = Date.parse('2026-12-22T12:00:00Z');
  vi.useFakeTimers({ toFake: ['Date'], now: start });
  try {
    const t = await testConvex();
    await seedSyncState(t);
    for (const pilot of pilots) {
      await seedTracking(t, pilot);
      await seedLease(t, { expiresAt: start + 3_600_000 }, pilot);
    }
    const reads: Record<string, number> = {};
    let system = SYSTEM_A;
    stubFetch({
      esi: (url) => {
        const [, id, read] = /characters\/(\d+)\/(\w+)/.exec(url)!;
        const label = `${read} ${id}`;
        reads[label] = (reads[label] ?? 0) + 1;
        const own = { ETag: read!, ...headers[read as 'online'] };
        if (read === 'online') {
          if (unchanged && reads[label] > 1) return new Response(null, { status: 304, headers: own });
          return Response.json({ online: !offline.includes(Number(id)) }, { headers: own });
        }
        if (read === 'ship') return Response.json({ ship_type_id: SHIP_A }, { headers: own });
        if (jumping) system += 1;
        return Response.json({ solar_system_id: system }, { headers: own });
      },
    });
    const gaps: number[] = [];
    while (Date.now() - start < seconds * 1000) {
      await run(t);
      const next = computeChainBoundary((await readSyncState(t))!.minExpiresAt, LOCATION_CADENCE_FLOOR_MS, Date.now());
      gaps.push((next - Date.now()) / 1000);
      vi.setSystemTime(next);
    }
    return { reads, gaps };
  } finally {
    vi.useRealTimers();
  }
}

test.each<{ name: string; online: Record<string, string>; location?: Record<string, string> }>([
  { name: 'max-age', location: { 'Cache-Control': 'private, max-age=5' }, online: { 'Cache-Control': 'private, max-age=60' } },
  { name: 'no-cache', online: { 'Cache-Control': 'no-cache' } },
  { name: 'max-age=0', online: { 'Cache-Control': 'max-age=0' } },
  { name: 'a spent Age', online: { 'Cache-Control': 'max-age=60', Age: '60' } },
  { name: 'no Cache-Control', online: {} },
])('probes online at most once a minute and location every five seconds under $name', async ({ online, location = online }) => {
  const own = { online, location };
  const pace = { 'online 101': 2, 'location 101': 14, 'ship 101': 1 };
  await expect(track(own)).resolves.toMatchObject({ reads: pace });
  await expect(track(own, { unchanged: true })).resolves.toMatchObject({ reads: pace });
});

test('leaves an offline pilot at no more than one online probe a minute, alone or beside an active one', async () => {
  const headers = { online: { 'Cache-Control': 'no-cache' }, location: { 'Cache-Control': 'no-cache' } };
  const alone = await track(headers, { offline: [101] });
  expect(alone.reads).toEqual({ 'online 101': 2 });
  expect(alone.gaps).toEqual([60, 60]);
  const mixed = await track(headers, { pilots: [101, 102], offline: [102] });
  expect(mixed.reads).toEqual({ 'online 101': 2, 'location 101': 14, 'ship 101': 1, 'online 102': 2 });
});

test.each([
  { name: 'the ship when it runs out first', location: 20, ship: 10, gap: 10 },
  { name: 'the location when it runs out first', location: 10, ship: 20, gap: 10 },
  { name: 'the fallback when only the ship names a time', location: null, ship: 20, gap: 5 },
  { name: 'the fallback when only the location names a time', location: 20, ship: null, gap: 5 },
  { name: 'the fallback when neither does', location: null, ship: null, gap: 5 },
])('after a jump, paces by $name', async ({ location, ship, gap }) => {
  const named = (seconds: number | null): Record<string, string> => (seconds === null ? {} : { 'Cache-Control': `max-age=${seconds}` });
  const { gaps } = await track(
    { online: named(600), location: named(location), ship: named(ship) },
    { jumping: true, seconds: gap * 3 },
  );
  expect(gaps).toEqual([gap, gap, gap]);
});

test('reuses a still-valid access lease and re-vends once Neon expiresAt lapses', async () => {
  const locationShip = {
    esi: (url: string) => {
      if (url.includes('/location')) {
        return Response.json({ solar_system_id: SYSTEM_A }, { headers: RL });
      }
      if (url.includes('/ship')) {
        return Response.json({ ship_type_id: SHIP_A }, { headers: { ...RL, ETag: 'ship1' } });
      }
      throw new Error(`unexpected esi ${url}`);
    },
  };

  const held = await testConvex();
  await seedSyncState(held);
  await seedTracking(held);
  await seedOnline(held);
  await seedLease(held);
  const heldFetch = stubFetch(locationShip);
  await run(held);
  expect(heldFetch.mock.calls.some(([u]) => String(u).endsWith('/eve-token'))).toBe(false);
  expect((await readDoc(held))?.solarSystemId).toBe(SYSTEM_A);
  expect((await readLease(held))?.accessToken).toBe('leased-tok');

  const stale = await testConvex();
  await seedSyncState(stale);
  await seedTracking(stale);
  await seedOnline(stale);
  await seedLease(stale, { expiresAt: Date.now() - 1, accessToken: 'stale-tok' });
  const staleFetch = stubFetch(locationShip);
  await run(stale);
  expect(staleFetch.mock.calls.some(([u]) => String(u).endsWith('/eve-token'))).toBe(true);
  expect(await readLease(stale)).toMatchObject({ accessToken: 'tok', expiresAt: TOKEN_EXP });
  expect((await readDoc(stale))?.solarSystemId).toBe(SYSTEM_A);
});

test('persists vended leases via finishSync when a later character throws', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  const t = await testConvex();
  await seedSyncState(t);
  await seedTracking(t, 101);
  await seedTracking(t, 102);
  await seedOnline(t, {}, 101);
  await seedOnline(t, {}, 102);
  stubFetch({
    esi: (url) => {
      if (url.includes('/characters/102/')) throw new Error('esi_down');
      if (url.includes('/location')) {
        return Response.json({ solar_system_id: SYSTEM_A }, { headers: RL });
      }
      if (url.includes('/ship')) {
        return Response.json({ ship_type_id: SHIP_A }, { headers: { ...RL, ETag: 'ship1' } });
      }
      throw new Error(`unexpected esi ${url}`);
    },
  });

  await run(t);

  expect(finishArgs()).toEqual({
    userId: USER,
    generation: GEN,
    outcome: { kind: 'failed', error: expect.stringMatching(/esi_down/) },
    leases: [
      { characterId: 101, accessToken: 'tok', expiresAt: TOKEN_EXP },
      { characterId: 102, accessToken: 'tok', expiresAt: TOKEN_EXP },
    ],
    clearedLeaseCharacterIds: [],
  });
  expect(await readLease(t, 101)).toMatchObject({ accessToken: 'tok', expiresAt: TOKEN_EXP });
  expect(await readLease(t, 102)).toMatchObject({ accessToken: 'tok', expiresAt: TOKEN_EXP });
  // A failed run applies no results, so the first character's read is discarded.
  expect(await readDoc(t, 101)).toBeNull();
  expect(await readSyncState(t)).toMatchObject({ minExpiresAt: null, lastFinishedAt: null });
  expect(console.error).toHaveBeenCalledWith(expect.stringMatching(/esi_down/));
});

test('settles in-flight pilots and stops dispatching batches at budget exhaustion', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  __setScoreboardForTests({
    ...permissiveScoreboard,
    async preDispatch() {
      return { effectiveRemaining: 1000, blockedRetryAfter: 30, etag: null };
    },
  });
  const t = await testConvex();
  await seedSyncState(t);
  const tracked = [101, 102, 103, 104];
  for (const characterId of tracked) {
    await seedTracking(t, characterId);
    await seedOnline(t, {}, characterId);
  }
  const fetchFn = stubFetch({
    esi: (url) => {
      throw new Error(`unexpected esi ${url}`);
    },
  });

  await run(t);

  const tokenCalls = fetchFn.mock.calls.filter(([u]) => String(u).endsWith('/eve-token'));
  expect(tokenCalls).toHaveLength(3);
  expect(finishArgs().outcome).toMatchObject({
    kind: 'success',
    trackedCharacterIds: tracked,
    results: tracked.slice(0, 3).map((characterId) =>
      expect.objectContaining({ characterId, error: 'budget_exhausted' })),
    runError: 'budget_exhausted:rate_limited',
  });
  expect(await readDoc(t, 101)).toBeNull();
  expect(await readSyncState(t)).toMatchObject({
    minExpiresAt: null,
    syncedCharacterIds: tracked,
    coveredCharacterIds: [],
  });
  expect(console.warn).toHaveBeenCalledWith(expect.stringMatching(/budget_exhausted/));
});

test('issues exactly one syncInputs query and one finishSync mutation per run', async () => {
  const t = await testConvex();
  await seedSyncState(t);
  for (let characterId = 101; characterId <= 133; characterId += 1) {
    await t.run((ctx) => ctx.db.insert('mapTracking', {
      mapId: characterId === 133 ? 'map-b' : 'map-a', userId: USER, characterId,
    }));
    await seedOnline(t, {}, characterId);
  }
  let tokenRequests = 0;
  let inFlight = 0;
  let peak = 0;
  stubFetch({
    token: async () => {
      tokenRequests += 1;
      peak = Math.max(peak, ++inFlight);
      await Promise.resolve();
      inFlight -= 1;
      return Response.json({ accessToken: 'tok', expiresAt: TOKEN_EXP });
    },
    esi: (url) => {
      if (url.includes('/location')) return Response.json({ solar_system_id: SYSTEM_A }, { headers: RL });
      if (url.includes('/ship')) return Response.json({ ship_type_id: SHIP_A }, { headers: RL });
      throw new Error(`unexpected esi ${url}`);
    },
  });

  await run(t);

  expect(tokenRequests).toBe(33);
  expect(peak).toBe(3);
  expect(calls.map((call) => call.name)).toEqual([
    'characterLocationReads:syncInputs',
    'characterLocationApply:finishSync',
  ]);
  expect(calls[0]?.args).toEqual({ userId: USER });
  const finish = finishArgs();
  expect(finish.generation).toBe(GEN);
  expect(finish.leases).toHaveLength(33);
  const leases = await t.run((ctx) => ctx.db.query('characterLocationAccess').collect());
  expect(leases).toHaveLength(33);
  expect((await readDoc(t, 133))?.solarSystemId).toBe(SYSTEM_A);
  const state = await readSyncState(t);
  expect(state?.syncedCharacterIds).toHaveLength(33);
  expect(state?.coveredCharacterIds).toHaveLength(33);
});

test.each([false, true])('drops an old action\'s token after a newer run stores then clears: %s', async (clear) => {
  const t = await testConvex();
  await seedSyncState(t);
  await seedTracking(t);
  await seedOnline(t);
  stubFetch({
    esi: async (url) => {
      if (url.includes('/location')) {
        await replaceRunLease(t);
        if (clear) await t.run((ctx) => clearAccessLeases(ctx, USER, [101]));
        return new Response(null, { status: 304, headers: RL });
      }
      throw new Error(`unexpected esi ${url}`);
    },
  });

  await run(t);

  expect(finishArgs().leases).toEqual([
    { characterId: 101, accessToken: 'tok', expiresAt: TOKEN_EXP },
  ]);
  if (clear) expect(await readLease(t)).toBeNull();
  else expect(await readLease(t)).toMatchObject({ accessToken: 'new-run-token' });
  expect(await readSyncState(t)).toMatchObject({ runId: GEN + 1, lastFinishedAt: null, syncedCharacterIds: [] });
  expect(await readDoc(t)).toBeNull();
});

test.each([401, 403])('preserves a newer run token when an old action receives ESI %s', async (status) => {
  const t = await testConvex();
  await seedSyncState(t);
  await seedTracking(t);
  await seedOnline(t);
  await seedLease(t);
  stubFetch({
    esi: async () => {
      await replaceRunLease(t);
      return new Response(null, { status });
    },
  });

  await run(t);

  expect(finishArgs().clearedLeaseCharacterIds).toEqual([101]);
  expect(await readLease(t)).toMatchObject({ accessToken: 'new-run-token' });
  expect(await readSyncState(t)).toMatchObject({ runId: GEN + 1, lastFinishedAt: null });
});
