import { describe, expect, expectTypeOf, it, vi } from 'vitest';
import type { SearchContext } from '@/platform/search';
import { z } from 'zod';
import { systemsEndpoint } from './api-contract';
import { lookupSystem, matchSystem, type SystemSearchEntry } from './systems-search';

const { apiFetchMock } = vi.hoisted(() => ({ apiFetchMock: vi.fn() }));

vi.mock('@/transport/api-client', () => ({
  apiFetch: apiFetchMock,
}));

const SYSTEMS: SystemSearchEntry[] = [

  { id: 31000001, name: 'J100001', security: -0.99 },
  { id: 30000142, name: 'Jita', security: 0.9 },
  { id: 2, name: 'Jarizza', security: -0.4 },
  { id: 3, name: 'Amarr', security: 1.0 },
  { id: 4, name: 'New Caldari', security: 0.9 },
  { id: 5, name: 'Untagged', security: null },
];

const ctx = (signal?: AbortSignal): SearchContext => ({ session: null, isAdmin: false, recents: [], signal });

async function freshModule() {
  vi.resetModules();
  return await import('./systems-search');
}

describe('system search contract', () => {
  it('pins the system search entry to SystemSearchEntry exactly (both directions)', () => {
    const schema = systemsEndpoint.responses[200].schema;
    expectTypeOf<z.infer<typeof schema>['systems'][number]>().toEqualTypeOf<SystemSearchEntry>();
    expect(schema.parse({ systems: SYSTEMS }).systems).toBe(SYSTEMS);
    expect(schema.safeParse({ systems: [{ ...SYSTEMS[0], security: Infinity }] }).success).toBe(false);
  });
});

describe('matchSystem', () => {
  it('prefers exact names, fuzzy-ranks prefixes, and returns null for misses', () => {
    expect(matchSystem(SYSTEMS, 'jita')?.id).toBe(30000142);
    expect(matchSystem(SYSTEMS, '  AMARR ')?.id).toBe(3);

    expect(matchSystem(SYSTEMS, 'j100001')?.id).toBe(31000001);

    expect(matchSystem(SYSTEMS, 'j')?.name).toBe('Jita');
    expect(matchSystem(SYSTEMS, 'jar')?.id).toBe(2);
    expect(matchSystem(SYSTEMS, 'j1')?.name).toBe('J100001');

    expect(matchSystem(SYSTEMS, 'zzz')).toBeNull();
    expect(matchSystem(SYSTEMS, '   ')).toBeNull();
  });
});

describe('lookupSystem', () => {
  const byId = new Map(SYSTEMS.map((system) => [system.id, system]));

  it('resolves a known id against the loaded index', () => {
    expect(lookupSystem(byId, 30000142)).toBe(SYSTEMS[1]);
  });

  it('is null before the index loads, for a null id, and for an unknown id', () => {
    expect(lookupSystem(null, 30000142)).toBeNull();
    expect(lookupSystem(byId, null)).toBeNull();
    expect(lookupSystem(byId, 99)).toBeNull();
  });
});

describe('systemsResource', () => {
  it('retries an empty index, so a tab opened before the SDE is installed picks it up', async () => {
    vi.useFakeTimers();
    const m = await freshModule();
    apiFetchMock.mockResolvedValueOnce({ ok: true, data: { systems: [] } }).mockResolvedValue({ ok: true, data: { systems: SYSTEMS } });
    const unsubscribe = m.systemsResource.subscribe(() => {});
    await vi.advanceTimersByTimeAsync(0);
    expect(m.systemsResource.get()).toEqual({ value: null, failed: true });
    await vi.advanceTimersByTimeAsync(15_000);
    expect(m.systemsResource.get().value?.systems).toEqual(SYSTEMS);
    unsubscribe();
    vi.useRealTimers();
  });
});

describe('systemsSource', () => {
  it('returns nothing on an empty query without fetching the index', async () => {
    const m = await freshModule();
    apiFetchMock.mockClear();
    expect(await m.systemsSource.search('', ctx())).toEqual([]);
    expect(apiFetchMock).not.toHaveBeenCalled();
  });

  it('fuzzy-matches over the fetched index and maps rows with an inert href', async () => {
    const m = await freshModule();
    apiFetchMock.mockResolvedValue({ ok: true, status: 200, data: { systems: SYSTEMS } });
    const out = await m.systemsSource.search('jita', ctx());
    expect(out[0]).toEqual({
      kind: 'system',
      id: 'system:30000142',
      label: 'Jita',
      sub: '0.9',

      href: '#',
      matchIndices: [0, 1, 2, 3],
    });
  });

  it('memoizes the index fetch across queries', async () => {
    const m = await freshModule();
    apiFetchMock.mockClear();
    apiFetchMock.mockResolvedValue({ ok: true, status: 200, data: { systems: SYSTEMS } });
    await m.systemsSource.search('jita', ctx());
    await m.systemsSource.search('amarr', ctx());
    expect(apiFetchMock).toHaveBeenCalledTimes(1);
  });

  it('forgets a failed load so the next reader loads again, and publishes one index to every reader', async () => {
    const m = await freshModule();
    apiFetchMock.mockClear();
    apiFetchMock
      .mockResolvedValueOnce({ ok: false, kind: 'api', status: 503, error: null })
      .mockResolvedValueOnce({ ok: true, status: 200, data: { systems: SYSTEMS } });
    await expect(m.systemsResource.load()).rejects.toThrow('system index api 503');
    expect(m.systemsResource.get()).toEqual({ value: null, failed: true });

    const listener = vi.fn();
    const unsubscribe = m.systemsResource.subscribe(listener);
    const index = await m.systemsResource.load();
    expect(apiFetchMock).toHaveBeenCalledTimes(2);
    expect(index.systems).toEqual(SYSTEMS);
    expect(index.byId.size).toBe(SYSTEMS.length);
    expect(index.byId.get(30000142)).toEqual({ id: 30000142, name: 'Jita', security: 0.9 });
    expect(index.byId.get(5)?.security).toBeNull();
    // Every reader hears the load and gets the same index, and the server never has one.
    expect(listener).toHaveBeenCalledOnce();
    expect(m.systemsResource.get()).toEqual({ value: index, failed: false });
    expect(m.systemsResource.get().value).toBe(index);
    expect(m.systemsResource.serverValue).toEqual({ value: null, failed: false });
    unsubscribe();
  });

  it('drops results for a query aborted mid-flight', async () => {
    const m = await freshModule();
    apiFetchMock.mockResolvedValue({ ok: true, status: 200, data: { systems: SYSTEMS } });
    const ctrl = new AbortController();
    ctrl.abort();
    expect(await m.systemsSource.search('jita', ctx(ctrl.signal))).toEqual([]);
  });
});
