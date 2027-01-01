import { beforeEach, describe, expect, it, vi } from 'vitest';

const { apiFetchMock } = vi.hoisted(() => ({ apiFetchMock: vi.fn() }));

vi.mock('@/transport/api-client', () => ({
  apiFetch: apiFetchMock,
}));

const DIRECTORY = { regions: ['The Forge'], rows: [[30000142, 'Jita', 0, 7, 0.9, null]] };
const ADJACENCY = [[30000142, [30000144]]] as const;
const EFFECTS = [
  {
    effect: 'pulsar',
    wormholeClass: 3,
    typeId: 30_852,
    modifiers: [{ attributeId: 1, label: 'Shield HP', percent: 50 }],
  },
];
const CODEX = [
  {
    code: 'B274',
    typeId: 30647,
    farSide: false,
    totalMass: 2_000_000_000,
    maxJumpMass: 375_000_000,
    massRegen: 0,
    lifetimeMinutes: 1440,
    sizeClass: 'L',
    targetClass: 7,
  },
  { code: 'K162', typeId: 30831, farSide: true },
] as const;

async function freshModule() {
  vi.resetModules();
  return await import('./universe-assets-client');
}

function installSuccess(version = '3444265') {
  apiFetchMock.mockImplementation(
    (endpoint: { path: string }) => {
      if (endpoint.path === '/api/universe/assets') {
        return Promise.resolve({
          ok: true,
          status: 200,
          data: { version },
        });
      }
      if (endpoint.path.endsWith('/directory')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          data: { version, ...DIRECTORY },
        });
      }
      if (endpoint.path.endsWith('/adjacency')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          data: { version, adjacency: ADJACENCY },
        });
      }
      return Promise.resolve({
        ok: true,
        status: 200,
        data: { version, types: CODEX, effects: EFFECTS },
      });
    },
  );
}

describe('universe asset client loaders', () => {
  beforeEach(() => {
    apiFetchMock.mockReset();
  });

  it('reads the manifest once when the assets and the codex load together', async () => {
    installSuccess();
    const { loadUniverseAssets, loadWormholeCodex } = await freshModule();
    await Promise.all([loadUniverseAssets(), loadWormholeCodex()]);
    expect(apiFetchMock.mock.calls.filter(([endpoint]) => endpoint.path === '/api/universe/assets')).toHaveLength(1);
  });

  it('memoizes one universe fetch set and exposes typed null-safe lookups', async () => {
    installSuccess();
    const assetModule = await freshModule();

    const first = await assetModule.loadUniverseAssets();
    const second = await assetModule.loadUniverseAssets();

    expect(second).toBe(first);
    expect(apiFetchMock).toHaveBeenCalledTimes(3);
    expect(first.systemInfo(30000142)?.name).toBe('Jita');
    expect(first.systemInfo(0)).toBeNull();
    expect(first.neighbours(30000142)).toEqual([30000144]);
    expect(first.neighbours(0)).toEqual([]);
    expect(first.hubJumps(30000142)[0]).toEqual({
      id: 30000142,
      name: 'Jita',
      jumps: 0,
    });
  });

  it('uses the precomputed hub distances and retries mismatched response versions as one set', async () => {
    apiFetchMock.mockResolvedValueOnce({ ok: true, data: { version: 'old' } })
      .mockResolvedValueOnce({ ok: true, data: { version: 'new', ...DIRECTORY } })
      .mockResolvedValueOnce({ ok: true, data: { version: 'old', adjacency: [] } })
      .mockResolvedValueOnce({ ok: true, data: { version: 'new' } })
      .mockResolvedValueOnce({ ok: true, data: { version: 'new', ...DIRECTORY } })
      .mockResolvedValueOnce({ ok: true, data: {
        version: 'new', adjacency: ADJACENCY, hubDistances: [0, 44, null, 25, 13],
      } });
    const assets = await (await freshModule()).loadUniverseAssets();
    expect(assets.version).toBe('new');
    expect(assets.hubJumps(30000142).map(row => row.jumps)).toEqual([0, 13, 25, 44, null]);
    expect(apiFetchMock).toHaveBeenCalledTimes(6);
  });

  it('walks the gates when the published hub distances do not match the graph', async () => {
    apiFetchMock.mockResolvedValueOnce({ ok: true, data: { version: 'v' } })
      .mockResolvedValueOnce({ ok: true, data: { version: 'v', ...DIRECTORY } })
      .mockResolvedValueOnce({ ok: true, data: { version: 'v', adjacency: ADJACENCY, hubDistances: [9] } });
    const assets = await (await freshModule()).loadUniverseAssets();
    expect(assets.hubJumps(30000142)[0]).toEqual({ id: 30000142, name: 'Jita', jumps: 0 });
  });

  it('refetches the manifest exactly once after a stale versioned asset', async () => {
    let manifestCalls = 0;
    apiFetchMock.mockImplementation(
      (
        endpoint: { path: string },
        init?: { params?: { version?: string } },
      ) => {
        if (endpoint.path === '/api/universe/assets') {
          manifestCalls += 1;
          return Promise.resolve({
            ok: true,
            status: 200,
            data: { version: manifestCalls === 1 ? 'old' : 'new' },
          });
        }
        if (endpoint.path.endsWith('/directory') && init?.params?.version === 'old') {
          return Promise.resolve({
            ok: false,
            kind: 'api',
            status: 404,
            error: {},
          });
        }
        if (endpoint.path.endsWith('/directory')) {
          return Promise.resolve({
            ok: true,
            status: 200,
            data: { version: 'new', ...DIRECTORY },
          });
        }
        return Promise.resolve({
          ok: true,
          status: 200,
          data: { version: init?.params?.version, adjacency: ADJACENCY },
        });
      },
    );
    const assetModule = await freshModule();

    await expect(assetModule.loadUniverseAssets()).resolves.toMatchObject({
      version: 'new',
    });
    expect(manifestCalls).toBe(2);
    expect(apiFetchMock).toHaveBeenCalledTimes(6);
  });

  it('rejects and clears the universe memo when both asset attempts are stale', async () => {
    apiFetchMock.mockImplementation((endpoint: { path: string }) => {
      if (endpoint.path === '/api/universe/assets') {
        return Promise.resolve({
          ok: true,
          status: 200,
          data: { version: 'stale' },
        });
      }
      return Promise.resolve({
        ok: false,
        kind: 'api',
        status: 404,
        error: {},
      });
    });
    const assetModule = await freshModule();

    await expect(assetModule.loadUniverseAssets()).rejects.toThrow(
      'universe assets remained stale after one manifest refresh',
    );
    await expect(assetModule.loadUniverseAssets()).rejects.toThrow(
      'universe assets remained stale after one manifest refresh',
    );
    expect(apiFetchMock).toHaveBeenCalledTimes(12);
  });

  it('surfaces a parallel asset failure instead of masking it as stale', async () => {
    apiFetchMock.mockImplementation((endpoint: { path: string }) => {
      if (endpoint.path === '/api/universe/assets') {
        return Promise.resolve({
          ok: true,
          status: 200,
          data: { version: 'current' },
        });
      }
      if (endpoint.path.endsWith('/directory')) {
        return Promise.resolve({
          ok: false,
          kind: 'api',
          status: 404,
          error: {},
        });
      }
      return Promise.resolve({
        ok: false,
        kind: 'api',
        status: 500,
        error: {},
      });
    });
    const assetModule = await freshModule();

    await expect(assetModule.loadUniverseAssets()).rejects.toThrow(
      'universe assets api 500',
    );
    expect(apiFetchMock).toHaveBeenCalledTimes(3);
  });

  it('clears a rejected memo so the next call can heal', async () => {
    apiFetchMock.mockResolvedValueOnce({
      ok: false,
      kind: 'network',
      aborted: false,
      cause: new Error('offline'),
    });
    const assetModule = await freshModule();

    await expect(assetModule.loadUniverseAssets()).rejects.toThrow(
      /universe asset manifest network/,
    );
    installSuccess();
    await expect(assetModule.loadUniverseAssets()).resolves.toMatchObject({
      version: '3444265',
    });
  });

  it('memoizes the codex independently and resolves known and unknown codes', async () => {
    installSuccess();
    const assetModule = await freshModule();

    const first = await assetModule.loadWormholeCodex();
    const second = await assetModule.loadWormholeCodex();

    expect(second).toBe(first);
    expect(apiFetchMock).toHaveBeenCalledTimes(2);
    expect(first.byCode('B274')).toMatchObject({
      maxJumpMass: 375_000_000,
      sizeClass: 'L',
    });
    expect(first.byCode('K162')).toEqual({
      code: 'K162',
      typeId: 30831,
      farSide: true,
    });
    expect(first.byCode('NOPE')).toBeNull();
    expect(first.effect('pulsar', 3)?.modifiers).toEqual([
      { attributeId: 1, label: 'Shield HP', percent: 50 },
    ]);
    expect(first.effect('pulsar', 4)).toBeNull();
  });

  it('exposes one typeahead code per SDE clone cluster and prefers the lowest typeId', async () => {
    apiFetchMock.mockImplementation((endpoint: { path: string }) => {
      if (endpoint.path === '/api/universe/assets') {
        return Promise.resolve({
          ok: true,
          status: 200,
          data: { version: '3444265' },
        });
      }
      return Promise.resolve({
        ok: true,
        status: 200,
        data: {
          version: '3444265',
          types: [
            {
              code: 'C729',
              typeId: 56546,
              farSide: false,
              totalMass: 1_000_000_000,
              maxJumpMass: 410_000_000,
              massRegen: 0,
              lifetimeMinutes: 720,
              sizeClass: 'L',
              targetClass: -1,
            },
            {
              code: 'C729',
              typeId: 56026,
              farSide: false,
              totalMass: 1_000_000_000,
              maxJumpMass: 410_000_000,
              massRegen: 0,
              lifetimeMinutes: 720,
              sizeClass: 'L',
              targetClass: -1,
            },
            { code: 'K162', typeId: 30831, farSide: true },
          ],
          effects: [],
        },
      });
    });
    const assetModule = await freshModule();
    const codex = await assetModule.loadWormholeCodex();

    expect(codex.codes()).toEqual(['C729', 'K162']);
    expect(codex.byCode('C729')?.typeId).toBe(56026);
  });

  it('refetches the manifest once when the codex version is stale', async () => {
    let manifestCalls = 0;
    apiFetchMock.mockImplementation(
      (
        endpoint: { path: string },
        init?: { params?: { version?: string } },
      ) => {
        if (endpoint.path === '/api/universe/assets') {
          manifestCalls += 1;
          return Promise.resolve({
            ok: true,
            status: 200,
            data: { version: manifestCalls === 1 ? 'old' : 'new' },
          });
        }
        if (init?.params?.version === 'old') {
          return Promise.resolve({
            ok: false,
            kind: 'api',
            status: 404,
            error: {},
          });
        }
        return Promise.resolve({
          ok: true,
          status: 200,
          data: { version: 'new', types: CODEX, effects: [] },
        });
      },
    );
    const assetModule = await freshModule();

    await expect(assetModule.loadWormholeCodex()).resolves.toMatchObject({
      version: 'new',
    });
    expect(manifestCalls).toBe(2);
    expect(apiFetchMock).toHaveBeenCalledTimes(4);
  });

  it('rejects and clears the codex memo when both attempts are stale', async () => {
    apiFetchMock.mockImplementation((endpoint: { path: string }) => {
      if (endpoint.path === '/api/universe/assets') {
        return Promise.resolve({
          ok: true,
          status: 200,
          data: { version: 'stale' },
        });
      }
      return Promise.resolve({
        ok: false,
        kind: 'api',
        status: 404,
        error: {},
      });
    });
    const assetModule = await freshModule();

    await expect(assetModule.loadWormholeCodex()).rejects.toThrow(
      'wormhole codex remained stale after one manifest refresh',
    );
    await expect(assetModule.loadWormholeCodex()).rejects.toThrow(
      'wormhole codex remained stale after one manifest refresh',
    );
    expect(apiFetchMock).toHaveBeenCalledTimes(8);
  });
});

it('uses the server version and shares the Atlas directory with system pickers', async () => {
  vi.stubGlobal('document', { querySelector: () => ({ content: 'seed' }) });
  try {
    apiFetchMock.mockReset();
    installSuccess('seed');
    const assets = await freshModule();
    const { systemsResource } = await import('./systems-search');
    const [, index] = await Promise.all([assets.loadUniverseAssets(), systemsResource.load()]);
    expect(index.byId.get(30000142)?.name).toBe('Jita');
    expect(apiFetchMock).toHaveBeenCalledTimes(2);
  } finally {
    vi.unstubAllGlobals();
  }
});
