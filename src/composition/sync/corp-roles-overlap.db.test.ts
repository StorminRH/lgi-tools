import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDbTestHarness, seedCharacter, seedEveAccount, seedUser } from '@/db/__tests__/support/db-test-harness';
import { refreshAffiliationsWithOutcome } from '@/platform/auth/affiliation';
import { getUserAffiliations } from '@/platform/auth/affiliation-store';
import { createCorpAccessSnapshot } from '@/platform/auth/corp-access';
import { readCorpRoles } from '@/platform/auth/corp-roles-store';
import { __resetEsiGateForTests } from '@/platform/esi';
import { probeAndStoreRoles, readRolesForSync, usableStoredRoles } from './owner-sync-port';

const harness = await createDbTestHarness({
  schema: 'test_corp_roles_overlap',
  tables: ['user', 'account', 'characters', 'corp_member_roles', 'esi_responses', 'maps', 'map_access', 'map_access_changes'],
  steerDbProxy: true,
  env: { KV_REST_API_URL: '', KV_REST_API_TOKEN: '', UPSTASH_REDIS_REST_URL: '', UPSTASH_REDIS_REST_TOKEN: '' },
  resetBetweenTests: 'delete',
});

const PILOT = 90000051;
const CORP = 98000051;
const BEGAN = Date.parse('2026-12-20T14:00:00Z');

/** CCP answers both reads, and says neither may be reused. */
function upstream(input: RequestInfo | URL): Response {
  const headers = { 'Cache-Control': 'no-cache', ETag: '"answer"' };
  return new URL(String(input)).pathname === '/characters/affiliation/'
    ? Response.json([{ character_id: PILOT, corporation_id: CORP }], { headers })
    : Response.json({ roles: ['Director'] }, { headers });
}

// One request reads its clock at BEGAN. Another asks CCP five seconds later and
// stores its answer before the first one reads the row.
describe.skipIf(!harness.reachable)('an already expired access answer stored by an overlapping request', () => {
  beforeEach(async () => {
    __resetEsiGateForTests();
    await seedUser(harness.db, 'member');
    await seedCharacter(harness.db, PILOT, { corporationId: CORP });
    await seedEveAccount(harness.db, { id: 'pilot', characterId: PILOT, userId: 'member' }, { refreshToken: 'held' });
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => upstream(input)));
    vi.setSystemTime(BEGAN + 5_000);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    __resetEsiGateForTests();
  });

  it('gives its roles to the request that fetched them and to no other', async () => {
    expect(await probeAndStoreRoles(PILOT, 'token', CORP)).toEqual(['Director']);
    const row = (await readCorpRoles([PILOT])).get(PILOT);
    expect(row?.roles).toEqual(['Director']);
    expect(usableStoredRoles(row, CORP, new Date(BEGAN))).toBe(false);

    // The sync read goes back to CCP too, and gets nothing when CCP cannot answer.
    vi.setSystemTime(BEGAN);
    vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 503 })));
    expect(await readRolesForSync(PILOT, 'token')).toBeNull();
  });

  it('gives its corporation to the request that fetched it and to no other', async () => {
    const refreshed = await refreshAffiliationsWithOutcome([PILOT]);
    const stored = await getUserAffiliations('member');
    expect(createCorpAccessSnapshot('member', stored, refreshed, BEGAN).corporationIds).toEqual([CORP]);
    expect(createCorpAccessSnapshot('member', stored, undefined, BEGAN).corporationIds).toEqual([]);
  });
});
