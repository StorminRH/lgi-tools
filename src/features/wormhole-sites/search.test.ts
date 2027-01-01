import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SiteSearchEntry } from './queries';
import { sitesSearchSource } from './search';

const { setSiteSearchIndex, loadSiteSearchIndex } = vi.hoisted(() => {
  const load = vi.fn();
  return { loadSiteSearchIndex: load, setSiteSearchIndex: (entries: unknown[]) => load.mockResolvedValue(entries) };
});
vi.mock('./search-index', () => ({ loadSiteSearchIndex }));

const entry = (over: Partial<SiteSearchEntry> & { id: number; name: string }): SiteSearchEntry => ({
  siteType: 'combat',
  wormholeClass: 'C3',
  blueLootIsk: 1000,
  resourceValueIsk: null,
  ...over,
});

const ctx = { session: null, isAdmin: false, recents: [] };

describe('sitesSearchSource', () => {
  beforeEach(() => setSiteSearchIndex([]));

  it('returns only fuzzy-matching entries, mapped to site results', async () => {
    setSiteSearchIndex([
      entry({ id: 1, name: 'Forgotten Frontier Recesses' }),
      entry({ id: 2, name: 'Ordinary Perimeter Deposit' }),
    ]);
    const results = await sitesSearchSource.search('frontier', ctx);
    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({
      kind: 'site',
      id: 'site:1',
      href: '/sites/1',
      label: 'Forgotten Frontier Recesses',
    });
  });

  it('skips ranking after the query is cancelled during a shared warmup', async () => {
    setSiteSearchIndex([entry({ id: 1, name: 'Vault' })]);
    const controller = new AbortController();
    const results = sitesSearchSource.search('Vault', { ...ctx, signal: controller.signal });
    controller.abort();
    expect(await results).toEqual([]);
  });

  it('breaks equal-score ties by class C1→C6 then primary ISK desc', async () => {
    setSiteSearchIndex([
      entry({ id: 1, name: 'Vault', wormholeClass: 'C5', blueLootIsk: 999 }),
      entry({ id: 2, name: 'Vault', wormholeClass: 'C1', blueLootIsk: 1 }),
      entry({ id: 3, name: 'Vault', wormholeClass: 'C1', blueLootIsk: 500 }),
    ]);
    const results = await sitesSearchSource.search('Vault', ctx);
    expect(results.map((r) => r.id)).toEqual(['site:3', 'site:2', 'site:1']);
  });

  it('ranks all matches before building the six visible results', async () => {
    setSiteSearchIndex(Array.from({ length: 10 }, (_, id) => entry({ id, name: 'Vault', blueLootIsk: id })));
    const results = await sitesSearchSource.search('Vault', ctx);
    expect(results.map(r => r.id)).toEqual(['site:9', 'site:8', 'site:7', 'site:6', 'site:5', 'site:4']);
  });

  it('ranks a class-less site after C6 on an equal score', async () => {
    setSiteSearchIndex([
      entry({ id: 1, name: 'Vault', wormholeClass: null, blueLootIsk: 999 }),
      entry({ id: 2, name: 'Vault', wormholeClass: 'C6', blueLootIsk: 1 }),
    ]);
    const results = await sitesSearchSource.search('Vault', ctx);
    expect(results.map((r) => r.id)).toEqual(['site:2', 'site:1']);
  });

  it('summarizes gas/ore sites by resource value, not blue loot', async () => {
    setSiteSearchIndex([
      entry({
        id: 7,
        name: 'Sizeable Perimeter Reservoir',
        siteType: 'gas',
        wormholeClass: null,
        blueLootIsk: null,
        resourceValueIsk: 42_000_000,
      }),
    ]);
    const [result] = await sitesSearchSource.search('Reservoir', ctx);
    expect(result!.iconText).toBe('—');
    expect(result!.sub).toContain('42');
  });

  it('summarizes a sub-million site in thousands instead of 0M', async () => {
    setSiteSearchIndex([entry({ id: 9, name: 'Sleeper Data Sanctuary', blueLootIsk: 100_000 })]);
    const [result] = await sitesSearchSource.search('Sanctuary', ctx);
    expect(result!.sub).toBe('Combat · 100K');
  });
});
