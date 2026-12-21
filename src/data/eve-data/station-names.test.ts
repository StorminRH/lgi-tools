import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { UniverseNpcStation } from './universe';

const esiFetchMock = vi.hoisted(() => vi.fn());

vi.mock('@/data/esi-store', async () => {
  const { passThroughStub } = await import('@/data/esi-store/__tests__/pass-through-stub');
  return passThroughStub((...args) => esiFetchMock(...args), 'https://esi.example');
});

import { resolveNpcStationNames } from './station-names';

function station(id: number): UniverseNpcStation {
  return {
    id,
    solarSystemId: 30_000_142,
    operationId: 14,
    typeId: 1_531,
    ownerId: 1_000_035,
    manufacturingCapable: true,
    researchCapable: false,
    industryCapable: true,
  };
}

beforeEach(() => {
  esiFetchMock.mockReset();
});

describe('resolveNpcStationNames', () => {
  it('returns without dispatch when every station is already resolved', async () => {
    const stations = [{ ...station(60_000_001), name: 'Already named' }];

    await expect(resolveNpcStationNames(stations)).resolves.toEqual({ resolved: 0 });
    expect(esiFetchMock).not.toHaveBeenCalled();
  });

  it('only accepts the first valid name for each station in the requested batch', async () => {
    const stations = [station(60_000_001), station(60_000_002)];
    esiFetchMock.mockResolvedValue(
      Response.json([
        { category: 'station', id: 60_000_001, name: 'First Station' },
        { category: 'station', id: 60_000_001, name: 'Duplicate' },
        { category: 'constellation', id: 60_000_002, name: 'Not a station' },
        { category: 'station', id: 60_000_002, name: ' ' },
        { category: 'station', id: 60_000_003, name: 'Wrong ID' },
      ]),
    );

    await expect(resolveNpcStationNames(stations)).resolves.toEqual({ resolved: 1 });
    expect(esiFetchMock).toHaveBeenCalledWith(
      'https://esi.example/universe/names/',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify([60_000_001, 60_000_002]),
      }),
      undefined,
    );
    expect(stations.map(row => row.name)).toEqual(['First Station', undefined]);
  });

  it('keeps the batch unresolved when the ESI request fails', async () => {
    const stations = [station(60_000_001)];
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    esiFetchMock.mockRejectedValue(new Error('offline'));

    await expect(resolveNpcStationNames(stations)).resolves.toEqual({ resolved: 0 });
    expect(stations[0]?.name).toBeUndefined();
    expect(warn).toHaveBeenCalledOnce();

    warn.mockRestore();
  });
});
