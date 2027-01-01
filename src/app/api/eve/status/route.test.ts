import { expect, test, vi } from 'vitest';
import { GET } from './route';
import { GET as details } from './details/route';

const status = vi.hoisted(() => ({ state: 'offline' }));
const sde = vi.hoisted(() => vi.fn(async () => null));
const health = vi.hoisted(() => vi.fn(async () => ({ budget: { state: 'unknown' }, availability: { state: 'idle' } })));
vi.mock('next/server', () => ({ connection: async () => {} }));
vi.mock('@/data/eve-status/on-view', () => ({ getPublicServerStatus: async () => status }));
vi.mock('@/data/eve-status/queries', () => ({ getNavServerStatus: async () => ({ status }), getIngestedSdeBuild: sde }));
vi.mock('@/composition/esi-health', () => ({ getEsiHealth: health }));

test('only the panel asks for SDE and ESI health and both public responses expire quickly', async () => {
  const chip = await GET();
  expect(await chip.json()).toEqual({ status, asOf: expect.any(Number) });
  expect(sde).not.toHaveBeenCalled();
  expect(health).not.toHaveBeenCalled();
  const panel = await details();
  expect(sde).toHaveBeenCalledOnce();
  expect(health).toHaveBeenCalledOnce();
  const data = await panel.json();
  expect(data.status).toEqual(status);
  expect(data.sections).toHaveLength(3);
  expect(data.sections[0].rows[0].value).toBe('Offline');
  for (const response of [chip, panel]) {
    expect(response.headers.get('cache-control')).toContain('s-maxage=30');
  }
});

test('a cold unknown answer never hides the background refresh behind the CDN', async () => {
  status.state = 'unknown';
  try {
    for (const response of [await GET(), await details()]) {
      expect(response.headers.get('cache-control')).toBe('no-store');
    }
  } finally {
    status.state = 'offline';
  }
});
