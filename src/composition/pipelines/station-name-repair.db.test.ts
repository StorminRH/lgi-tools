import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SDE_GENERATION, SDE_INSTALLED_RELEASE, SDE_STATION_NAMES_CHECKED } from '@/data/eve-data/constants';
import { getSdeMetaValue } from '@/data/eve-data/meta';
import { eveNpcStations, sdeRollbackData } from '@/data/eve-data/schema';
import { recordSdeState } from '@/data/eve-data/sde-state';
import { createDbTestHarness } from '@/db/__tests__/support/db-test-harness';
import { silenceConsolePrefixes } from '@/lib/__tests__/console-tags';
import type { PostgresJsDb } from '@/lib/db-types';
import { __resetEsiGateForTests } from '@/platform/esi';
import { ensureStationNames } from './sde-publication';

// Test files share one database, and an advisory lock covers all of it.
vi.mock('@/db/lock-keys', () => ({ ADVISORY_LOCKS: { sdeIngest: 918_273_704 } }));
const harness = await createDbTestHarness({
  schema: 'test_station_name_repair',
  tables: ['eve_npc_stations', 'eve_data_meta', 'sde_rollback_data', 'esi_responses'],
  steerDbProxy: true,
  resetBetweenTests: 'delete',
});

const STARKMAN = 60_015_266;
const JITA = 60_003_760;
const NOW = Date.parse('2026-12-22T18:50:00Z');
let db: PostgresJsDb;
const fetchMock = vi.fn();

function station(id: number, name: string | null) {
  return {
    id, name, solarSystemId: 30_002_960, operationId: 128, typeId: 2_501, ownerId: 1_000_412,
    manufacturingCapable: true, researchCapable: true, industryCapable: true,
  };
}

const named = (id: number, name: string) => ({ category: 'station', id, name });
const requested = () => fetchMock.mock.calls.map(([, init]) => JSON.parse(String(init.body)) as number[]);
const generation = () => getSdeMetaValue(db, SDE_GENERATION);
async function nameOf(id: number) {
  const [row] = await db.select().from(eveNpcStations).where(eq(eveNpcStations.id, id));
  return row?.name;
}

describe.skipIf(!harness.reachable)('station name repair on an unchanged release', () => {
  let warn: ReturnType<typeof silenceConsolePrefixes>;

  beforeEach(async () => {
    db = harness.db as PostgresJsDb;
    vi.useFakeTimers({ toFake: ['Date'], now: NOW });
    vi.stubGlobal('fetch', fetchMock.mockReset());
    vi.spyOn(console, 'info').mockImplementation(() => {});
    warn = silenceConsolePrefixes('warn', ['Station-name resolution', '[esi]']);
    await db.insert(eveNpcStations).values([station(JITA, 'Jita'), station(STARKMAN, null)]);
    await db.insert(sdeRollbackData).values({ relation: 'eve_npc_stations', data: [{ id: JITA, name: 'Older' }] });
    await recordSdeState(db, {
      [SDE_INSTALLED_RELEASE]: '20261217T111834Z', [SDE_GENERATION]: '4',
      [SDE_STATION_NAMES_CHECKED]: new Date(NOW - 60_000).toISOString(),
    });
  });

  afterEach(() => {
    warn.mockRestore();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.useRealTimers();
    __resetEsiGateForTests();
  });

  it('fills the one missing name with one id, advances the generation once and keeps the rollback copy', async () => {
    fetchMock.mockResolvedValue(Response.json([named(STARKMAN, 'Starkman Station')]));

    expect(await ensureStationNames(db)).toBe(true);
    expect(requested()).toEqual([[STARKMAN]]);
    expect(await nameOf(STARKMAN)).toBe('Starkman Station');
    expect(await generation()).toBe('5');
    expect((await db.select().from(sdeRollbackData)).map(row => row.data)).toEqual([[{ id: JITA, name: 'Older' }]]);

    expect(await ensureStationNames(db)).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(await generation()).toBe('5');
  });

  it('writes nothing during maintenance and succeeds on the next run', async () => {
    fetchMock.mockResolvedValueOnce(new Response('{"error":"maintenance"}', { status: 503 }));
    expect(await ensureStationNames(db)).toBe(false);
    expect(await nameOf(STARKMAN)).toBeNull();
    expect(await generation()).toBe('4');

    fetchMock.mockResolvedValueOnce(Response.json([named(STARKMAN, 'Starkman Station')]));
    expect(await ensureStationNames(db)).toBe(true);
  });

  it.each([
    ['another release is published', () => recordSdeState(db, { [SDE_INSTALLED_RELEASE]: '20261223T111834Z' })],
    ['the station changes owner', () => db.update(eveNpcStations).set({ ownerId: 7 }).where(eq(eveNpcStations.id, STARKMAN))],
  ])('drops an answer when %s while ESI is asked', async (_, change) => {
    fetchMock.mockImplementation(async () => {
      await change();
      return Response.json([named(STARKMAN, 'Starkman Station')]);
    });
    expect(await ensureStationNames(db)).toBe(false);
    expect(await nameOf(STARKMAN)).toBeNull();
    expect(await generation()).toBe('4');
  });

  it('reads held names back once a week, after the missing ones, and takes a rename', async () => {
    await recordSdeState(db, { [SDE_STATION_NAMES_CHECKED]: new Date(NOW - 8 * 86_400_000).toISOString() });
    fetchMock
      .mockResolvedValueOnce(Response.json([named(STARKMAN, 'Starkman Station')]))
      .mockRejectedValueOnce(new DOMException('timed out', 'TimeoutError'));
    expect(await ensureStationNames(db)).toBe(true);
    expect(requested()).toEqual([[STARKMAN], [JITA]]);
    expect(await nameOf(JITA)).toBe('Jita');

    // The unfinished weekly check is still due, and an answered one settles it.
    fetchMock.mockImplementation(async () => Response.json([named(JITA, 'Jita renamed'), named(STARKMAN, 'Starkman Station')]));
    expect(await ensureStationNames(db)).toBe(true);
    expect(await nameOf(JITA)).toBe('Jita renamed');
    expect(await generation()).toBe('6');
    expect(await ensureStationNames(db)).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('keeps the weekly check due until ESI has answered for every held station', async () => {
    const due = new Date(NOW - 8 * 86_400_000).toISOString();
    await recordSdeState(db, { [SDE_STATION_NAMES_CHECKED]: due });
    await db.update(eveNpcStations).set({ name: 'Starkman Station' }).where(eq(eveNpcStations.id, STARKMAN));
    const checked = () => getSdeMetaValue(db, SDE_STATION_NAMES_CHECKED);

    fetchMock.mockImplementationOnce(async () => Response.json([]));
    await ensureStationNames(db);
    expect(await checked()).toBe(due);

    // One station is gone from ESI, which refuses the pair and then that one alone: an answer for both.
    fetchMock.mockImplementation(async (_url: string, init: RequestInit) =>
      String(init.body) === `[${JITA}]` ? Response.json([named(JITA, 'Jita')]) : new Response(null, { status: 404 }));
    await ensureStationNames(db);
    expect(await checked()).toBe(new Date(NOW).toISOString());
    expect(await nameOf(STARKMAN)).toBe('Starkman Station');
  });

  it('leaves the weekly check due when a rollback lands while the names are being read', async () => {
    const lastWeek = new Date(NOW - 8 * 24 * 60 * 60 * 1000).toISOString();
    await recordSdeState(db, { [SDE_STATION_NAMES_CHECKED]: lastWeek });
    fetchMock.mockImplementation(async (_url: string, init: RequestInit) => {
      await recordSdeState(db, { [SDE_INSTALLED_RELEASE]: '20261210T111834Z', [SDE_STATION_NAMES_CHECKED]: '' });
      return Response.json((JSON.parse(String(init.body)) as number[]).map(id => named(id, `Renamed ${id}`)));
    });
    expect(await ensureStationNames(db)).toBe(false);
    expect(await nameOf(JITA)).toBe('Jita');
    expect(await getSdeMetaValue(db, SDE_STATION_NAMES_CHECKED)).toBe('');
  });
});
