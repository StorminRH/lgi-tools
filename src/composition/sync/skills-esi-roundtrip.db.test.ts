import { afterEach, describe, expect, it, vi } from 'vitest';
import { createDbTestHarness } from '@/db/__tests__/support/db-test-harness';
import { __resetEsiGateForTests } from '@/platform/esi';
import { ownerFixture } from '@/platform/owner-sync/__tests__/owner-fixtures';

const auth = vi.hoisted(() => ({
  work: [] as Array<() => unknown>,
  vendTokenFor: vi.fn(async () => 'fixture-token'),
}));
vi.mock('next/server', () => ({ after: (fn: () => unknown) => auth.work.push(fn) }));
vi.mock('next/cache', () => ({ cacheTag: vi.fn(), cacheLife: vi.fn(), revalidateTag: vi.fn() }));
vi.mock('./owner-sync-port', () => ({
  charactersWithHealth: () => [ownerFixture(101)],
  listCharactersWithHealth: async () => [ownerFixture(101)],
  vendTokenFor: auth.vendTokenFor,
}));
vi.mock('@/platform/auth/linked-characters', () => ({
  listLinkedCharacters: async () => [{ characterId: 101 }],
}));

const harness = await createDbTestHarness({
  schema: 'test_skills_esi_roundtrip',
  tables: ['esi_responses', 'character_skills', 'character_skill_syncs'],
  steerDbProxy: true,
  env: { KV_REST_API_URL: '', KV_REST_API_TOKEN: '', UPSTASH_REDIS_REST_URL: '', UPSTASH_REDIS_REST_TOKEN: '' },
  resetBetweenTests: 'delete',
});

const { getSkillLevelsForUserOnView } = await import('./skills-sync');
const { getSkillRowsForCharacters } = await import('@/features/skill-queue/queries');
const start = Date.parse('2026-06-01T14:00:00Z');
/** Fresh until `seconds` into the run. Both reads are event-cached, so the Expires sent beside it is deliberately wrong. */
const freshUntil = (seconds: number) => ({
  Date: new Date().toUTCString(),
  'Cache-Control': `private, max-age=${seconds - Math.floor((Date.now() - start) / 1000)}`,
  Expires: new Date(start + 86_400_000).toUTCString(),
});
const entry = {
  skill_id: 3385, queue_position: 0, finished_level: 5,
  start_date: '2026-06-01T14:00:00Z', finish_date: '2026-06-06T12:52:00Z',
  level_start_sp: 45_255, training_start_sp: 45_255, level_end_sp: 256_000,
};

/** The queue expires before the skills. Its 304 must keep the queue through a later skills-only update. */
function upstream(input: RequestInfo | URL, init?: RequestInit): Response {
  const path = new URL(String(input)).pathname;
  const etag = new Headers(init?.headers).get('If-None-Match');
  if (path === '/characters/101/skillqueue/') {
    if (etag === '"queue"') return new Response(null, { status: 304, headers: freshUntil(90) });
    return Response.json([entry], { headers: { ETag: '"queue"', ...freshUntil(15) } });
  }
  if (path !== '/characters/101/skills/') throw new Error(`Unexpected request: ${path}`);
  const level = etag === '"skills-1"' ? 4 : 3;
  const points = level === 3 ? 8_000 : 45_255;
  return Response.json(
    {
      total_sp: points + 45_255,
      skills: [
        { skill_id: 3380, active_skill_level: level, trained_skill_level: level, skillpoints_in_skill: points },
        { skill_id: 3385, active_skill_level: 4, trained_skill_level: 4, skillpoints_in_skill: 45_255 },
      ],
    },
    { headers: { ETag: level === 3 ? '"skills-1"' : '"skills-2"', ...freshUntil(level === 3 ? 45 : 120) } },
  );
}

async function viewAt(ms: number) {
  vi.setSystemTime(start + ms);
  const result = await getSkillLevelsForUserOnView('viewer');
  expect(auth.work).toHaveLength(result.refreshing ? 1 : 0);
  await Promise.all(auth.work.splice(0).map((fn) => fn()));
  return result;
}

describe.skipIf(!harness.reachable)('skills from ESI through Postgres to the next view', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    __resetEsiGateForTests();
    auth.work.length = 0;
    auth.vendTokenFor.mockClear();
  });

  it('refreshes only the expired half and preserves the queue in the stored skill row', async () => {
    __resetEsiGateForTests();
    const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => upstream(input, init));
    vi.stubGlobal('fetch', fetch);
    expect(await viewAt(0)).toEqual({ refreshing: true, characters: [{ characterId: 101, levels: null }] });
    const stored = [{ characterId: 101, levels: { '3380': 3, '3385': 4 } }];
    expect(await viewAt(14_999)).toEqual({ refreshing: false, characters: stored });
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(auth.vendTokenFor).toHaveBeenCalledOnce();

    expect(await viewAt(15_000)).toEqual({ refreshing: true, characters: stored });
    expect(await viewAt(44_999)).toEqual({ refreshing: false, characters: stored });
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(new Headers(fetch.mock.calls[2]?.[1]?.headers).get('If-None-Match')).toBe('"queue"');

    expect(await viewAt(45_000)).toEqual({ refreshing: true, characters: stored });
    expect(await viewAt(45_001)).toEqual({ refreshing: false, characters: [{ characterId: 101, levels: { '3380': 4, '3385': 4 } }] });
    expect(fetch).toHaveBeenCalledTimes(4);
    expect(auth.vendTokenFor).toHaveBeenCalledTimes(3);
    expect((await getSkillRowsForCharacters([101])).get(101)).toEqual({ data: { entries: [entry], totalSp: 90_510 }, levels: { '3380': 4, '3385': 4 } });

    // The queue's renewed window runs out at 90 s and the skills' at 120 s, each asked for alone.
    expect((await viewAt(89_999)).refreshing).toBe(false);
    expect((await viewAt(90_000)).refreshing).toBe(true);
    expect(fetch).toHaveBeenCalledTimes(5);
    expect(new URL(String(fetch.mock.calls[4]?.[0])).pathname).toBe('/characters/101/skillqueue/');
    expect((await viewAt(119_999)).refreshing).toBe(false);
    expect((await viewAt(120_000)).refreshing).toBe(true);
    expect(fetch).toHaveBeenCalledTimes(6);
    expect(new URL(String(fetch.mock.calls[5]?.[0])).pathname).toBe('/characters/101/skills/');
    expect(new Headers(fetch.mock.calls[5]?.[1]?.headers).get('If-None-Match')).toBe('"skills-2"');
  });

  it.each([
    { name: 'both halves', uncacheable: ['skills', 'skillqueue'], perRound: 2 },
    { name: 'the queue alone', uncacheable: ['skillqueue'], perRound: 1 },
  ])('asks once per view when $name may not be cached, then revalidates on a later view', async ({ uncacheable, perRound }) => {
    __resetEsiGateForTests();
    const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const read = new URL(String(input)).pathname.split('/')[3]!;
      const headers = {
        ETag: `"${read}"`,
        'Cache-Control': uncacheable.includes(read) ? 'no-cache' : 'private, max-age=600',
      };
      if (new Headers(init?.headers).get('If-None-Match') !== null) return new Response(null, { status: 304, headers });
      return Response.json(read === 'skillqueue' ? [entry] : { total_sp: 0, skills: [] }, { headers });
    });
    vi.stubGlobal('fetch', fetch);

    // The page's own check-backs: 4, 12, 27 and 57 s after it opened.
    expect((await viewAt(0)).refreshing).toBe(true);
    for (const checkBack of [4_000, 12_000, 27_000, 57_000]) {
      expect((await viewAt(checkBack)).refreshing).toBe(false);
    }
    expect(fetch).toHaveBeenCalledTimes(2);

    expect((await viewAt(61_000)).refreshing).toBe(true);
    expect((await viewAt(65_000)).refreshing).toBe(false);
    expect(fetch).toHaveBeenCalledTimes(2 + perRound);
    expect(new Headers(fetch.mock.calls.at(-1)?.[1]?.headers).get('If-None-Match')).not.toBeNull();
  });
});
