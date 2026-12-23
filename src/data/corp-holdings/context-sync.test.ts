import { describe, expect, it, vi } from 'vitest';
import type { EsiReadSession } from '@/data/esi-store/session';
import type { EnumeratedOwner, SingleOwnerRead } from '@/platform/owner-sync';
import { FAKE_TX, ownerFixture, readSessionFake } from '@/platform/owner-sync/__tests__/owner-fixtures';
import { buildCorpHoldingContext, type CorpProfile } from './context';
import { type CorpContextPort, refreshCorpContextForUser } from './context-sync';
import { buildHoldingIndex, type CorpAssetItem, toHoldingNodes } from './placement';

const NOW = new Date('2026-09-28T12:00:00Z');
const CORP = 98000001;
const STATION = 60003760;
const STRUCTURE = 1000000000001;
const SYSTEM = 30000142;
const OFFICE = 1001;
const CAN = 3001;
const NEW_CAN = 3002;
const CAN_TYPE = 17366;

function item(
  itemId: number,
  locationId: number,
  locationType: CorpAssetItem['locationType'],
  locationFlag: string,
  typeId = 34,
): CorpAssetItem {
  return { itemId, typeId, locationId, locationType, locationFlag };
}

const tree = buildHoldingIndex([
  item(OFFICE, STATION, 'station', 'OfficeFolder', 27),
  item(CAN, OFFICE, 'item', 'CorpSAG2', CAN_TYPE),
  item(NEW_CAN, OFFICE, 'item', 'CorpSAG3', CAN_TYPE),
  item(2001, CAN, 'item', 'Unlocked'),
  item(2002, NEW_CAN, 'item', 'Unlocked'),
  item(STRUCTURE, SYSTEM, 'solar_system', 'AutoFit', 35825),
  item(2003, STRUCTURE, 'item', 'CorpDeliveries'),
]);

const priorProfile: CorpProfile = {
  hqStationId: null,
  divisionNames: {},
  containerNames: { [CAN]: 'Ore Can' },
  structureNames: {},
};

const fresh = (body: unknown): SingleOwnerRead => ({ kind: 'fresh', body, etag: null });
const failed = (code: string): SingleOwnerRead => ({ kind: 'error', code });
const unchanged: SingleOwnerRead = { kind: 'unchanged' };

function makePort(overrides: Partial<CorpContextPort> = {}): CorpContextPort {
  return {
    now: () => NOW,
    listMembers: vi.fn(async () => [member(1)]),
    vendToken: vi.fn(async () => 'token'),
    readRoles: vi.fn(async () => ['Director']),
    isDue: vi.fn(async () => true),
    openSession: () => readSessionFake<EsiReadSession>(),
    readCorporation: vi.fn(async () => fresh({ name: 'Corp', home_station_id: STATION })),
    readDivisions: vi.fn(async () => fresh({ hangar: [{ division: 2, name: 'Minerals' }] })),
    readMemberTracking: vi.fn(async () =>
      fresh([
        { character_id: 90001, base_id: STATION },
        { character_id: 90002 },
        { character_id: 90003, base_id: STATION },
      ]),
    ),
    readAssetNames: vi.fn(async (_session: EsiReadSession, _corp: number, _token: string, ids: readonly number[]) =>
      fresh(ids.map((id) => ({ item_id: id, name: `Can ${id}` }))),
    ),
    readStructure: vi.fn(async () => fresh({ name: 'Jita Fort', solar_system_id: SYSTEM, owner_id: CORP })),
    currentContext: vi.fn(async () => buildCorpHoldingContext(CORP, toHoldingNodes(tree), priorProfile)),
    listLinkedMemberIds: vi.fn(async () => [90001, 90002]),
    readProfileState: vi.fn(async () => null),
    saveProfile: vi.fn(async () => 'saved' as const),
    stampFresh: vi.fn(async () => {}),
    recordRefusal: vi.fn(async () => {}),
    ...overrides,
  };
}

const member = (id: number, extra: Partial<EnumeratedOwner> = {}): EnumeratedOwner =>
  ownerFixture(id, { corporationId: CORP, ...extra });

describe('refreshCorpContextForUser', () => {
  it('saves the HQ, renamed divisions, linked members\' bases, and only the names it did not have', async () => {
    const port = makePort();

    const results = await refreshCorpContextForUser(port, 'u1');

    expect(results).toEqual([{ kind: 'succeeded', target: { ownerType: 'corporation', ownerId: CORP } }]);
    expect(port.readAssetNames).toHaveBeenCalledTimes(1);
    expect(port.readAssetNames).toHaveBeenCalledWith(expect.anything(), CORP, 'token', [NEW_CAN]);
    expect(port.readStructure).toHaveBeenCalledWith(expect.anything(), STRUCTURE, 'token');
    expect(port.saveProfile).toHaveBeenCalledWith(
      CORP,
      {
        hqStationId: STATION,
        divisionNames: { 2: 'Minerals' },
        containerNames: { [CAN]: 'Ore Can', [NEW_CAN]: `Can ${NEW_CAN}` },
        structureNames: { [STRUCTURE]: 'Jita Fort' },
      },
      [
        { characterId: 90001, baseId: STATION },
        { characterId: 90002, baseId: null },
      ],
      NOW,
      FAKE_TX,
    );
  });

  it('posts container ids in batches of one thousand', async () => {
    const cans = Array.from({ length: 1500 }, (_unused, i) => item(10_000 + i, OFFICE, 'item', 'CorpSAG1', CAN_TYPE));
    const contents = cans.map((can, i) => item(20_000 + i, can.itemId, 'item', 'Unlocked'));
    const wide = buildHoldingIndex([item(OFFICE, STATION, 'station', 'OfficeFolder', 27), ...cans, ...contents]);
    const port = makePort({
      currentContext: vi.fn(async () => buildCorpHoldingContext(CORP, toHoldingNodes(wide), null)),
    });

    await refreshCorpContextForUser(port, 'u1');

    const batches = vi.mocked(port.readAssetNames).mock.calls.map(([, , , ids]) => ids.length);
    expect(batches).toEqual([1000, 500]);
    const saved = vi.mocked(port.saveProfile).mock.calls[0]![1];
    expect(Object.keys(saved.containerNames)).toHaveLength(1500);
    expect(saved.containerNames['10000']).toBe('Can 10000');
  });

  it.each([
    [
      '2026-09-28T12:00:00Z',
      [
        1000000000086, 1000000000087, 1000000000088, 1000000000089, 1000000000090, 1000000000091, 1000000000092,
        1000000000093, 1000000000094, 1000000000095,
      ],
    ],
    [
      '2026-09-28T13:00:00Z',
      [
        1000000000096, 1000000000097, 1000000000098, 1000000000099, 1000000000100, 1000000000086, 1000000000087,
        1000000000088, 1000000000089, 1000000000090,
      ],
    ],
  ])('reads ten unnamed structures per pass, rotating by the hour (%s)', async (at, expected) => {
    const structures = Array.from({ length: 15 }, (_unused, i) => item(1000000000100 - i, SYSTEM, 'solar_system', 'AutoFit', 35825));
    const contents = structures.map((structure, i) => item(40_000 + i, structure.itemId, 'item', 'CorpDeliveries'));
    const many = buildHoldingIndex([...structures, ...contents]);
    const port = makePort({
      now: () => new Date(at),
      currentContext: vi.fn(async () => buildCorpHoldingContext(CORP, toHoldingNodes(many), null)),
      readStructure: vi.fn(async () => failed('esi_403')),
    });

    await refreshCorpContextForUser(port, 'u1');

    expect(vi.mocked(port.readStructure).mock.calls.map(([, id]) => id)).toEqual(expected);
  });

  it('skips the pass and keeps the prior profile when a required read fails', async () => {
    const port = makePort({
      readDivisions: vi.fn(async () => failed('esi_server_error')),
    });

    const results = await refreshCorpContextForUser(port, 'u1');

    expect(results).toEqual([
      { kind: 'failed_retryable', target: { ownerType: 'corporation', ownerId: CORP }, code: 'esi_server_error' },
    ]);
    expect(port.saveProfile).not.toHaveBeenCalled();
    expect(port.stampFresh).not.toHaveBeenCalled();
  });

  it('reports needs_role when a names batch is refused, so the next Director is tried before the gate state is recorded', async () => {
    const port = makePort({ readAssetNames: vi.fn(async () => failed('esi_403')) });

    const results = await refreshCorpContextForUser(port, 'u1');

    expect(results[0]).toMatchObject({ kind: 'failed_permanent', code: 'needs_role' });
    expect(port.saveProfile).not.toHaveBeenCalled();
  });

  it('carries the stored HQ, divisions and bases through answers ESI left unchanged', async () => {
    const port = makePort({
      readCorporation: vi.fn(async () => unchanged),
      readDivisions: vi.fn(async () => unchanged),
      readMemberTracking: vi.fn(async () => unchanged),
      currentContext: vi.fn(async () =>
        buildCorpHoldingContext(CORP, toHoldingNodes(tree), { ...priorProfile, hqStationId: STATION, divisionNames: { 3: 'Ships' } }),
      ),
    });

    await refreshCorpContextForUser(port, 'u1');

    expect(port.saveProfile).toHaveBeenCalledWith(
      CORP,
      {
        hqStationId: STATION,
        divisionNames: { 3: 'Ships' },
        containerNames: { [CAN]: 'Ore Can', [NEW_CAN]: `Can ${NEW_CAN}` },
        structureNames: { [STRUCTURE]: 'Jita Fort' },
      },
      null,
      NOW,
      FAKE_TX,
    );
  });

  it('stamps instead of saving when every answer is unchanged and nothing new was named', async () => {
    const port = makePort({
      readCorporation: vi.fn(async () => unchanged),
      readDivisions: vi.fn(async () => unchanged),
      readMemberTracking: vi.fn(async () => unchanged),
      currentContext: vi.fn(async () =>
        buildCorpHoldingContext(CORP, toHoldingNodes(tree), {
          ...priorProfile, containerNames: { [CAN]: 'Ore Can', [NEW_CAN]: 'New Can' }, structureNames: { [STRUCTURE]: 'Jita Fort' },
        }),
      ),
    });

    const results = await refreshCorpContextForUser(port, 'u1');

    expect(results).toEqual([{ kind: 'succeeded', target: { ownerType: 'corporation', ownerId: CORP } }]);
    expect(port.saveProfile).not.toHaveBeenCalled();
    expect(port.stampFresh).toHaveBeenCalledWith(CORP, NOW);
  });

  it('still saves when a structure name is refused, leaving that structure unnamed', async () => {
    const port = makePort({ readStructure: vi.fn(async () => failed('esi_403')) });

    await refreshCorpContextForUser(port, 'u1');

    const saved = vi.mocked(port.saveProfile).mock.calls[0]![1];
    expect(saved.structureNames).toEqual({});
    expect(saved.hqStationId).toBe(STATION);
  });

  it('makes no ESI call while the stored answers are unexpired', async () => {
    const port = makePort({ isDue: vi.fn(async () => false) });

    await refreshCorpContextForUser(port, 'u1');

    expect(port.vendToken).not.toHaveBeenCalled();
    expect(port.readCorporation).not.toHaveBeenCalled();
    expect(port.saveProfile).not.toHaveBeenCalled();
  });

  it('leaves a Director who has not reconnected for the new scopes out of the pass', async () => {
    const port = makePort({
      listMembers: vi.fn(async () => [member(1, { missingScopes: ['esi-corporations.track_members.v1'] })]),
    });

    await expect(refreshCorpContextForUser(port, 'u1')).resolves.toEqual([]);
    expect(port.readProfileState).not.toHaveBeenCalled();
    expect(port.readCorporation).not.toHaveBeenCalled();
  });

  it('reports needs_role and reads nothing when no member is a Director', async () => {
    const port = makePort({ readRoles: vi.fn(async () => ['Accountant']) });

    const results = await refreshCorpContextForUser(port, 'u1');

    expect(results[0]).toMatchObject({ kind: 'failed_permanent', code: 'needs_role' });
    expect(port.readCorporation).not.toHaveBeenCalled();
    expect(port.recordRefusal).toHaveBeenCalledExactlyOnceWith(CORP, null);
  });

  it('records a refused read until the 403\'s own Expires, and records nothing for a server error', async () => {
    const refusing = makePort({
      readDivisions: vi.fn(async (): Promise<SingleOwnerRead> => ({ kind: 'error', code: 'esi_403', expiresAt: 2_540_000_007_000 })),
    });
    await refreshCorpContextForUser(refusing, 'u1');
    expect(refusing.recordRefusal).toHaveBeenCalledExactlyOnceWith(CORP, 2_540_000_007_000);

    const failing = makePort({ readCorporation: vi.fn(async () => failed('esi_server_error')) });
    await refreshCorpContextForUser(failing, 'u1');
    expect(failing.recordRefusal).not.toHaveBeenCalled();
  });
});
